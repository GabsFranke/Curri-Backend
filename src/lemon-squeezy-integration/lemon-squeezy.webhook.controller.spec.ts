import { LemonSqueezyWebhookController } from './lemon-squeezy.webhook.controller';
import type { LemonSqueezyService } from './lemon-squeezy.service';
import type { BillingService } from '../billing/billing.service';
import type { SubscriptionService } from '../subscription/subscription.service';
import type { PrismaService } from '../database/prisma.service';
import type { ConfigService } from '@nestjs/config';
import type { LemonSqueezyWebhookEvent } from './types/webhook-events';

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
  // Mimics the unique event_id column of processedLemonSqueezyEvent
  const processedKeys = new Set<string>();
  const prisma = {
    processedLemonSqueezyEvent: {
      create: jest.fn(({ data }: { data: { event_id: string } }) => {
        if (processedKeys.has(data.event_id)) {
          return Promise.reject(
            Object.assign(new Error('unique'), { code: 'P2002' }),
          );
        }
        processedKeys.add(data.event_id);
        return Promise.resolve({});
      }),
      findUnique: jest.fn().mockResolvedValue({ status: 'COMPLETED' }),
      update: jest.fn().mockResolvedValue({}),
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
      create: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const billingService = {
    clearSubscriptionCredits: jest.fn().mockResolvedValue(0),
    addBalance: jest.fn().mockResolvedValue({ created: true }),
    refundBalance: jest.fn().mockResolvedValue({ created: true }),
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
  return { prisma, billingService, handlers, deliver };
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

const orderEvent = (name: string, updatedAt: string) => ({
  meta: { event_name: name, custom_data: { auth0_user_id: USER_ID } },
  data: {
    id: 'order-1',
    type: 'orders',
    attributes: {
      first_order_item: { variant_id: Number(ONE_TIME_VARIANT) },
      refund_amount: 500,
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
