import { LemonSqueezyWebhookController } from './lemon-squeezy.webhook.controller';
import type { LemonSqueezyService } from './lemon-squeezy.service';
import type { BillingService } from '../billing/billing.service';
import type { PrismaService } from '../database/prisma.service';
import type { ConfigService } from '@nestjs/config';
import type { LemonSqueezyWebhookEvent } from './types/webhook-events';
import {
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';

const SUBSCRIPTION_ID = '1';
const USER_ID = 'auth0|user-1';
const ENDS_AT = '2026-11-28T00:00:00.000Z';
const SUB_VARIANT = '100';
const ONE_TIME_VARIANT = '200';
const UPGRADE_VARIANT = '101';
const PREMIUM_VARIANT = '102';
const PLAN_CREDITS = 1000;
const UPGRADE_CREDITS = 3000;
const PERIOD_START = new Date('2026-11-01T00:00:00.000Z');

const lemonSqueezyConfig = {
  subscriptionVariants: [
    {
      variantId: SUB_VARIANT,
      tier: 'BASIC',
      creditsCents: PLAN_CREDITS,
      price: 10,
      billingIntervalMonths: 1,
    },
    {
      variantId: UPGRADE_VARIANT,
      tier: 'STANDARD',
      creditsCents: UPGRADE_CREDITS,
      price: 30,
      billingIntervalMonths: 1,
    },
    {
      variantId: PREMIUM_VARIANT,
      tier: 'PREMIUM',
      creditsCents: 3300,
      price: 30,
      billingIntervalMonths: 12,
    },
  ],
  oneTimeVariants: [{ variantId: ONE_TIME_VARIANT, amountCents: 500 }],
};

function setup() {
  // Mimics processedLemonSqueezyEvent: a unique event_id column plus a status
  const processedEvents = new Map<
    string,
    { status: string; received_at: Date }
  >();
  const refundTransactions: {
    idempotency_key: string;
    amount_cents: Decimal;
  }[] = [];
  const prisma = {
    processedLemonSqueezyEvent: {
      create: jest.fn(({ data }: { data: { event_id: string } }) => {
        if (processedEvents.has(data.event_id)) {
          return Promise.reject(
            Object.assign(new Error('unique'), { code: 'P2002' }),
          );
        }
        processedEvents.set(data.event_id, {
          status: 'PENDING',
          received_at: new Date(),
        });
        return Promise.resolve({});
      }),
      findUnique: jest.fn(({ where }: { where: { event_id: string } }) =>
        Promise.resolve(processedEvents.get(where.event_id) ?? null),
      ),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { event_id: string };
          data: { status: string };
        }) => {
          const row = processedEvents.get(where.event_id);
          if (row) row.status = data.status;
          return Promise.resolve({});
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: {
            event_id: string;
            OR: { status: string; received_at?: { lt: Date } }[];
          };
          data: { status: string; received_at: Date };
        }) => {
          const row = processedEvents.get(where.event_id);
          const claimable = where.OR.some(
            (c) =>
              row?.status === c.status &&
              (!c.received_at || row.received_at < c.received_at.lt),
          );
          if (!row || !claimable) return Promise.resolve({ count: 0 });
          row.status = data.status;
          row.received_at = data.received_at;
          return Promise.resolve({ count: 1 });
        },
      ),
    },
    transaction: {
      // The purchase or grant row a refund reads; none means the config amount
      findFirst: jest
        .fn()
        .mockResolvedValue(null as { amount_cents: Decimal } | null),
    },
    appUser: {
      findUnique: jest.fn().mockResolvedValue({ auth0_user_id: USER_ID }),
    },
    subscription: {
      // The lookup of the user's other subscription (subscription_id: { not })
      // finds none by default
      findFirst: jest.fn(
        ({
          where,
        }: {
          where: { subscription_id: unknown };
        }): Promise<Record<string, unknown> | null> =>
          Promise.resolve(
            typeof where.subscription_id === 'string'
              ? {
                  auth0_user_id: USER_ID,
                  plan_id: SUB_VARIANT,
                  tier: 'BASIC',
                  current_period_start: PERIOD_START,
                  canceled_at: null,
                  refunded_at: null,
                }
              : null,
          ),
      ),
      upsert: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const billingService = {
    clearSubscriptionCredits: jest.fn().mockResolvedValue(0),
    addBalance: jest.fn().mockResolvedValue({ created: true }),
    // Records what a refund took, like the REFUND transaction the real one
    // writes: a cumulative target takes what earlier refunds left, and a key
    // that is taken already changes nothing
    refundBalance: jest.fn(
      (
        _userId: string,
        refund: { targetCents: Decimal; keyPrefix: string },
        metadata: {
          idempotencyKey: string;
          lemonSqueezySubscriptionId?: string;
        },
      ) => {
        if (
          refundTransactions.some(
            (t) => t.idempotency_key === metadata.idempotencyKey,
          )
        ) {
          return Promise.resolve({
            created: false,
            refundedCents: new Decimal(0),
          });
        }
        const refundedCents = Decimal.max(
          0,
          refund.targetCents.minus(
            refundTransactions
              .filter((t) => t.idempotency_key.startsWith(refund.keyPrefix))
              .reduce(
                (sum, t) => sum.plus(t.amount_cents.abs()),
                new Decimal(0),
              ),
          ),
        );
        refundTransactions.push({
          idempotency_key: metadata.idempotencyKey,
          amount_cents: refundedCents.neg(),
        });
        return Promise.resolve({ created: true, refundedCents });
      },
    ),
    renewSubscriptionCredits: jest
      .fn()
      .mockResolvedValue({ created: true, expiredCents: 0 }),
  };
  const lemonSqueezyService = {
    verifyWebhookSignature: jest.fn().mockReturnValue(true),
    unmarshalWebhook: jest.fn((rawBody: string) => JSON.parse(rawBody)),
    // Lemon Squeezy agrees with our row unless a test says otherwise: created
    // when the first period started, still running
    getSubscription: jest.fn(async () => {
      const row = (await prisma.subscription.findFirst({
        where: { subscription_id: SUBSCRIPTION_ID },
      })) as { plan_id: string };
      return {
        attributes: {
          variant_id: Number(row.plan_id),
          created_at: PERIOD_START.toISOString(),
          cancelled: false,
        },
      };
    }),
    cancelSubscription: jest.fn().mockResolvedValue({}),
    // Another payment of the subscription stays paid unless a test says otherwise
    listSubscriptionInvoices: jest.fn().mockResolvedValue([
      {
        id: 'invoice-0',
        attributes: { status: 'paid', total: 1000, refunded_amount: 0 },
      },
    ]),
  };
  const configService = { get: jest.fn().mockReturnValue(lemonSqueezyConfig) };
  const controller = new LemonSqueezyWebhookController(
    lemonSqueezyService as unknown as LemonSqueezyService,
    billingService as unknown as BillingService,
    prisma as unknown as PrismaService,
    configService as unknown as ConfigService,
  );
  // The handlers are private; the routing in handleWebhook only dispatches to them.
  const handlers = controller as unknown as {
    handleSubscriptionCancelled(event: LemonSqueezyWebhookEvent): Promise<void>;
    handleSubscriptionExpired(event: LemonSqueezyWebhookEvent): Promise<void>;
    handleSubscriptionResumed(event: LemonSqueezyWebhookEvent): Promise<void>;
  };
  const deliver = (body: object) =>
    controller.handleWebhook({ rawBody: JSON.stringify(body) } as never, 'sig');
  return {
    prisma,
    billingService,
    lemonSqueezyService,
    handlers,
    deliver,
    processedEvents,
  };
}

const event = (name: string, endsAt: string | null = ENDS_AT) =>
  ({
    meta: { event_name: name },
    data: {
      id: SUBSCRIPTION_ID,
      type: 'subscriptions',
      attributes: { ends_at: endsAt, status: 'cancelled' },
    },
  }) as unknown as LemonSqueezyWebhookEvent;

const subscriptionEvent = (
  name: string,
  attributes: Record<string, unknown> = {},
) => ({
  meta: { event_name: name, custom_data: { auth0_user_id: USER_ID } },
  data: {
    id: SUBSCRIPTION_ID,
    type: 'subscriptions',
    attributes: {
      variant_id: Number(SUB_VARIANT),
      status: 'active',
      cancelled: false,
      renews_at: '2026-12-01T00:00:00.000Z',
      ends_at: null,
      created_at: '2026-11-01T00:00:00.000Z',
      updated_at: '2026-11-01T00:00:00.000Z',
      ...attributes,
    },
  },
});

/** An order names no subscription: the lookup by user and variant finds this one. */
const findsSubscriptionByVariant = (
  prisma: ReturnType<typeof setup>['prisma'],
) =>
  prisma.subscription.findFirst.mockImplementation(
    ({ where }: { where: { subscription_id?: unknown } }) =>
      Promise.resolve(
        where.subscription_id === undefined
          ? { subscription_id: SUBSCRIPTION_ID }
          : { auth0_user_id: USER_ID, plan_id: SUB_VARIANT },
      ),
  );

const orderEvent = (
  name: string,
  updatedAt: string,
  refundedAmount = 500,
  variantId = ONE_TIME_VARIANT,
) => ({
  meta: { event_name: name, custom_data: { auth0_user_id: USER_ID } },
  data: {
    id: 'order-1',
    type: 'orders',
    attributes: {
      first_order_item: { variant_id: Number(variantId) },
      refunded_amount: refundedAmount,
      total: 500,
      updated_at: updatedAt,
    },
  },
});

const invoiceRefundEvent = (
  refundedAmount: number,
  updatedAt: string,
  extra: Record<string, unknown> = {},
) => ({
  meta: {
    event_name: 'subscription_payment_refunded',
    custom_data: { auth0_user_id: USER_ID },
  },
  data: {
    id: 'invoice-1',
    type: 'subscription-invoices',
    attributes: {
      subscription_id: Number(SUBSCRIPTION_ID),
      refunded_amount: refundedAmount,
      total: 2000,
      updated_at: updatedAt,
      ...extra,
    },
  },
});

const invoiceEvent = (
  billingReason: string,
  createdAt: string,
  amounts: { total_usd: number; tax_usd: number } = {
    total_usd: 1000,
    tax_usd: 0,
  },
) => ({
  meta: {
    event_name: 'subscription_payment_success',
    custom_data: { auth0_user_id: USER_ID },
  },
  data: {
    id: `invoice-${createdAt}`,
    type: 'subscription-invoices',
    attributes: {
      subscription_id: Number(SUBSCRIPTION_ID),
      billing_reason: billingReason,
      created_at: createdAt,
      updated_at: createdAt,
      ...amounts,
    },
  },
});

const paymentFailedEvent = () => ({
  ...invoiceEvent('renewal', '2026-12-01T00:00:00.000Z'),
  meta: {
    event_name: 'subscription_payment_failed',
    custom_data: { auth0_user_id: USER_ID },
  },
});

describe('LemonSqueezyWebhookController webhook idempotency', () => {
  it('processes a cancellation after the subscription was created', async () => {
    const { prisma, billingService, deliver } = setup();

    await deliver(subscriptionEvent('subscription_created'));
    await deliver(
      subscriptionEvent('subscription_cancelled', {
        status: 'cancelled',
        cancelled: true,
        ends_at: ENDS_AT,
        updated_at: '2026-11-10T00:00:00.000Z',
      }),
    );

    expect(billingService.addBalance).toHaveBeenCalledTimes(1);
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: expect.objectContaining({ cancel_at_period_end: true }),
    });
  });

  it('processes an expiry after the cancellation', async () => {
    const { billingService, deliver } = setup();

    await deliver(
      subscriptionEvent('subscription_cancelled', {
        status: 'cancelled',
        cancelled: true,
        ends_at: ENDS_AT,
        updated_at: '2026-11-10T00:00:00.000Z',
      }),
    );
    await deliver(
      subscriptionEvent('subscription_expired', {
        status: 'expired',
        updated_at: ENDS_AT,
      }),
    );

    expect(billingService.clearSubscriptionCredits).toHaveBeenCalledWith(
      USER_ID,
      SUBSCRIPTION_ID,
    );
  });

  it('skips an identical redelivery', async () => {
    const { prisma, billingService, deliver } = setup();
    const body = subscriptionEvent('subscription_cancelled', {
      status: 'cancelled',
      cancelled: true,
      ends_at: ENDS_AT,
    });

    await deliver(body);
    await deliver(body);

    expect(prisma.subscription.updateMany).toHaveBeenCalledTimes(1);
    expect(billingService.clearSubscriptionCredits).not.toHaveBeenCalled();
  });

  it('processes a refund after the order was created', async () => {
    const { billingService, deliver } = setup();

    await deliver(orderEvent('order_created', '2026-11-01T00:00:00.000Z'));
    await deliver(orderEvent('order_refunded', '2026-11-02T00:00:00.000Z'));

    expect(billingService.addBalance).toHaveBeenCalledTimes(1);
    expect(billingService.refundBalance).toHaveBeenCalledTimes(1);
  });

  it('marks a failing event FAILED and answers with a 500 so it is redelivered', async () => {
    const { prisma, billingService, deliver } = setup();
    billingService.addBalance.mockRejectedValueOnce(new Error('db down'));

    await expect(
      deliver(orderEvent('order_created', '2026-11-01T00:00:00.000Z')),
    ).rejects.toThrow(InternalServerErrorException);

    expect(prisma.processedLemonSqueezyEvent.update).toHaveBeenCalledWith({
      where: { event_id: expect.stringContaining('order_created:order-1:') },
      data: expect.objectContaining({
        status: 'FAILED',
        error_message: 'db down',
      }),
    });
  });

  it('reclaims and processes a redelivered FAILED event', async () => {
    const { billingService, deliver } = setup();
    const body = orderEvent('order_created', '2026-11-01T00:00:00.000Z');
    billingService.addBalance.mockRejectedValueOnce(new Error('db down'));

    await expect(deliver(body)).rejects.toThrow(InternalServerErrorException);
    await deliver(body);

    expect(billingService.addBalance).toHaveBeenCalledTimes(2);
  });

  it('skips a redelivered COMPLETED event', async () => {
    const { billingService, deliver } = setup();
    const body = orderEvent('order_created', '2026-11-01T00:00:00.000Z');

    await deliver(body);
    await deliver(body);

    expect(billingService.addBalance).toHaveBeenCalledTimes(1);
  });

  it('answers a redelivery with a 409 while the first run is still PENDING, so Lemon Squeezy retries', async () => {
    const { billingService, deliver, processedEvents } = setup();
    const body = orderEvent('order_created', '2026-11-01T00:00:00.000Z');
    await deliver(body);
    const row = [...processedEvents.values()][0];
    row.status = 'PENDING';
    row.received_at = new Date(Date.now() - 30 * 1000);

    await expect(deliver(body)).rejects.toThrow(ConflictException);

    expect(billingService.addBalance).toHaveBeenCalledTimes(1);
  });

  it('retries a PENDING event whose run crashed more than a minute ago', async () => {
    const { billingService, deliver, processedEvents } = setup();
    const body = orderEvent('order_created', '2026-11-01T00:00:00.000Z');
    await deliver(body);
    const row = [...processedEvents.values()][0];
    row.status = 'PENDING';
    row.received_at = new Date(Date.now() - 2 * 60 * 1000);

    await deliver(body);

    expect(billingService.addBalance).toHaveBeenCalledTimes(2);
  });

  it('reclaims a crashed PENDING event at the last of Lemon Squeezy retries (about 155 s)', async () => {
    const { billingService, deliver, processedEvents } = setup();
    const body = orderEvent('order_created', '2026-11-01T00:00:00.000Z');
    await deliver(body);
    const row = [...processedEvents.values()][0];
    row.status = 'PENDING';
    // The retries at 5 s and 30 s find the row too young; the one at 155 s
    // reclaims it
    for (const age of [5, 30]) {
      row.received_at = new Date(Date.now() - age * 1000);
      await expect(deliver(body)).rejects.toThrow(ConflictException);
    }
    row.received_at = new Date(Date.now() - 155 * 1000);

    await deliver(body);

    expect(billingService.addBalance).toHaveBeenCalledTimes(2);
  });

  it('keys on a hash of the body when updated_at is missing', async () => {
    const { prisma, deliver } = setup();
    const body = subscriptionEvent('subscription_paused');
    delete (body.data.attributes as Record<string, unknown>).updated_at;

    await deliver(body);
    await deliver(body);

    const keys = prisma.processedLemonSqueezyEvent.create.mock.calls.map(
      (call) => call[0].data.event_id,
    );
    expect(keys[0]).toMatch(/^subscription_paused:1:[0-9a-f]{64}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(prisma.subscription.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('LemonSqueezyWebhookController subscription_updated plan change', () => {
  it('writes the new tier and plan and grants no credits', async () => {
    const { prisma, billingService, deliver } = setup();

    await deliver(
      subscriptionEvent('subscription_updated', {
        variant_id: Number(UPGRADE_VARIANT),
      }),
    );

    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: expect.objectContaining({
        tier: 'STANDARD',
        plan_id: UPGRADE_VARIANT,
      }),
    });
    expect(billingService.addBalance).not.toHaveBeenCalled();
    expect(billingService.renewSubscriptionCredits).not.toHaveBeenCalled();
  });

  it.each(['subscription_updated', 'subscription_plan_changed'])(
    'raises the tier from %s when the variant is higher',
    async (name) => {
      const { prisma, deliver } = setup();

      await deliver(
        subscriptionEvent(name, { variant_id: Number(UPGRADE_VARIANT) }),
      );

      expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
        where: { subscription_id: SUBSCRIPTION_ID },
        data: expect.objectContaining({
          tier: 'STANDARD',
          plan_id: UPGRADE_VARIANT,
        }),
      });
    },
  );

  it.each(['subscription_updated', 'subscription_plan_changed'])(
    'writes the lower tier from %s when the variant is lower',
    async (name) => {
      const { prisma, billingService, deliver } = setup();
      prisma.subscription.findFirst.mockResolvedValue({
        auth0_user_id: USER_ID,
        plan_id: UPGRADE_VARIANT,
        tier: 'STANDARD',
      });

      await deliver(subscriptionEvent(name));

      const data = prisma.subscription.updateMany.mock.calls[0][0].data;
      expect(data.plan_id).toBe(SUB_VARIANT);
      expect(data.tier).toBe('BASIC');
      expect(billingService.addBalance).not.toHaveBeenCalled();
      expect(billingService.renewSubscriptionCredits).not.toHaveBeenCalled();
    },
  );

  it.each(['subscription_updated', 'subscription_plan_changed'])(
    'starts a new period from %s when a portal change moves to another billing interval',
    async (name) => {
      const { prisma, deliver } = setup();

      await deliver(
        subscriptionEvent(name, {
          variant_id: Number(PREMIUM_VARIANT),
          updated_at: '2026-11-13T23:10:45.000Z',
        }),
      );

      expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
        where: { subscription_id: SUBSCRIPTION_ID },
        data: expect.objectContaining({
          plan_id: PREMIUM_VARIANT,
          current_period_start: new Date('2026-11-13T23:10:45.000Z'),
        }),
      });
    },
  );

  it('keeps the period start when the new plan has the same billing interval', async () => {
    const { prisma, deliver } = setup();

    await deliver(
      subscriptionEvent('subscription_updated', {
        variant_id: Number(UPGRADE_VARIANT),
      }),
    );

    const data = prisma.subscription.updateMany.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('current_period_start');
  });

  it('keeps the period start when plan_id is already the event variant', async () => {
    const { prisma, deliver } = setup();
    // The app's own change wrote plan_id first, across intervals
    prisma.subscription.findFirst.mockResolvedValue({
      auth0_user_id: USER_ID,
      plan_id: PREMIUM_VARIANT,
      tier: 'PREMIUM',
    });

    await deliver(
      subscriptionEvent('subscription_updated', {
        variant_id: Number(PREMIUM_VARIANT),
      }),
    );

    const data = prisma.subscription.updateMany.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('current_period_start');
  });
});

describe('LemonSqueezyWebhookController subscription_updated for a deleted account', () => {
  it('returns cleanly and creates nothing for an unknown subscription of a user who is gone', async () => {
    const { prisma, billingService, deliver } = setup();
    prisma.subscription.findFirst.mockResolvedValue(null);
    prisma.appUser.findUnique.mockResolvedValue(null);

    await deliver(subscriptionEvent('subscription_updated'));

    expect(prisma.appUser.findUnique).toHaveBeenCalledWith({
      where: { auth0_user_id: USER_ID },
      select: { auth0_user_id: true },
    });
    expect(prisma.subscription.upsert).not.toHaveBeenCalled();
    expect(prisma.subscription.updateMany).not.toHaveBeenCalled();
    expect(billingService.addBalance).not.toHaveBeenCalled();
  });

  it('still creates the record for an unknown subscription of an existing user', async () => {
    const { prisma, deliver } = setup();
    prisma.subscription.findFirst.mockResolvedValue(null);

    await deliver(subscriptionEvent('subscription_updated'));

    expect(prisma.subscription.upsert).toHaveBeenCalledTimes(1);
  });
});

describe('LemonSqueezyWebhookController subscription cancellation', () => {
  it('keeps the plan and its credits when the user cancels, until the paid period ends', async () => {
    const { prisma, billingService, handlers } = setup();

    await handlers.handleSubscriptionCancelled(event('subscription_cancelled'));

    expect(billingService.clearSubscriptionCredits).not.toHaveBeenCalled();
    const { data } = prisma.subscription.updateMany.mock.calls[0][0];
    // The status is left alone, so the user stays on the plan
    expect(data).not.toHaveProperty('status');
    expect(data).toEqual({
      cancel_at_period_end: true,
      canceled_at: expect.any(Date),
      current_period_end: new Date(ENDS_AT),
    });
  });

  it('maps a cancelled status to ACTIVE with cancel_at_period_end', async () => {
    const { prisma, deliver } = setup();

    await deliver(
      subscriptionEvent('subscription_updated', {
        status: 'cancelled',
        cancelled: true,
        renews_at: null,
        ends_at: ENDS_AT,
      }),
    );

    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: expect.objectContaining({
        status: 'ACTIVE',
        cancel_at_period_end: true,
        current_period_end: new Date(ENDS_AT),
      }),
    });
  });

  it('maps an expired status to CANCELED', async () => {
    const { prisma, deliver } = setup();

    await deliver(
      subscriptionEvent('subscription_updated', {
        status: 'expired',
        cancelled: true,
        renews_at: null,
        ends_at: ENDS_AT,
      }),
    );

    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: expect.objectContaining({
        status: 'CANCELED',
        cancel_at_period_end: false,
      }),
    });
  });

  it('clears the scheduled cancellation when the subscription is resumed', async () => {
    const { prisma, handlers } = setup();

    await handlers.handleSubscriptionResumed(
      subscriptionEvent('subscription_resumed'),
    );

    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: expect.objectContaining({
        status: 'ACTIVE',
        cancel_at_period_end: false,
        canceled_at: null,
      }),
    });
  });
});

describe('LemonSqueezyWebhookController subscription credits', () => {
  it('removes the subscription credits when the period ends without a renewal', async () => {
    const { prisma, billingService, handlers } = setup();

    await handlers.handleSubscriptionExpired(event('subscription_expired'));

    expect(billingService.clearSubscriptionCredits).toHaveBeenCalledWith(
      USER_ID,
      SUBSCRIPTION_ID,
    );
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: { status: 'CANCELED', cancel_at_period_end: false },
    });
  });

  it('keeps the credits when the user has another live subscription', async () => {
    const { prisma, billingService, handlers } = setup();
    prisma.subscription.findFirst.mockImplementation(
      ({ where }: { where: { subscription_id: unknown } }) =>
        Promise.resolve(
          typeof where.subscription_id === 'string'
            ? { auth0_user_id: USER_ID }
            : { subscription_id: 'sub-2' },
        ),
    );

    await handlers.handleSubscriptionExpired(event('subscription_expired'));

    expect(prisma.subscription.findFirst).toHaveBeenCalledWith({
      where: {
        auth0_user_id: USER_ID,
        subscription_id: { not: SUBSCRIPTION_ID },
        status: { in: ['ACTIVE', 'TRIALING', 'PASTDUE'] },
        refunded_at: null,
      },
      select: { subscription_id: true },
    });
    expect(billingService.clearSubscriptionCredits).not.toHaveBeenCalled();
    // The expired subscription itself still ends
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: { status: 'CANCELED', cancel_at_period_end: false },
    });
  });

  it('sets the subscription credits to the plan amount on a renewal', async () => {
    const { billingService, deliver } = setup();

    await deliver(invoiceEvent('renewal', '2026-12-01T00:00:00.000Z'));

    expect(billingService.renewSubscriptionCredits).toHaveBeenCalledWith(
      USER_ID,
      PLAN_CREDITS,
      expect.objectContaining({
        lemonSqueezySubscriptionId: SUBSCRIPTION_ID,
        idempotencyKey: expect.stringContaining('2026-12-01T00:00:00.000Z'),
      }),
    );
    expect(billingService.addBalance).not.toHaveBeenCalled();
  });

  it('sets the subscription credits to the plan amount when a payment is recovered', async () => {
    const { prisma, billingService, deliver } = setup();

    await deliver({
      ...invoiceEvent('renewal', '2026-12-01T00:00:00.000Z'),
      meta: {
        event_name: 'subscription_payment_recovered',
        custom_data: { auth0_user_id: USER_ID },
      },
    });

    expect(billingService.renewSubscriptionCredits).toHaveBeenCalledWith(
      USER_ID,
      PLAN_CREDITS,
      expect.objectContaining({
        lemonSqueezySubscriptionId: SUBSCRIPTION_ID,
        idempotencyKey: `subscription:${SUBSCRIPTION_ID}:monthly:2026-12-01T00:00:00.000Z`,
      }),
    );
    expect(billingService.addBalance).not.toHaveBeenCalled();
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: { status: 'ACTIVE' },
    });
  });

  it('moves the period start forward on a renewal, never back, and clears a refund mark', async () => {
    const { prisma, deliver } = setup();

    await deliver(invoiceEvent('renewal', '2026-12-01T00:00:00.000Z'));

    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: {
        subscription_id: SUBSCRIPTION_ID,
        current_period_start: { lt: new Date('2026-12-01T00:00:00.000Z') },
      },
      data: {
        current_period_start: new Date('2026-12-01T00:00:00.000Z'),
        refunded_at: null,
      },
    });
  });

  it('resets the credits to the plan of plan_id on a renewal', async () => {
    const { billingService, deliver } = setup();

    await deliver(invoiceEvent('renewal', '2026-12-01T00:00:00.000Z'));

    expect(billingService.renewSubscriptionCredits).toHaveBeenCalledWith(
      USER_ID,
      PLAN_CREDITS,
      expect.objectContaining({ lemonSqueezySubscriptionId: SUBSCRIPTION_ID }),
    );
  });

  it('moves the period start the same way when a renewal payment is recovered', async () => {
    const { prisma, billingService, deliver } = setup();

    await deliver({
      ...invoiceEvent('renewal', '2026-12-01T00:00:00.000Z'),
      meta: {
        event_name: 'subscription_payment_recovered',
        custom_data: { auth0_user_id: USER_ID },
      },
    });

    expect(billingService.renewSubscriptionCredits).toHaveBeenCalledWith(
      USER_ID,
      PLAN_CREDITS,
      expect.objectContaining({ lemonSqueezySubscriptionId: SUBSCRIPTION_ID }),
    );
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: {
        subscription_id: SUBSCRIPTION_ID,
        current_period_start: { lt: new Date('2026-12-01T00:00:00.000Z') },
      },
      data: {
        current_period_start: new Date('2026-12-01T00:00:00.000Z'),
        refunded_at: null,
      },
    });
  });

  it('grants nothing for the first invoice', async () => {
    const { prisma, billingService, deliver } = setup();
    const initial = invoiceEvent('initial', '2026-11-01T00:00:00.000Z');

    await deliver(initial);
    await deliver({
      ...initial,
      meta: { ...initial.meta, event_name: 'subscription_payment_recovered' },
    });

    expect(billingService.addBalance).not.toHaveBeenCalled();
    expect(billingService.renewSubscriptionCredits).not.toHaveBeenCalled();
    // A recovered payment still returns the subscription to ACTIVE
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: { status: 'ACTIVE' },
    });
  });

  it('clears the subscription credits when the only subscription fails to pay', async () => {
    const { prisma, billingService, deliver } = setup();

    await deliver(paymentFailedEvent());

    expect(billingService.clearSubscriptionCredits).toHaveBeenCalledWith(
      USER_ID,
      SUBSCRIPTION_ID,
    );
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: { status: 'PASTDUE' },
    });
  });

  it('keeps the credits and the status when an upgrade charge fails', async () => {
    const { prisma, billingService, deliver } = setup();
    const body = paymentFailedEvent();

    await deliver({
      ...body,
      data: {
        ...body.data,
        attributes: { ...body.data.attributes, billing_reason: 'updated' },
      },
    });

    expect(billingService.clearSubscriptionCredits).not.toHaveBeenCalled();
    expect(prisma.subscription.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the credits when a payment fails while the user has another live subscription', async () => {
    const { prisma, billingService, deliver } = setup();
    prisma.subscription.findFirst.mockImplementation(
      ({ where }: { where: { subscription_id: unknown } }) =>
        Promise.resolve(
          typeof where.subscription_id === 'string'
            ? { auth0_user_id: USER_ID }
            : { subscription_id: 'sub-2' },
        ),
    );

    await deliver(paymentFailedEvent());

    expect(prisma.subscription.findFirst).toHaveBeenCalledWith({
      where: {
        auth0_user_id: USER_ID,
        subscription_id: { not: SUBSCRIPTION_ID },
        status: { in: ['ACTIVE', 'TRIALING', 'PASTDUE'] },
        refunded_at: null,
      },
      select: { subscription_id: true },
    });
    expect(billingService.clearSubscriptionCredits).not.toHaveBeenCalled();
    // The failing subscription itself is still marked past due
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: { status: 'PASTDUE' },
    });
  });

  it('grants the first period once, from subscription_created', async () => {
    const { billingService, deliver } = setup();

    await deliver(subscriptionEvent('subscription_created'));
    await deliver(invoiceEvent('initial', '2026-11-01T00:00:00.000Z'));

    expect(billingService.addBalance).toHaveBeenCalledTimes(1);
    expect(billingService.addBalance).toHaveBeenCalledWith(
      USER_ID,
      PLAN_CREDITS,
      expect.objectContaining({ lemonSqueezySubscriptionId: SUBSCRIPTION_ID }),
    );
    expect(billingService.renewSubscriptionCredits).not.toHaveBeenCalled();
  });
});

describe('LemonSqueezyWebhookController plan change payments', () => {
  const CREATED_AT = '2026-11-13T10:00:00.000Z';
  type Amounts = { total_usd: number; tax_usd: number };
  const planChange = (
    amounts?: Amounts,
    name = 'subscription_payment_success',
    createdAt = CREATED_AT,
    updatedAt = createdAt,
  ) => {
    const base = invoiceEvent('updated', createdAt, amounts);
    return {
      ...base,
      meta: { ...base.meta, event_name: name },
      data: {
        ...base.data,
        attributes: { ...base.data.attributes, updated_at: updatedAt },
      },
    };
  };
  const onPremium = (prisma: ReturnType<typeof setup>['prisma']) =>
    prisma.subscription.findFirst.mockResolvedValue({
      subscription_id: SUBSCRIPTION_ID,
      auth0_user_id: USER_ID,
      plan_id: PREMIUM_VARIANT,
      tier: 'PREMIUM',
    });
  // The ledger keeps one grant per key, like the real addBalance
  const keepLedger = (
    billingService: ReturnType<typeof setup>['billingService'],
  ) => {
    const granted = new Map<string, number>();
    billingService.addBalance.mockImplementation(
      (_userId: string, cents: number, meta: { idempotencyKey: string }) => {
        const created = !granted.has(meta.idempotencyKey);
        if (created) granted.set(meta.idempotencyKey, cents);
        return Promise.resolve({ created });
      },
    );
    return granted;
  };

  it('adds the credits that 1000 cents buy on PREMIUM, without resetting the balance', async () => {
    const { prisma, billingService, deliver } = setup();
    onPremium(prisma);

    await deliver(planChange());

    expect(billingService.addBalance).toHaveBeenCalledTimes(1);
    expect(billingService.addBalance).toHaveBeenCalledWith(
      USER_ID,
      1100,
      expect.objectContaining({
        lemonSqueezySubscriptionId: SUBSCRIPTION_ID,
        idempotencyKey: `subscription:${SUBSCRIPTION_ID}:monthly:${CREATED_AT}`,
      }),
    );
    expect(billingService.renewSubscriptionCredits).not.toHaveBeenCalled();
    // Only a renewal moves the period start
    expect(prisma.subscription.updateMany).not.toHaveBeenCalled();
  });

  it('leaves the tax out of what the credits are computed from', async () => {
    const { prisma, billingService, deliver } = setup();
    onPremium(prisma);

    await deliver(planChange({ total_usd: 1210, tax_usd: 210 }));

    expect(billingService.addBalance.mock.calls[0][1]).toBe(1100);
  });

  it('uses the plan the subscription is on now', async () => {
    const { billingService, deliver } = setup();

    // The default row is on BASIC: 1000 cents buy 1000 of its 1000 credits
    await deliver(planChange());

    expect(billingService.addBalance.mock.calls[0][1]).toBe(1000);
  });

  it('prices the credits from the plan Lemon Squeezy reports when our row is older', async () => {
    const { billingService, lemonSqueezyService, deliver } = setup();
    // The default row is still on BASIC; Lemon Squeezy has moved to PREMIUM
    lemonSqueezyService.getSubscription.mockResolvedValue({
      attributes: {
        variant_id: Number(PREMIUM_VARIANT),
        created_at: PERIOD_START.toISOString(),
        cancelled: false,
      },
    });

    await deliver(planChange());

    expect(lemonSqueezyService.getSubscription).toHaveBeenCalledWith(
      SUBSCRIPTION_ID,
    );
    expect(billingService.addBalance.mock.calls[0][1]).toBe(1100);
  });

  it('grants nothing for a zero or negative amount', async () => {
    const { prisma, billingService, deliver } = setup();
    onPremium(prisma);

    await deliver(planChange({ total_usd: 0, tax_usd: 0 }));
    await deliver(
      planChange(
        { total_usd: 100, tax_usd: 200 },
        'subscription_payment_success',
        '2026-11-14T10:00:00.000Z',
      ),
    );

    expect(billingService.addBalance).not.toHaveBeenCalled();
  });

  it('grants one invoice once when it is delivered again', async () => {
    const { prisma, billingService, deliver } = setup();
    onPremium(prisma);
    const granted = keepLedger(billingService);

    // Two events for the same invoice (updated_at differs, so both run)
    await deliver(planChange());
    await deliver(
      planChange(
        undefined,
        'subscription_payment_success',
        CREATED_AT,
        '2026-11-13T10:05:00.000Z',
      ),
    );

    expect(billingService.addBalance).toHaveBeenCalledTimes(2);
    expect(granted.size).toBe(1);
  });

  it('grants a second plan change in the same period separately', async () => {
    const { prisma, billingService, deliver } = setup();
    onPremium(prisma);
    const granted = keepLedger(billingService);

    await deliver(planChange());
    await deliver(
      planChange(
        undefined,
        'subscription_payment_success',
        '2026-11-20T10:00:00.000Z',
      ),
    );

    expect(granted.size).toBe(2);
  });

  it('grants the credits when a failed plan change payment is recovered', async () => {
    const { prisma, billingService, deliver } = setup();
    onPremium(prisma);

    await deliver(planChange(undefined, 'subscription_payment_recovered'));

    expect(billingService.addBalance).toHaveBeenCalledWith(
      USER_ID,
      1100,
      expect.objectContaining({
        idempotencyKey: `subscription:${SUBSCRIPTION_ID}:monthly:${CREATED_AT}`,
      }),
    );
    expect(billingService.renewSubscriptionCredits).not.toHaveBeenCalled();
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: { status: 'ACTIVE' },
    });
  });

  it('grants a recovered plan change once when its payment succeeded before', async () => {
    const { prisma, billingService, deliver } = setup();
    onPremium(prisma);
    const granted = keepLedger(billingService);

    await deliver(planChange());
    await deliver(planChange(undefined, 'subscription_payment_recovered'));

    expect(granted.size).toBe(1);
  });

  it('takes back exactly the credits the invoice granted when it is refunded', async () => {
    const { prisma, billingService, deliver } = setup();
    onPremium(prisma);
    const granted = keepLedger(billingService);
    // The row a refund looks up by type, subscription and key
    prisma.transaction.findFirst.mockImplementation(
      ({
        where,
      }: {
        where: {
          type: string;
          subscription_id: string;
          idempotency_key: string;
        };
      }) => {
        const cents = granted.get(where.idempotency_key);
        return Promise.resolve(
          where.type === 'SUBSCRIPTION_CREDIT' &&
            where.subscription_id === SUBSCRIPTION_ID &&
            cents !== undefined
            ? { amount_cents: new Decimal(cents) }
            : null,
        );
      },
    );

    await deliver(planChange());
    await deliver(
      invoiceRefundEvent(1000, '2026-11-13T12:00:00.000Z', {
        billing_reason: 'updated',
        created_at: CREATED_AT,
        total: 1000,
      }),
    );

    const refund = billingService.refundBalance.mock.calls[0][1];
    expect(refund.targetCents.toString()).toBe('1100');
  });
});

describe('LemonSqueezyWebhookController refunds', () => {
  it('takes back the share of the purchased credits that was refunded, then the rest', async () => {
    const { billingService, deliver } = setup();

    await deliver(
      orderEvent('order_refunded', '2026-11-02T00:00:00.000Z', 250),
    );
    await deliver(
      orderEvent('order_refunded', '2026-11-03T00:00:00.000Z', 500),
    );

    const calls = billingService.refundBalance.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][0]).toBe(USER_ID);
    // The target is the cumulative share; refundBalance subtracts what earlier
    // refunds settled, under the row lock
    expect(calls[0][1].keyPrefix).toBe('order:order-1:refund:');
    expect(calls[0][1].targetCents.toString()).toBe('250');
    expect(calls[0][2]).toEqual({
      description: 'Refund for order order-1',
      idempotencyKey: 'order:order-1:refund:250',
    });
    expect(calls[1][1].targetCents.toString()).toBe('500');
    expect(calls[1][2].idempotencyKey).toBe('order:order-1:refund:500');
    const taken = await Promise.all(
      billingService.refundBalance.mock.results.map((r) => r.value),
    );
    expect(taken.map((t) => t.refundedCents.toString())).toEqual([
      '250',
      '250',
    ]);
  });

  it('takes back what the purchase granted, not the variant amount of today', async () => {
    const { prisma, billingService, deliver } = setup();
    prisma.transaction.findFirst.mockResolvedValue({
      amount_cents: new Decimal(300),
    });

    await deliver(
      orderEvent('order_refunded', '2026-11-02T00:00:00.000Z', 250),
    );

    expect(prisma.transaction.findFirst).toHaveBeenCalledWith({
      where: { order_id: 'order-1' },
      select: { amount_cents: true },
    });
    // Half of the 300 granted, where the variant's 500 would give 250
    expect(
      billingService.refundBalance.mock.calls[0][1].targetCents.toString(),
    ).toBe('150');
  });

  it('never refunds more than the credits the order granted', async () => {
    const { billingService, deliver } = setup();

    await deliver(
      orderEvent('order_refunded', '2026-11-02T00:00:00.000Z', 900),
    );

    expect(
      billingService.refundBalance.mock.calls[0][1].targetCents.toString(),
    ).toBe('500');
  });

  it('takes back the first payment of a subscription when it is reported as an order refund', async () => {
    const { prisma, billingService, deliver } = setup();
    prisma.transaction.findFirst.mockResolvedValue({
      amount_cents: new Decimal(800),
    });
    const body = orderEvent(
      'order_refunded',
      '2026-11-02T00:00:00.000Z',
      500,
      SUB_VARIANT,
    );
    findsSubscriptionByVariant(prisma);

    await deliver(body);

    const [userId, refund, metadata] =
      billingService.refundBalance.mock.calls[0];
    expect(userId).toBe(USER_ID);
    expect(refund.keyPrefix).toBe(
      `subscription:${SUBSCRIPTION_ID}:initial_payment:refund:`,
    );
    // The whole payment was refunded: the 800 credits the first period granted
    expect(refund.targetCents.toString()).toBe('800');
    expect(metadata.lemonSqueezySubscriptionId).toBe(SUBSCRIPTION_ID);
    expect(prisma.transaction.findFirst).toHaveBeenCalledWith({
      where: {
        type: 'SUBSCRIPTION_CREDIT',
        subscription_id: SUBSCRIPTION_ID,
        idempotency_key: {
          startsWith: `subscription:${SUBSCRIPTION_ID}:initial:`,
        },
      },
      select: { amount_cents: true },
    });
  });

  it('refunds the first order of a subscription whose plan has changed since', async () => {
    const { prisma, billingService, deliver } = setup();
    // plan_id now holds the new plan, so the first order's variant matches
    // nothing and the user's latest subscription is the one
    prisma.subscription.findFirst.mockImplementation(
      ({ where }: { where: Record<string, unknown> }) => {
        if (where.subscription_id !== undefined) {
          return Promise.resolve({
            auth0_user_id: USER_ID,
            plan_id: UPGRADE_VARIANT,
          });
        }
        return Promise.resolve(
          where.plan_id === undefined
            ? { subscription_id: SUBSCRIPTION_ID }
            : null,
        );
      },
    );

    await deliver(
      orderEvent(
        'order_refunded',
        '2026-11-02T00:00:00.000Z',
        500,
        SUB_VARIANT,
      ),
    );

    expect(billingService.refundBalance).toHaveBeenCalledTimes(1);
    expect(
      billingService.refundBalance.mock.calls[0][2].lemonSqueezySubscriptionId,
    ).toBe(SUBSCRIPTION_ID);
  });

  it('finds the subscription of a refunded order by the user and variant', async () => {
    const { prisma, billingService, deliver } = setup();
    findsSubscriptionByVariant(prisma);

    await deliver(
      orderEvent(
        'order_refunded',
        '2026-11-02T00:00:00.000Z',
        500,
        SUB_VARIANT,
      ),
    );

    expect(billingService.refundBalance).toHaveBeenCalledTimes(1);
    // No grant row: the plan's credits
    expect(
      billingService.refundBalance.mock.calls[0][1].targetCents.toString(),
    ).toBe(String(PLAN_CREDITS));
  });

  it.each([
    ['order_refunded first', 0],
    ['subscription_payment_refunded first', 1],
  ])(
    'refunds the first payment once whichever event arrives first (%s)',
    async (_name, first) => {
      const { prisma, billingService, deliver } = setup();
      prisma.transaction.findFirst.mockResolvedValue({
        amount_cents: new Decimal(1000),
      });
      const order = orderEvent(
        'order_refunded',
        '2026-11-02T00:00:00.000Z',
        500,
        SUB_VARIANT,
      );
      findsSubscriptionByVariant(prisma);
      const invoice = invoiceRefundEvent(500, '2026-11-02T00:00:01.000Z', {
        billing_reason: 'initial',
        total: 500,
        created_at: '2026-11-01T00:00:00.000Z',
      });

      for (const event of first === 0 ? [order, invoice] : [invoice, order]) {
        await deliver(event);
      }

      const calls = billingService.refundBalance.mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[0][2].idempotencyKey).toBe(calls[1][2].idempotencyKey);
      const results = await Promise.all(
        billingService.refundBalance.mock.results.map((r) => r.value),
      );
      expect(results.map((r) => r.created)).toEqual([true, false]);
      expect(results[0].refundedCents.toString()).toBe('1000');
    },
  );

  it('fails the refund of an unknown variant so it is redelivered', async () => {
    const { billingService, deliver } = setup();

    await expect(
      deliver(
        orderEvent('order_refunded', '2026-11-02T00:00:00.000Z', 500, '999'),
      ),
    ).rejects.toThrow(InternalServerErrorException);
    expect(billingService.refundBalance).not.toHaveBeenCalled();
  });

  it('takes the refunded share of the plan credits from the subscription bucket', async () => {
    const { billingService, deliver } = setup();

    await deliver(invoiceRefundEvent(500, '2026-11-02T00:00:00.000Z'));

    const [userId, refund, metadata] =
      billingService.refundBalance.mock.calls[0];
    expect(userId).toBe(USER_ID);
    // A quarter of the 2000 cents paid is a quarter of the 1000 plan credits
    expect(refund.targetCents.toString()).toBe('250');
    expect(refund.keyPrefix).toBe('subscription_payment:invoice-1:refund:');
    expect(metadata).toEqual({
      description: 'Subscription payment refund - invoice invoice-1',
      lemonSqueezySubscriptionId: SUBSCRIPTION_ID,
      idempotencyKey: 'subscription_payment:invoice-1:refund:500',
    });
  });

  it('takes only the remainder when a subscription payment is refunded in parts', async () => {
    const { billingService, deliver } = setup();

    await deliver(invoiceRefundEvent(500, '2026-11-02T00:00:00.000Z'));
    await deliver(invoiceRefundEvent(2000, '2026-11-03T00:00:00.000Z'));

    const calls = billingService.refundBalance.mock.calls;
    expect(calls[1][1].targetCents.toString()).toBe('1000');
    const taken = await billingService.refundBalance.mock.results[1].value;
    expect(taken.refundedCents.toString()).toBe('750');
  });

  it('takes back what a renewal granted, found by the key of its invoice', async () => {
    const { prisma, billingService, deliver } = setup();
    prisma.transaction.findFirst.mockResolvedValue({
      amount_cents: new Decimal(600),
    });

    await deliver(
      invoiceRefundEvent(500, '2026-12-02T00:00:00.000Z', {
        billing_reason: 'renewal',
        created_at: '2026-12-01T00:00:00.000Z',
      }),
    );

    expect(prisma.transaction.findFirst).toHaveBeenCalledWith({
      where: {
        type: 'SUBSCRIPTION_CREDIT',
        subscription_id: SUBSCRIPTION_ID,
        idempotency_key: `subscription:${SUBSCRIPTION_ID}:monthly:2026-12-01T00:00:00.000Z`,
      },
      select: { amount_cents: true },
    });
    // A quarter of the 600 that period granted, not of today's 1000
    expect(
      billingService.refundBalance.mock.calls[0][1].targetCents.toString(),
    ).toBe('150');
  });
});

describe('LemonSqueezyWebhookController a full refund ends the plan', () => {
  const FIRST_PERIOD = '2026-11-01T00:00:00.000Z';
  const RENEWED = new Date('2026-12-01T00:00:00.000Z');
  const FULL = 2000;

  /** The row as stored, with whatever a test changes about it. */
  const storedRow = (
    prisma: ReturnType<typeof setup>['prisma'],
    row: () => Record<string, unknown> = () => ({}),
  ) =>
    prisma.subscription.findFirst.mockImplementation(
      ({ where }: { where: { subscription_id?: unknown } }) =>
        Promise.resolve(
          where.subscription_id === undefined
            ? { subscription_id: SUBSCRIPTION_ID }
            : {
                auth0_user_id: USER_ID,
                plan_id: SUB_VARIANT,
                current_period_start: PERIOD_START,
                canceled_at: null,
                refunded_at: null,
                ...row(),
              },
        ),
    );

  const firstPayment = (refunded = FULL, reason = 'initial') =>
    invoiceRefundEvent(refunded, '2026-11-02T00:00:00.000Z', {
      billing_reason: reason,
      created_at: FIRST_PERIOD,
    });

  const renewalPayment = (createdAt: string) =>
    invoiceRefundEvent(FULL, '2026-12-02T00:00:00.000Z', {
      billing_reason: 'renewal',
      created_at: createdAt,
    });

  it('cancels in Lemon Squeezy and marks the row when the first payment is refunded in full', async () => {
    const { prisma, lemonSqueezyService, deliver } = setup();

    await deliver(firstPayment());

    expect(lemonSqueezyService.cancelSubscription).toHaveBeenCalledWith(
      SUBSCRIPTION_ID,
    );
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: {
        refunded_at: expect.any(Date),
        cancel_at_period_end: true,
        canceled_at: expect.any(Date),
      },
    });
  });

  it('marks the row without cancelling again when Lemon Squeezy has it cancelled already', async () => {
    const { prisma, lemonSqueezyService, deliver } = setup();
    const canceledAt = new Date('2026-11-05T00:00:00.000Z');
    storedRow(prisma, () => ({ canceled_at: canceledAt }));
    lemonSqueezyService.getSubscription.mockResolvedValue({
      attributes: {
        variant_id: Number(SUB_VARIANT),
        created_at: FIRST_PERIOD,
        cancelled: true,
      },
    });

    await deliver(firstPayment());

    expect(lemonSqueezyService.cancelSubscription).not.toHaveBeenCalled();
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: {
        refunded_at: expect.any(Date),
        cancel_at_period_end: true,
        canceled_at: canceledAt,
      },
    });
  });

  it('ends the plan once when the first-payment refund arrives as both events', async () => {
    const { prisma, lemonSqueezyService, deliver } = setup();
    let refundedAt: Date | null = null;
    storedRow(prisma, () => ({ refunded_at: refundedAt }));
    prisma.subscription.updateMany.mockImplementation(
      ({ data }: { data: { refunded_at: Date } }) => {
        refundedAt = data.refunded_at;
        return Promise.resolve({ count: 1 });
      },
    );

    await deliver(
      orderEvent(
        'order_refunded',
        '2026-11-02T00:00:00.000Z',
        500,
        SUB_VARIANT,
      ),
    );
    await deliver(firstPayment());

    expect(lemonSqueezyService.cancelSubscription).toHaveBeenCalledTimes(1);
    expect(prisma.subscription.updateMany).toHaveBeenCalledTimes(1);
  });

  it('ends nothing for a partial refund', async () => {
    const { prisma, lemonSqueezyService, deliver } = setup();

    await deliver(firstPayment(500));

    expect(lemonSqueezyService.cancelSubscription).not.toHaveBeenCalled();
    expect(prisma.subscription.updateMany).not.toHaveBeenCalled();
  });

  it('ends nothing when a plan change invoice is refunded in full while an earlier payment stays paid', async () => {
    const { prisma, lemonSqueezyService, deliver } = setup();

    await deliver(firstPayment(FULL, 'updated'));

    expect(lemonSqueezyService.cancelSubscription).not.toHaveBeenCalled();
    expect(prisma.subscription.updateMany).not.toHaveBeenCalled();
  });

  it('ends the plan when a refund leaves no payment of the subscription paid', async () => {
    // A plan change across intervals opened the current period, so no first
    // payment or renewal did; every payment is now refunded
    const { prisma, lemonSqueezyService, deliver } = setup();
    lemonSqueezyService.listSubscriptionInvoices.mockResolvedValue([
      {
        id: 'invoice-1',
        attributes: { status: 'refunded', total: 2000, refunded_amount: 2000 },
      },
      {
        id: 'invoice-0',
        attributes: { status: 'refunded', total: 1000, refunded_amount: 1000 },
      },
    ]);

    await deliver(firstPayment(FULL, 'updated'));

    expect(lemonSqueezyService.cancelSubscription).toHaveBeenCalledWith(
      SUBSCRIPTION_ID,
    );
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: expect.objectContaining({ refunded_at: expect.any(Date) }),
    });
  });

  it('counts the invoice being refunded as refunded while Lemon Squeezy still lists it as paid', async () => {
    const { prisma, deliver, lemonSqueezyService } = setup();
    lemonSqueezyService.listSubscriptionInvoices.mockResolvedValue([
      {
        id: 'invoice-1',
        attributes: { status: 'paid', total: 2000, refunded_amount: 0 },
      },
    ]);

    await deliver(firstPayment(FULL, 'updated'));

    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: expect.objectContaining({ refunded_at: expect.any(Date) }),
    });
  });

  it('ends the plan when the current renewal is refunded in full', async () => {
    const { prisma, lemonSqueezyService, deliver } = setup();
    storedRow(prisma, () => ({ current_period_start: RENEWED }));

    await deliver(renewalPayment('2026-12-01T00:00:00.000Z'));

    expect(lemonSqueezyService.cancelSubscription).toHaveBeenCalledWith(
      SUBSCRIPTION_ID,
    );
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: expect.objectContaining({
        refunded_at: expect.any(Date),
        cancel_at_period_end: true,
      }),
    });
  });

  it('ends nothing when an older renewal is refunded in full', async () => {
    const { prisma, lemonSqueezyService, deliver } = setup();
    storedRow(prisma, () => ({ current_period_start: RENEWED }));

    await deliver(renewalPayment('2026-11-15T00:00:00.000Z'));

    expect(lemonSqueezyService.cancelSubscription).not.toHaveBeenCalled();
    expect(prisma.subscription.updateMany).not.toHaveBeenCalled();
  });

  it('ends nothing when the first payment is refunded after the period moved', async () => {
    const { prisma, lemonSqueezyService, deliver } = setup();
    storedRow(prisma, () => ({ current_period_start: RENEWED }));

    await deliver(firstPayment());

    expect(lemonSqueezyService.cancelSubscription).not.toHaveBeenCalled();
    expect(prisma.subscription.updateMany).not.toHaveBeenCalled();
  });
});

describe('LemonSqueezyWebhookController subscription_created retry', () => {
  it('starts the period at the time Lemon Squeezy created the subscription', async () => {
    const { prisma, deliver } = setup();

    await deliver(
      subscriptionEvent('subscription_created', {
        created_at: '2026-10-01T08:30:00.000Z',
      }),
    );

    expect(prisma.subscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          current_period_start: new Date('2026-10-01T08:30:00.000Z'),
        }),
      }),
    );
  });

  it('does not fail when the subscription row already exists', async () => {
    const { prisma, billingService, deliver } = setup();
    const body = subscriptionEvent('subscription_created');

    await deliver(body);
    await deliver({
      ...body,
      data: {
        ...body.data,
        attributes: {
          ...body.data.attributes,
          updated_at: '2026-11-01T01:00:00.000Z',
        },
      },
    });

    expect(prisma.subscription.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.subscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { subscription_id: SUBSCRIPTION_ID },
        update: {},
      }),
    );
    // Both runs go on to the credit grant, which is idempotent by key
    expect(billingService.addBalance).toHaveBeenCalledTimes(2);
  });
});
