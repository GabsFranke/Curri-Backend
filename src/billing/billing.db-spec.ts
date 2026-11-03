/**
 * Real-database checks of the billing fixes: refunds taken from the bucket
 * that was granted (and capped, so no bucket goes negative), the row lock in
 * clearSubscriptionCredits, the welcome credit race on its idempotency key,
 * the webhook controller's event reclaim, partial refunds taken against a
 * cumulative target under the row lock, and the deduction of what is left
 * when a delivered agent call can't be covered.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only. The variable is
 * BILLING_TEST_DATABASE_URL: the sibling db-specs each use their own name
 * (JOBS_RUNS_TEST_DATABASE_URL, CV_BULK_TEST_DATABASE_URL).
 *
 *   BILLING_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/billing --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every row it writes belongs to its own random users and random event keys,
 * and is deleted afterwards.
 */
import { randomUUID } from 'crypto';
import { AIMessage } from '@langchain/core/messages';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  PrismaClient,
  ProcessedEventStatus,
  SubscriptionStatus,
  SubscriptionTier,
  TransactionType,
} from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import type { LemonSqueezyService } from '../lemon-squeezy-integration/lemon-squeezy.service';
import { LemonSqueezyWebhookController } from '../lemon-squeezy-integration/lemon-squeezy.webhook.controller';
import type { SubscriptionService } from '../subscription/subscription.service';
import { AgentUsageBillingService } from '../agent/curri/billing/agent-usage-billing';
import { TokenUsageExtractorService } from '../agent/agent-streaming/services/token-usage-extractor.service';
import { AgentBillingService } from '../agent/services/agent-billing.service';
import { BillingService, InsufficientFundsException } from './billing.service';

jest.setTimeout(60_000);

const DB_URL = process.env.BILLING_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set BILLING_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);

describe('billing (real database)', () => {
  const client = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const prisma = client as unknown as PrismaService;
  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as LoggerService;
  const billingService = new BillingService(
    prisma,
    { get: () => undefined } as unknown as ConfigService,
    logger,
  );
  const controller = new LemonSqueezyWebhookController(
    {} as unknown as LemonSqueezyService,
    billingService,
    {} as unknown as SubscriptionService,
    prisma,
    { get: () => undefined } as unknown as ConfigService,
  );

  const users: string[] = [];
  const subscriptionIds: string[] = [];
  const eventKeys: string[] = [];

  afterAll(async () => {
    // Transactions and subscriptions cascade with the user.
    await client.appUser.deleteMany({
      where: { auth0_user_id: { in: users } },
    });
    await client.subscription.deleteMany({
      where: { subscription_id: { in: subscriptionIds } },
    });
    await client.processedLemonSqueezyEvent.deleteMany({
      where: { event_id: { in: eventKeys } },
    });
    await client.$disconnect();
  });

  /** A new user holding the given buckets; `subscription` also makes its row. */
  async function createUser(buckets: {
    total: number;
    subscription?: number;
    purchased?: number;
    withSubscriptionRow?: boolean;
  }) {
    const id = `billing-test|${RUN}-${randomUUID().slice(0, 8)}`;
    users.push(id);
    await client.appUser.create({
      data: {
        auth0_user_id: id,
        email: `${id.replace('|', '-')}@example.test`,
        balance_usd_cents: buckets.total,
        subscription_balance_usd_cents: buckets.subscription ?? 0,
        purchased_balance_usd_cents: buckets.purchased ?? 0,
      },
    });
    let subscriptionId: string | undefined;
    if (buckets.withSubscriptionRow) {
      subscriptionId = `sub-${RUN}-${randomUUID().slice(0, 8)}`;
      subscriptionIds.push(subscriptionId);
      await client.subscription.create({
        data: {
          auth0_user_id: id,
          subscription_id: subscriptionId,
          status: SubscriptionStatus.ACTIVE,
          tier: SubscriptionTier.BASIC,
          current_period_start: new Date(),
          current_period_end: new Date(Date.now() + 30 * 24 * 3600 * 1000),
          current_period_credits_cents: buckets.subscription ?? 0,
        },
      });
    }
    return { id, subscriptionId };
  }

  async function balances(id: string) {
    const user = await client.appUser.findUniqueOrThrow({
      where: { auth0_user_id: id },
    });
    return {
      total: user.balance_usd_cents.toNumber(),
      subscription: user.subscription_balance_usd_cents.toNumber(),
      purchased: user.purchased_balance_usd_cents.toNumber(),
    };
  }

  const key = (prefix: string) =>
    `${prefix}-${RUN}-${randomUUID().slice(0, 8)}`;

  it('1. a subscription refund then expiry leaves the purchased credits intact', async () => {
    const { id, subscriptionId } = await createUser({
      total: 1600,
      subscription: 1100,
      purchased: 500,
      withSubscriptionRow: true,
    });

    const refund = await billingService.refundBalance(id, 1000, {
      lemonSqueezySubscriptionId: subscriptionId,
      idempotencyKey: key('refund-sub'),
    });
    expect(refund.created).toBe(true);
    expect(refund.refundedCents.toNumber()).toBe(1000);
    expect(await balances(id)).toEqual({
      total: 600,
      subscription: 100,
      purchased: 500,
    });

    const cleared = await billingService.clearSubscriptionCredits(
      id,
      subscriptionId!,
    );
    expect(cleared.toNumber()).toBe(100);
    expect(await balances(id)).toEqual({
      total: 500,
      subscription: 0,
      purchased: 500,
    });
  });

  it('2. a purchased refund takes from the purchased bucket only', async () => {
    const { id } = await createUser({
      total: 1500,
      subscription: 1000,
      purchased: 500,
    });

    const refund = await billingService.refundBalance(id, 400, {
      idempotencyKey: key('refund-purchased'),
    });
    expect(refund.created).toBe(true);
    expect(refund.refundedCents.toNumber()).toBe(400);
    expect(await balances(id)).toEqual({
      total: 1100,
      subscription: 1000,
      purchased: 100,
    });
    expect(refund.transaction?.type).toBe(TransactionType.REFUND);
    const row = await client.transaction.findUniqueOrThrow({
      where: { id: refund.transaction!.id },
    });
    expect(row.amount_cents.toNumber()).toBe(-400);
  });

  it('3. a refund larger than the bucket is capped and never goes negative', async () => {
    const { id } = await createUser({ total: 100, purchased: 100 });

    const refund = await billingService.refundBalance(id, 400, {
      idempotencyKey: key('refund-capped'),
    });
    expect(refund.created).toBe(true);
    expect(refund.refundedCents.toNumber()).toBe(100);
    expect(await balances(id)).toEqual({
      total: 0,
      subscription: 0,
      purchased: 0,
    });
    const row = await client.transaction.findUniqueOrThrow({
      where: { id: refund.transaction!.id },
    });
    expect(row.amount_cents.toNumber()).toBe(-100);
    expect(row.metadata).toMatchObject({ requestedCents: 400 });
  });

  it('4. a refund with nothing to take stores an amount of exactly 0', async () => {
    const { id } = await createUser({ total: 700, subscription: 700 });

    const refund = await billingService.refundBalance(id, 300, {
      idempotencyKey: key('refund-empty'),
    });
    expect(refund.created).toBe(true);
    expect(refund.refundedCents.toNumber()).toBe(0);
    const row = await client.transaction.findUniqueOrThrow({
      where: { id: refund.transaction!.id },
    });
    expect(row.type).toBe(TransactionType.REFUND);
    expect(row.amount_cents.toString()).toBe('0');
    expect(await balances(id)).toEqual({
      total: 700,
      subscription: 700,
      purchased: 0,
    });
  });

  it('5. the same idempotency key twice changes the balances once', async () => {
    const { id } = await createUser({ total: 1000, purchased: 1000 });
    const idempotencyKey = key('refund-twice');

    const first = await billingService.refundBalance(id, 300, {
      idempotencyKey,
    });
    expect(first.created).toBe(true);
    const afterFirst = await balances(id);
    expect(afterFirst).toEqual({ total: 700, subscription: 0, purchased: 700 });

    const second = await billingService.refundBalance(id, 300, {
      idempotencyKey,
    });
    expect(second.created).toBe(false);
    expect(second.refundedCents.toNumber()).toBe(0);
    expect(await balances(id)).toEqual(afterFirst);
    expect(
      await client.transaction.count({
        where: { idempotency_key: idempotencyKey },
      }),
    ).toBe(1);
  });

  it('6. clearSubscriptionCredits waits for the row lock and reads the fresh balance', async () => {
    const { id, subscriptionId } = await createUser({
      total: 1500,
      subscription: 1000,
      purchased: 500,
      withSubscriptionRow: true,
    });

    let openGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => {
      locked = resolve;
    });

    const deduction = client.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT 1 FROM "identity_billing"."app_users"
          WHERE auth0_user_id = ${id}
          FOR NO KEY UPDATE
        `;
        await tx.appUser.update({
          where: { auth0_user_id: id },
          data: {
            balance_usd_cents: { decrement: 200 },
            subscription_balance_usd_cents: { decrement: 200 },
          },
        });
        locked();
        await gate;
      },
      { timeout: 10_000 },
    );

    await lockTaken;
    const clearing = billingService.clearSubscriptionCredits(
      id,
      subscriptionId!,
    );
    // Without the lock the clear would read 1000 and finish before the gate.
    await new Promise((resolve) => setTimeout(resolve, 300));
    openGate();
    const [, cleared] = await Promise.all([deduction, clearing]);

    expect(cleared.toNumber()).toBe(800);
    expect(await balances(id)).toEqual({
      total: 500,
      subscription: 0,
      purchased: 500,
    });
  });

  it('7. two concurrent welcome credits grant the bonus once', async () => {
    const { id } = await createUser({ total: 0 });
    const idempotencyKey = `welcome-bonus:${id}`;
    const grant = () =>
      billingService.addBalance(id, 500, {
        description: 'Welcome bonus - New user',
        isPromotional: true,
        idempotencyKey,
      });

    const results = await Promise.all([grant(), grant()]);

    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await balances(id)).toEqual({
      total: 500,
      subscription: 0,
      purchased: 500,
    });
    expect(
      await client.transaction.count({
        where: { auth0_user_id: id, idempotency_key: idempotencyKey },
      }),
    ).toBe(1);
  });

  describe('8. ensureIdempotency against processed_events', () => {
    const ensure = (eventKey: string) =>
      controller['ensureIdempotency'](eventKey);

    const newKey = () => {
      const eventKey = key('order_created:evt');
      eventKeys.push(eventKey);
      return eventKey;
    };

    const seed = (
      eventKey: string,
      status: ProcessedEventStatus,
      extra: { received_at?: Date; error_message?: string } = {},
    ) =>
      client.processedLemonSqueezyEvent.create({
        data: { event_id: eventKey, status, ...extra },
      });

    const read = (eventKey: string) =>
      client.processedLemonSqueezyEvent.findUniqueOrThrow({
        where: { event_id: eventKey },
      });

    it('inserts a new key as PENDING', async () => {
      const eventKey = newKey();
      expect(await ensure(eventKey)).toBe(true);
      expect((await read(eventKey)).status).toBe('PENDING');
    });

    it('reclaims a FAILED event', async () => {
      const eventKey = newKey();
      await seed(eventKey, 'FAILED', { error_message: 'boom' });
      expect(await ensure(eventKey)).toBe(true);
      const row = await read(eventKey);
      expect(row.status).toBe('PENDING');
      expect(row.error_message).toBeNull();
    });

    it('skips a COMPLETED event', async () => {
      const eventKey = newKey();
      await seed(eventKey, 'COMPLETED');
      expect(await ensure(eventKey)).toBe(false);
      expect((await read(eventKey)).status).toBe('COMPLETED');
    });

    it('answers a 409 for a PENDING event received just now, so Lemon Squeezy retries', async () => {
      const eventKey = newKey();
      await seed(eventKey, 'PENDING');
      await expect(ensure(eventKey)).rejects.toThrow(ConflictException);
      expect((await read(eventKey)).status).toBe('PENDING');
    });

    it('answers a 409 for a PENDING event received 30 seconds ago', async () => {
      const eventKey = newKey();
      await seed(eventKey, 'PENDING', {
        received_at: new Date(Date.now() - 30 * 1000),
      });
      await expect(ensure(eventKey)).rejects.toThrow(ConflictException);
    });

    it('reclaims a PENDING event received 155 seconds ago (the last Lemon Squeezy retry)', async () => {
      const eventKey = newKey();
      const longAgo = new Date(Date.now() - 155 * 1000);
      await seed(eventKey, 'PENDING', { received_at: longAgo });
      expect(await ensure(eventKey)).toBe(true);
      const row = await read(eventKey);
      expect(row.status).toBe('PENDING');
      expect(row.received_at.getTime()).toBeGreaterThan(
        longAgo.getTime() + 60 * 1000,
      );
    });
  });

  describe('9. partial refunds against a cumulative target', () => {
    const refundRow = (
      userId: string,
      prefix: string,
      amount: number,
      metadata?: object,
    ) =>
      client.transaction.create({
        data: {
          auth0_user_id: userId,
          type: TransactionType.REFUND,
          amount_cents: -amount,
          balance_after_cents: 0,
          description: 'Earlier partial refund',
          idempotency_key: `${prefix}${amount}`,
          metadata,
        },
      });

    it('subtracts what earlier refunds took, by key prefix', async () => {
      const { id } = await createUser({ total: 1000, purchased: 1000 });
      const orderId = `ord${RUN}${randomUUID().slice(0, 6)}`;
      const prefix = `order:${orderId}:refund:`;
      // A row from before targets were kept: only the amount taken is known
      await refundRow(id, prefix, 250);
      // Another order whose id starts with the same characters is not counted
      await refundRow(id, `order:${orderId}1:refund:`, 400);

      // 500 credits, fully refunded, 250 already taken
      const refund = await billingService.refundBalance(
        id,
        { targetCents: 500, keyPrefix: prefix },
        { idempotencyKey: `${prefix}1000` },
      );

      expect(refund.refundedCents.toNumber()).toBe(250);
      expect(await balances(id)).toEqual({
        total: 750,
        subscription: 0,
        purchased: 750,
      });
    });

    it('two concurrent partial refunds of one payment take the target once', async () => {
      const { id } = await createUser({ total: 2000, purchased: 2000 });
      const prefix = `order:conc-${RUN}-${randomUUID().slice(0, 6)}:refund:`;
      // 1000 credits: 500 refunded in one webhook, 700 in the next, at once
      const [first, second] = await Promise.all([
        billingService.refundBalance(
          id,
          { targetCents: 500, keyPrefix: prefix },
          { idempotencyKey: `${prefix}500` },
        ),
        billingService.refundBalance(
          id,
          { targetCents: 700, keyPrefix: prefix },
          { idempotencyKey: `${prefix}700` },
        ),
      ]);

      // Read outside the lock, both would take their whole target (1200)
      expect(first.refundedCents.plus(second.refundedCents).toNumber()).toBe(
        700,
      );
      expect(await balances(id)).toEqual({
        total: 1300,
        subscription: 0,
        purchased: 1300,
      });
      const rows = await client.transaction.findMany({
        where: { idempotency_key: { startsWith: prefix } },
      });
      expect(rows.reduce((sum, r) => sum + r.amount_cents.toNumber(), 0)).toBe(
        -700,
      );
    });

    it('a capped refund leaves a shortfall that the next one does not take again', async () => {
      const { id } = await createUser({ total: 100, purchased: 100 });
      const prefix = `order:short-${RUN}-${randomUUID().slice(0, 6)}:refund:`;

      // 1000 credits, half refunded, but only 100 are left
      const first = await billingService.refundBalance(
        id,
        { targetCents: 500, keyPrefix: prefix },
        { idempotencyKey: `${prefix}500` },
      );
      expect(first.refundedCents.toNumber()).toBe(100);
      const row = await client.transaction.findUniqueOrThrow({
        where: { id: first.transaction!.id },
      });
      expect(row.metadata).toMatchObject({
        requestedCents: 500,
        targetCents: 500,
      });

      // The user buys more credits, then 60% of the payment is refunded:
      // 100 more, not the 500 still short plus the 100
      await billingService.addBalance(id, 1000, {
        idempotencyKey: key('topup'),
      });
      const second = await billingService.refundBalance(
        id,
        { targetCents: 600, keyPrefix: prefix },
        { idempotencyKey: `${prefix}600` },
      );
      expect(second.refundedCents.toNumber()).toBe(100);
      expect(await balances(id)).toEqual({
        total: 900,
        subscription: 0,
        purchased: 900,
      });
    });

    it('takes nothing for a smaller target than an earlier refund settled', async () => {
      const { id } = await createUser({ total: 1000, purchased: 1000 });
      const prefix = `order:late-${RUN}-${randomUUID().slice(0, 6)}:refund:`;
      await billingService.refundBalance(
        id,
        { targetCents: 600, keyPrefix: prefix },
        { idempotencyKey: `${prefix}600` },
      );

      // An older, smaller refund event arrives afterwards
      const late = await billingService.refundBalance(
        id,
        { targetCents: 300, keyPrefix: prefix },
        { idempotencyKey: `${prefix}300` },
      );

      expect(late.refundedCents.toNumber()).toBe(0);
      expect((await balances(id)).total).toBe(400);
    });
  });

  describe('10. a delivered agent call the balance cannot cover', () => {
    const agentBilling = new AgentBillingService(billingService, logger);
    const usageBilling = new AgentUsageBillingService(
      billingService,
      agentBilling,
      new TokenUsageExtractorService(logger),
      logger,
    );
    // Priced at the fallback rate (no cost config here): well above 1 cent
    const bigCall = (id: string) =>
      new AIMessage({
        id,
        content: 'a long reply',
        usage_metadata: {
          input_tokens: 100_000,
          output_tokens: 20_000,
          total_tokens: 120_000,
        },
      });
    const base = (userId: string, runKey: string) => ({
      userId,
      sessionId: 'session-1',
      runKey,
      taskId: runKey,
      agentType: 'curri',
      fallbackModelName: 'model-x',
      billed: new Set<string>(),
    });

    it('deductUpToBalance takes what is left and no more', async () => {
      const { id } = await createUser({ total: 1, purchased: 1 });
      const idempotencyKey = key('agent-call');

      const taken = await billingService.deductUpToBalance(id, 5, {
        idempotencyKey,
        modelName: 'model-x',
      });

      expect(taken.toNumber()).toBe(1);
      expect(await balances(id)).toEqual({
        total: 0,
        subscription: 0,
        purchased: 0,
      });
      const row = await client.transaction.findUniqueOrThrow({
        where: { idempotency_key: idempotencyKey },
      });
      expect(row.type).toBe(TransactionType.DEDUCTION);
      expect(row.amount_cents.toNumber()).toBe(-1);
      expect(row.metadata).toMatchObject({ requestedCents: 5 });
    });

    it('deductBalance still refuses and changes nothing', async () => {
      const { id } = await createUser({ total: 1, purchased: 1 });

      await expect(
        billingService.deductBalance(id, 5, { idempotencyKey: key('refuse') }),
      ).rejects.toBeInstanceOf(InsufficientFundsException);
      expect((await balances(id)).total).toBe(1);
    });

    it('a zero balance deducts exactly 0 and never goes negative', async () => {
      const { id } = await createUser({ total: 0 });

      const taken = await billingService.deductUpToBalance(id, 5, {
        idempotencyKey: key('empty'),
      });

      expect(taken.toNumber()).toBe(0);
      expect((await balances(id)).total).toBe(0);
    });

    it('charges the last cent, ends the run, and blocks the next turn', async () => {
      const { id } = await createUser({ total: 1, purchased: 1 });
      const runKey = `task-${RUN}-${randomUUID().slice(0, 6)}`;
      const options = base(id, runKey);
      const onInsufficientFunds = jest.fn();

      const charged = await usageBilling.billMessage({
        ...options,
        message: bigCall('msg-1'),
        onInsufficientFunds,
      });

      expect(charged).toBe(1);
      expect(onInsufficientFunds).toHaveBeenCalledTimes(1);
      expect(options.billed.has(`agent-call:${runKey}:msg-1`)).toBe(true);
      expect(await balances(id)).toEqual({
        total: 0,
        subscription: 0,
        purchased: 0,
      });
      expect(
        await client.transaction.count({
          where: { idempotency_key: `agent-call:${runKey}:msg-1` },
        }),
      ).toBe(1);

      // The controller's pre-run check: a short message still has a cost
      const estimate = agentBilling.estimateInvocationCost('model-x', 600);
      expect(estimate.greaterThan(0)).toBe(true);
      await expect(
        agentBilling.checkBalanceBeforeInvocation(id, estimate),
      ).rejects.toBeInstanceOf(InsufficientFundsException);
    });

    it('a redelivered call under the same key changes nothing', async () => {
      const { id } = await createUser({ total: 50, purchased: 50 });
      const runKey = `task-${RUN}-${randomUUID().slice(0, 6)}`;
      const onInsufficientFunds = jest.fn();

      const first = await usageBilling.billMessage({
        ...base(id, runKey),
        message: bigCall('msg-1'),
        onInsufficientFunds,
      });
      // A second process bills the same call with a fresh in-memory set
      const second = await usageBilling.billMessage({
        ...base(id, runKey),
        message: bigCall('msg-1'),
        onInsufficientFunds,
      });

      expect(first).toBe(50);
      expect(second).toBe(0);
      expect((await balances(id)).total).toBe(0);
    });
  });
});
