import { ConflictException } from '@nestjs/common';
import { SubscriptionController } from './subscription.controller';
import { SubscriptionService } from './subscription.service';
import type { LemonSqueezyService } from '../lemon-squeezy-integration/lemon-squeezy.service';
import type { BillingService } from '../billing/billing.service';
import type { PrismaService } from '../database/prisma.service';
import type { ConfigService } from '@nestjs/config';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';

const USER_ID = 'auth0|user-1';
const SUBSCRIPTION_ID = '1';
const BASIC_VARIANT = '100';
const STANDARD_VARIANT = '101';
const STANDARD_CREDITS = 3000;
const PERIOD_START = new Date('2026-11-01T00:00:00.000Z');

const lemonSqueezyConfig = {
  subscriptionVariants: [
    {
      variantId: BASIC_VARIANT,
      tier: 'BASIC',
      creditsCents: 1000,
      price: 10,
      billingIntervalMonths: 1,
    },
    {
      variantId: STANDARD_VARIANT,
      tier: 'STANDARD',
      creditsCents: STANDARD_CREDITS,
      price: 30,
      billingIntervalMonths: 1,
    },
  ],
};

function setup() {
  const row = {
    subscription_id: SUBSCRIPTION_ID,
    auth0_user_id: USER_ID,
    tier: 'BASIC',
    plan_id: BASIC_VARIANT,
    current_period_start: PERIOD_START,
  };
  const prisma = {
    subscription: {
      findFirst: jest.fn().mockResolvedValue(row),
      update: jest.fn().mockResolvedValue(row),
    },
  };
  const billingService = {
    addBalance: jest.fn().mockResolvedValue({ created: true }),
  };
  const configService = { get: jest.fn().mockReturnValue(lemonSqueezyConfig) };
  const lemonSqueezyService = {
    updateSubscriptionPlan: jest.fn().mockResolvedValue(undefined),
    createSubscriptionCheckout: jest
      .fn()
      .mockResolvedValue({ checkoutId: 'c1', checkoutUrl: 'https://pay' }),
  };
  const subscriptionService = new SubscriptionService(
    prisma as unknown as PrismaService,
    configService as unknown as ConfigService,
    billingService as unknown as BillingService,
  );
  const controller = new SubscriptionController(
    subscriptionService,
    lemonSqueezyService as unknown as LemonSqueezyService,
  );
  const updatePlan = (newVariantId: string) =>
    controller.updateSubscriptionPlan(
      { user: { auth0_user_id: USER_ID } } as AuthenticatedRequest,
      { newVariantId },
    );
  const checkout = (variantId: string) =>
    controller.createSubscriptionCheckout(
      {
        user: { auth0_user_id: USER_ID, email: 'a@example.com' },
      } as AuthenticatedRequest,
      { variantId },
    );
  return { prisma, billingService, lemonSqueezyService, updatePlan, checkout };
}

describe('SubscriptionController update-plan', () => {
  it('grants the new tier credits once, then writes the tier and plan', async () => {
    const { prisma, billingService, lemonSqueezyService, updatePlan } = setup();
    const order: string[] = [];
    lemonSqueezyService.updateSubscriptionPlan.mockImplementation(() => {
      order.push('lemon');
      return Promise.resolve();
    });
    billingService.addBalance.mockImplementation(() => {
      order.push('grant');
      return Promise.resolve({ created: true });
    });
    prisma.subscription.update.mockImplementation(() => {
      order.push('tier');
      return Promise.resolve({});
    });

    const result = await updatePlan(STANDARD_VARIANT);

    expect(order).toEqual(['lemon', 'grant', 'tier']);
    expect(billingService.addBalance).toHaveBeenCalledTimes(1);
    expect(billingService.addBalance).toHaveBeenCalledWith(
      USER_ID,
      STANDARD_CREDITS,
      expect.objectContaining({
        idempotencyKey: `subscription:${SUBSCRIPTION_ID}:tier_change:BASIC:STANDARD:${PERIOD_START.toISOString()}`,
        lemonSqueezySubscriptionId: SUBSCRIPTION_ID,
      }),
    );
    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: { tier: 'STANDARD', plan_id: STANDARD_VARIANT },
    });
    expect(result).toEqual({
      message: 'Subscription plan has been updated',
      newTier: 'STANDARD',
    });
  });

  it('leaves the stored tier unchanged when the grant fails', async () => {
    const { prisma, billingService, updatePlan } = setup();
    billingService.addBalance.mockRejectedValueOnce(new Error('db down'));

    const result = await updatePlan(STANDARD_VARIANT);

    expect(prisma.subscription.update).not.toHaveBeenCalled();
    expect(result).toEqual(
      expect.objectContaining({
        newTier: 'STANDARD',
        warning: expect.any(String),
      }),
    );
  });

  it('grants nothing for a downgrade', async () => {
    const { prisma, billingService, updatePlan } = setup();
    prisma.subscription.findFirst.mockResolvedValue({
      subscription_id: SUBSCRIPTION_ID,
      auth0_user_id: USER_ID,
      tier: 'STANDARD',
      plan_id: STANDARD_VARIANT,
    });

    await updatePlan(BASIC_VARIANT);

    expect(billingService.addBalance).not.toHaveBeenCalled();
    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: { tier: 'BASIC', plan_id: BASIC_VARIANT },
    });
  });
});

describe('SubscriptionController checkout', () => {
  it('answers 409 and creates no checkout for a user who already subscribes', async () => {
    const { lemonSqueezyService, checkout } = setup();

    await expect(checkout(STANDARD_VARIANT)).rejects.toThrow(ConflictException);
    expect(
      lemonSqueezyService.createSubscriptionCheckout,
    ).not.toHaveBeenCalled();
  });

  it('creates the checkout for a user with no active subscription', async () => {
    const { prisma, lemonSqueezyService, checkout } = setup();
    prisma.subscription.findFirst.mockResolvedValue(null);

    const result = await checkout(STANDARD_VARIANT);

    expect(result).toEqual({ checkoutId: 'c1', checkoutUrl: 'https://pay' });
    expect(lemonSqueezyService.createSubscriptionCheckout).toHaveBeenCalledWith(
      USER_ID,
      'a@example.com',
      STANDARD_VARIANT,
    );
  });
});
