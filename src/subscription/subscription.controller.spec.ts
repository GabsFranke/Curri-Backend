import { BadRequestException, ConflictException } from '@nestjs/common';
import { SubscriptionController } from './subscription.controller';
import { SubscriptionService } from './subscription.service';
import type { LemonSqueezyService } from '../lemon-squeezy-integration/lemon-squeezy.service';
import type { PrismaService } from '../database/prisma.service';
import type { ConfigService } from '@nestjs/config';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';

const USER_ID = 'auth0|user-1';
const SUBSCRIPTION_ID = '1';
const BASIC_VARIANT = '100';
const STANDARD_VARIANT = '101';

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
      creditsCents: 3000,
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
  };
  const prisma = {
    subscription: {
      findFirst: jest.fn().mockResolvedValue(row),
      update: jest.fn().mockResolvedValue(row),
    },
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
  return { prisma, lemonSqueezyService, updatePlan, checkout };
}

describe('SubscriptionController update-plan', () => {
  it('charges the prorated difference now on an upgrade and writes the tier and plan', async () => {
    const { prisma, lemonSqueezyService, updatePlan } = setup();

    const result = await updatePlan(STANDARD_VARIANT);

    expect(lemonSqueezyService.updateSubscriptionPlan).toHaveBeenCalledWith(
      SUBSCRIPTION_ID,
      STANDARD_VARIANT,
      true,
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

  it('schedules a downgrade: nothing charged now, plan_id written, tier kept', async () => {
    const { prisma, lemonSqueezyService, updatePlan } = setup();
    prisma.subscription.findFirst.mockResolvedValue({
      subscription_id: SUBSCRIPTION_ID,
      auth0_user_id: USER_ID,
      tier: 'STANDARD',
      plan_id: STANDARD_VARIANT,
    });

    const result = await updatePlan(BASIC_VARIANT);

    expect(lemonSqueezyService.updateSubscriptionPlan).toHaveBeenCalledWith(
      SUBSCRIPTION_ID,
      BASIC_VARIANT,
      false,
    );
    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: { plan_id: BASIC_VARIANT },
    });
    expect(result).toEqual(expect.objectContaining({ newTier: 'BASIC' }));
  });

  it('cancels a pending downgrade when the paid plan is chosen again, without a charge', async () => {
    const { prisma, lemonSqueezyService, updatePlan } = setup();
    prisma.subscription.findFirst.mockResolvedValue({
      subscription_id: SUBSCRIPTION_ID,
      auth0_user_id: USER_ID,
      tier: 'STANDARD',
      plan_id: BASIC_VARIANT,
    });

    await updatePlan(STANDARD_VARIANT);

    expect(lemonSqueezyService.updateSubscriptionPlan).toHaveBeenCalledWith(
      SUBSCRIPTION_ID,
      STANDARD_VARIANT,
      false,
    );
    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { subscription_id: SUBSCRIPTION_ID },
      data: { plan_id: STANDARD_VARIANT },
    });
  });

  it('answers 400 and calls nothing when the plan is the current one and nothing is pending', async () => {
    const { prisma, lemonSqueezyService, updatePlan } = setup();

    await expect(updatePlan(BASIC_VARIANT)).rejects.toThrow(
      BadRequestException,
    );
    expect(lemonSqueezyService.updateSubscriptionPlan).not.toHaveBeenCalled();
    expect(prisma.subscription.update).not.toHaveBeenCalled();
  });

  it('answers with a warning when only the local write fails', async () => {
    const { prisma, updatePlan } = setup();
    prisma.subscription.update.mockRejectedValueOnce(new Error('db down'));

    const result = await updatePlan(STANDARD_VARIANT);

    expect(result).toEqual(
      expect.objectContaining({
        newTier: 'STANDARD',
        warning: expect.any(String),
      }),
    );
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
