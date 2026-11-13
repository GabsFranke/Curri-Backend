import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { SubscriptionService } from './subscription.service';
import { PrismaService } from '../database/prisma.service';
import { BillingService } from '../billing/billing.service';
import { SubscriptionTier } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/client';

describe('SubscriptionService', () => {
  let service: SubscriptionService;
  let prismaService: PrismaService;
  let configService: ConfigService;

  const mockSubscriptionConfig = {
    tiers: [
      {
        tier: 'FREE',
        monthlyCreditsCents: 0,
        pricePerMonth: 0,
        description:
          'Buy credits when you need them, or subscribe for bonus credits',
      },
      {
        tier: 'BASIC',
        monthlyCreditsCents: 300,
        pricePerMonth: 3,
        description: '$3/month - Get $3 in credits monthly',
        priceIdKey: 'basic',
      },
      {
        tier: 'STANDARD',
        monthlyCreditsCents: 600,
        pricePerMonth: 6,
        description: '$6/month - Get $6 in credits monthly',
        priceIdKey: 'standard',
      },
      {
        tier: 'PREMIUM',
        monthlyCreditsCents: 1000,
        pricePerMonth: 10,
        description: '$10/month - Get $10 in credits monthly',
        priceIdKey: 'premium',
      },
      {
        tier: 'PRO',
        monthlyCreditsCents: 2500,
        pricePerMonth: 25,
        description: '$25/month - Get $25 in credits monthly',
        priceIdKey: 'pro',
      },
    ],
  };

  const mockLemonSqueezyConfig = {
    apiKey: 'test_api_key',
    signingSecret: 'test_webhook_secret',
    storeId: 'test_store_id',
    oneTimeVariants: [
      { variantId: 'var_test_3', amountCents: 300, displayOrder: 1 },
      { variantId: 'var_test_6', amountCents: 600, displayOrder: 2 },
      { variantId: 'var_test_10', amountCents: 1000, displayOrder: 3 },
      { variantId: 'var_test_25', amountCents: 2500, displayOrder: 4 },
    ],
    subscriptionVariants: [
      {
        variantId: 'var_sub_basic',
        tier: 'BASIC',
        creditsCents: 300,
        price: 3,
        billingIntervalMonths: 1,
        displayOrder: 1,
      },
      {
        variantId: 'var_sub_standard',
        tier: 'STANDARD',
        creditsCents: 600,
        price: 6,
        billingIntervalMonths: 1,
        displayOrder: 2,
      },
      {
        variantId: 'var_sub_premium',
        tier: 'PREMIUM',
        creditsCents: 1000,
        price: 10,
        billingIntervalMonths: 1,
        displayOrder: 3,
      },
      {
        variantId: 'var_sub_pro',
        tier: 'PRO',
        creditsCents: 2500,
        price: 25,
        billingIntervalMonths: 1,
        displayOrder: 4,
      },
    ],
  };

  const mockPrismaService = {
    subscription: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
  };

  const mockBillingService = {
    addBalance: jest.fn().mockResolvedValue({ created: true }),
  };

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'subscription') {
        return mockSubscriptionConfig;
      }
      if (key === 'lemonSqueezy') {
        return mockLemonSqueezyConfig;
      }
      return null;
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SubscriptionService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        {
          provide: BillingService,
          useValue: mockBillingService,
        },
      ],
    }).compile();

    service = module.get<SubscriptionService>(SubscriptionService);
    prismaService = module.get<PrismaService>(PrismaService);
    configService = module.get<ConfigService>(ConfigService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getSubscriptionTierConfig', () => {
    it('should return config for FREE tier', () => {
      const result = service.getSubscriptionTierConfig('FREE');

      expect(result).toEqual({
        tier: 'FREE',
        monthlyCreditsCents: 0,
        pricePerMonth: 0,
        description:
          'Buy credits when you need them, or subscribe for bonus credits',
      });
    });

    it('should return config for BASIC tier', () => {
      const result = service.getSubscriptionTierConfig('BASIC');

      expect(result).toEqual({
        tier: 'BASIC',
        monthlyCreditsCents: 300,
        pricePerMonth: 3,
        description: '3.00/month - Get 3.00 in credits monthly',
      });
    });

    it('should return config for PREMIUM tier', () => {
      const result = service.getSubscriptionTierConfig('PREMIUM');

      expect(result).toEqual({
        tier: 'PREMIUM',
        monthlyCreditsCents: 1000,
        pricePerMonth: 10,
        description: '10.00/month - Get 10.00 in credits monthly',
      });
    });

    it('should default to FREE tier for unknown tier', () => {
      const result = service.getSubscriptionTierConfig(
        'UNKNOWN' as SubscriptionTier,
      );

      expect(result.tier).toBe('FREE');
    });
  });

  describe('getAllSubscriptionTiers', () => {
    it('should return all paid tiers with variant IDs', () => {
      const result = service.getAllSubscriptionTiers();

      expect(result).toHaveLength(4);
      expect(result[0]).toEqual({
        tier: 'BASIC',
        monthlyCreditsCents: 300,
        pricePerMonth: 3,
        description: '3.00/month - Get 3.00 in credits monthly',
        variantId: 'var_sub_basic',
        totalCreditsCents: 300,
        billingIntervalMonths: 1,
        totalPrice: 3,
      });
    });

    it('should exclude FREE tier', () => {
      const result = service.getAllSubscriptionTiers();

      const freeTier = result.find((t) => t.tier === 'FREE');
      expect(freeTier).toBeUndefined();
    });

    it('should map variant IDs correctly', () => {
      const result = service.getAllSubscriptionTiers();

      expect(result[0].variantId).toBe('var_sub_basic');
      expect(result[1].variantId).toBe('var_sub_standard');
      expect(result[2].variantId).toBe('var_sub_premium');
      expect(result[3].variantId).toBe('var_sub_pro');
    });
  });

  describe('getActiveSubscription', () => {
    it('should return active subscription for user', async () => {
      const mockSubscription = {
        id: 'sub_1',
        auth0_user_id: 'auth0|123456',
        tier: 'PREMIUM',
        status: 'ACTIVE',
        created_at: new Date(),
        updated_at: new Date(),
        subscription_id: 'ls_sub_1',
        plan_id: 'variant_1',
        current_period_start: new Date(),
        current_period_end: new Date(),
        cancel_at_period_end: false,
        canceled_at: null,
        trial_ends_at: null,
        current_period_credits_cents: new Decimal(0),
      };

      mockPrismaService.subscription.findFirst.mockResolvedValue(
        mockSubscription,
      );

      const result = await service.getActiveSubscription('auth0|123456');

      expect(result).toEqual(mockSubscription);
      expect(mockPrismaService.subscription.findFirst).toHaveBeenCalledWith({
        where: {
          auth0_user_id: 'auth0|123456',
          status: {
            in: ['ACTIVE', 'TRIALING', 'PASTDUE'],
          },
        },
        orderBy: {
          created_at: 'desc',
        },
      });
    });

    it('should return null when no active subscription exists', async () => {
      mockPrismaService.subscription.findFirst.mockResolvedValue(null);

      const result = await service.getActiveSubscription('auth0|123456');

      expect(result).toBeNull();
    });
  });

  describe('getUserSubscriptions', () => {
    it('should return all subscriptions for user', async () => {
      const mockSubscriptions = [
        {
          id: 'sub_1',
          auth0_user_id: 'auth0|123456',
          tier: 'PREMIUM',
          status: 'ACTIVE',
          created_at: new Date(),
        },
        {
          id: 'sub_2',
          auth0_user_id: 'auth0|123456',
          tier: 'BASIC',
          status: 'CANCELED',
          created_at: new Date(),
        },
      ];

      mockPrismaService.subscription.findMany.mockResolvedValue(
        mockSubscriptions,
      );

      const result = await service.getUserSubscriptions('auth0|123456');

      expect(result).toEqual(mockSubscriptions);
      expect(mockPrismaService.subscription.findMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: 'auth0|123456',
        },
        orderBy: {
          created_at: 'desc',
        },
      });
    });

    it('should return empty array when user has no subscriptions', async () => {
      mockPrismaService.subscription.findMany.mockResolvedValue([]);

      const result = await service.getUserSubscriptions('auth0|123456');

      expect(result).toEqual([]);
    });
  });

  describe('handleTierChange', () => {
    const periodStart = new Date('2026-11-01T00:00:00.000Z');
    const nextPeriodStart = new Date('2026-12-01T00:00:00.000Z');

    it('grants the new tier credits on an upgrade, keyed by subscription, tiers and period', async () => {
      await service.handleTierChange(
        'auth0|1',
        'sub-1',
        'BASIC',
        'PRO',
        2500,
        periodStart,
      );

      expect(mockBillingService.addBalance).toHaveBeenCalledWith(
        'auth0|1',
        2500,
        expect.objectContaining({
          description:
            'Subscription upgrade to PRO - Prorated credits - 2026-11-01T00:00:00.000Z',
          lemonSqueezySubscriptionId: 'sub-1',
          idempotencyKey:
            'subscription:sub-1:tier_change:BASIC:PRO:2026-11-01T00:00:00.000Z',
        }),
      );
    });

    it('keys an upgrade to the same tier in a later period differently', async () => {
      await service.handleTierChange(
        'auth0|1',
        'sub-1',
        'BASIC',
        'PRO',
        2500,
        periodStart,
      );
      await service.handleTierChange(
        'auth0|1',
        'sub-1',
        'BASIC',
        'PRO',
        2500,
        nextPeriodStart,
      );
      await service.handleTierChange(
        'auth0|1',
        'sub-1',
        'BASIC',
        'PRO',
        2500,
        periodStart,
      );

      const calls = mockBillingService.addBalance.mock.calls as [
        string,
        number,
        { idempotencyKey: string; description: string },
      ][];
      expect(calls[0][2].idempotencyKey).not.toBe(calls[1][2].idempotencyKey);
      expect(calls[0][2].description).not.toBe(calls[1][2].description);
      // The same period gives the same key and description again
      expect(calls[2][2].idempotencyKey).toBe(calls[0][2].idempotencyKey);
      expect(calls[2][2].description).toBe(calls[0][2].description);
    });

    it('grants nothing on a downgrade or an unchanged tier', async () => {
      await service.handleTierChange(
        'auth0|1',
        'sub-1',
        'PRO',
        'BASIC',
        300,
        periodStart,
      );
      await service.handleTierChange(
        'auth0|1',
        'sub-1',
        'BASIC',
        'BASIC',
        300,
        periodStart,
      );

      expect(mockBillingService.addBalance).not.toHaveBeenCalled();
    });
  });
});
