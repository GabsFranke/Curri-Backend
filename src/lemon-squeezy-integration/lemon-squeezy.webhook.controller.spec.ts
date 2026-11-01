import { LemonSqueezyWebhookController } from './lemon-squeezy.webhook.controller';
import type { LemonSqueezyService } from './lemon-squeezy.service';
import type { BillingService } from '../billing/billing.service';
import type { SubscriptionService } from '../subscription/subscription.service';
import type { PrismaService } from '../database/prisma.service';
import type { ConfigService } from '@nestjs/config';
import type { LemonSqueezyWebhookEvent } from './types/webhook-events';
import { InternalServerErrorException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/library';

const SUBSCRIPTION_ID = '1';
const USER_ID = 'auth0|user-1';
const ENDS_AT = '2026-11-28T00:00:00.000Z';
const SUB_VARIANT = '100';
const ONE_TIME_VARIANT = '200';
const PLAN_CREDITS = 1000;

const lemonSqueezyConfig = {
  subscriptionVariants: [
    { variantId: SUB_VARIANT, tier: 'BASIC', creditsCents: PLAN_CREDITS },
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
      findUnique: jest.fn().mockResolvedValue({ status: 'COMPLETED' }),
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
      findMany: jest.fn(
        ({ where }: { where: { idempotency_key: { startsWith: string } } }) =>
          Promise.resolve(
            refundTransactions.filter((t) =>
              t.idempotency_key.startsWith(where.idempotency_key.startsWith),
            ),
          ),
      ),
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
              ? { auth0_user_id: USER_ID, plan_id: SUB_VARIANT, tier: 'BASIC' }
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
    // Records what a refund took, like the REFUND transaction the real one writes
    refundBalance: jest.fn(
      (
        _userId: string,
        credits: Decimal | number,
        metadata: { idempotencyKey: string },
      ) => {
        const refundedCents = new Decimal(credits);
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
  };
  const configService = { get: jest.fn().mockReturnValue(lemonSqueezyConfig) };
  const controller = new LemonSqueezyWebhookController(
    lemonSqueezyService as unknown as LemonSqueezyService,
    billingService as unknown as BillingService,
    {} as SubscriptionService,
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
  return { prisma, billingService, handlers, deliver, processedEvents };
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

const invoiceRefundEvent = (refundedAmount: number, updatedAt: string) => ({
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
    },
  },
});

const invoiceEvent = (billingReason: string, createdAt: string) => ({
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
    },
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

  it('skips a redelivery while the first run is still PENDING', async () => {
    const { billingService, deliver, processedEvents } = setup();
    const body = orderEvent('order_created', '2026-11-01T00:00:00.000Z');
    await deliver(body);
    const row = [...processedEvents.values()][0];
    row.status = 'PENDING';

    await deliver(body);

    expect(billingService.addBalance).toHaveBeenCalledTimes(1);
  });

  it('retries a PENDING event whose run crashed more than 5 minutes ago', async () => {
    const { billingService, deliver, processedEvents } = setup();
    const body = orderEvent('order_created', '2026-11-01T00:00:00.000Z');
    await deliver(body);
    const row = [...processedEvents.values()][0];
    row.status = 'PENDING';
    row.received_at = new Date(Date.now() - 6 * 60 * 1000);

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
      subscriptionEvent(
        'subscription_resumed',
      ) as unknown as LemonSqueezyWebhookEvent,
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
    expect(calls[0][1].toString()).toBe('250');
    expect(calls[0][2]).toEqual({
      description: 'Refund for order order-1',
      idempotencyKey: 'order:order-1:refund:250',
    });
    expect(calls[1][1].toString()).toBe('250');
    expect(calls[1][2].idempotencyKey).toBe('order:order-1:refund:500');
  });

  it('never refunds more than the credits the order granted', async () => {
    const { billingService, deliver } = setup();

    await deliver(
      orderEvent('order_refunded', '2026-11-02T00:00:00.000Z', 900),
    );

    expect(billingService.refundBalance.mock.calls[0][1].toString()).toBe(
      '500',
    );
  });

  it('does nothing for the refund of a subscription-variant order', async () => {
    const { billingService, deliver } = setup();

    await deliver(
      orderEvent(
        'order_refunded',
        '2026-11-02T00:00:00.000Z',
        500,
        SUB_VARIANT,
      ),
    );

    expect(billingService.refundBalance).not.toHaveBeenCalled();
  });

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

    const [userId, credits, metadata] =
      billingService.refundBalance.mock.calls[0];
    expect(userId).toBe(USER_ID);
    // A quarter of the 2000 cents paid is a quarter of the 1000 plan credits
    expect(credits.toString()).toBe('250');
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
    expect(calls[1][1].toString()).toBe('750');
  });
});

describe('LemonSqueezyWebhookController subscription_created retry', () => {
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
