import { LemonSqueezyWebhookController } from './lemon-squeezy.webhook.controller';
import type { LemonSqueezyService } from './lemon-squeezy.service';
import type { BillingService } from '../billing/billing.service';
import type { SubscriptionService } from '../subscription/subscription.service';
import type { PrismaService } from '../database/prisma.service';
import type { ConfigService } from '@nestjs/config';
import type { LemonSqueezyWebhookEvent } from './types/webhook-events';

const SUBSCRIPTION_ID = 'sub-1';
const USER_ID = 'auth0|user-1';
const ENDS_AT = '2026-11-28T00:00:00.000Z';

function setup() {
  const prisma = {
    subscription: {
      findFirst: jest.fn().mockResolvedValue({ auth0_user_id: USER_ID }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const billingService = {
    clearSubscriptionCredits: jest.fn().mockResolvedValue(0),
  };
  const controller = new LemonSqueezyWebhookController(
    {} as LemonSqueezyService,
    billingService as unknown as BillingService,
    {} as SubscriptionService,
    prisma as unknown as PrismaService,
    {} as ConfigService,
  );
  // The handlers are private; the routing in handleWebhook only dispatches to them.
  const handlers = controller as unknown as {
    handleSubscriptionCancelled(event: LemonSqueezyWebhookEvent): Promise<void>;
    handleSubscriptionExpired(event: LemonSqueezyWebhookEvent): Promise<void>;
  };
  return { prisma, billingService, handlers };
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

describe('LemonSqueezyWebhookController subscription credits', () => {
  it('keeps the credits when the user cancels, until the paid period ends', async () => {
    const { prisma, billingService, handlers } = setup();

    await handlers.handleSubscriptionCancelled(event('subscription_cancelled'));

    expect(billingService.clearSubscriptionCredits).not.toHaveBeenCalled();
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: expect.objectContaining({
        status: 'CANCELED',
        cancel_at_period_end: true,
        current_period_end: new Date(ENDS_AT),
      }),
    });
  });

  it('removes the subscription credits when the period ends without a renewal', async () => {
    const { billingService, handlers } = setup();

    await handlers.handleSubscriptionExpired(event('subscription_expired'));

    expect(billingService.clearSubscriptionCredits).toHaveBeenCalledWith(
      USER_ID,
      SUBSCRIPTION_ID,
    );
  });
});
