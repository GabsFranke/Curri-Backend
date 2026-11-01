/**
 * Real-database checks of the billing fixes: refunds taken from the bucket
 * that was granted (and capped, so no bucket goes negative), the row lock in
 * clearSubscriptionCredits, the welcome credit race on its idempotency key,
 * and the webhook controller's event reclaim and refund share arithmetic.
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
import { BillingService } from './billing.service';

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

    it('skips a PENDING event received just now', async () => {
      const eventKey = newKey();
      await seed(eventKey, 'PENDING');
      expect(await ensure(eventKey)).toBe(false);
    });

    it('reclaims a PENDING event received 10 minutes ago', async () => {
      const eventKey = newKey();
      const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
      await seed(eventKey, 'PENDING', { received_at: tenMinutesAgo });
      expect(await ensure(eventKey)).toBe(true);
      const row = await read(eventKey);
      expect(row.status).toBe('PENDING');
      expect(row.received_at.getTime()).toBeGreaterThan(
        tenMinutesAgo.getTime() + 60 * 1000,
      );
    });
  });

  it('9. refundAmountToTake sums earlier REFUND rows by key prefix', async () => {
    const { id } = await createUser({ total: 0 });
    const orderId = `ord${RUN}${randomUUID().slice(0, 6)}`;

    await client.transaction.create({
      data: {
        auth0_user_id: id,
        type: TransactionType.REFUND,
        amount_cents: -250,
        balance_after_cents: 0,
        description: 'Earlier partial refund',
        idempotency_key: `order:${orderId}:refund:500`,
      },
    });

    const take = (prefix: string) =>
      controller['refundAmountToTake'](500, 1000, 1000, prefix);

    // 500 credits, fully refunded, 250 already taken
    expect((await take(`order:${orderId}:refund:`)).toNumber()).toBe(250);

    // Another order whose id starts with the same characters is not counted
    const otherPrefix = `order:${orderId}1:refund:`;
    expect((await take(otherPrefix)).toNumber()).toBe(500);
  });
});
