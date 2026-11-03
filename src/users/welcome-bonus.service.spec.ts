import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { WaitlistStatus } from '@prisma/client';
import { WelcomeBonusService } from './welcome-bonus.service';
import { PrismaService } from '../database/prisma.service';
import { BillingService } from '../billing/billing.service';
import { LoggerService } from '../logger/logger.service';

const AUTH0_ID = 'auth0|welcome-user';

const mockPrismaService = {
  appUser: {
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  waitlistEntry: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  $transaction: jest.fn(),
};

const mockBillingService = {
  addBalance: jest.fn(),
};

const mockLoggerService = {
  log: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
  debug: jest.fn(),
};

describe('WelcomeBonusService', () => {
  let service: WelcomeBonusService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WelcomeBonusService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: BillingService, useValue: mockBillingService },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((_key: string, fallback: string) => fallback),
          },
        },
        { provide: LoggerService, useValue: mockLoggerService },
      ],
    }).compile();

    service = module.get(WelcomeBonusService);

    mockPrismaService.appUser.findUnique.mockResolvedValue({
      welcome_bonus_granted: false,
    });
    mockPrismaService.waitlistEntry.findUnique.mockResolvedValue(null);
    mockPrismaService.appUser.updateMany.mockResolvedValue({ count: 1 });
    mockPrismaService.$transaction.mockResolvedValue([]);
  });

  describe('first login bonus', () => {
    it('credits with the shared idempotency key and returns true', async () => {
      mockBillingService.addBalance.mockResolvedValue({ created: true });

      await expect(service.grantWelcomeBonusIfEligible(AUTH0_ID)).resolves.toBe(
        true,
      );

      expect(mockBillingService.addBalance).toHaveBeenCalledWith(
        AUTH0_ID,
        500,
        expect.objectContaining({
          isPromotional: true,
          idempotencyKey: `welcome-bonus:${AUTH0_ID}`,
        }),
      );
    });

    it('returns false and logs no grant when addBalance reports created false', async () => {
      mockBillingService.addBalance.mockResolvedValue({ created: false });

      await expect(service.grantWelcomeBonusIfEligible(AUTH0_ID)).resolves.toBe(
        false,
      );

      expect(mockPrismaService.appUser.updateMany).toHaveBeenCalledWith({
        where: { auth0_user_id: AUTH0_ID, welcome_bonus_granted: false },
        data: { welcome_bonus_granted: true },
      });
      expect(mockLoggerService.log).not.toHaveBeenCalledWith(
        expect.stringContaining('Successfully granted'),
      );
    });
  });

  describe('waitlist bonus', () => {
    const waitlistEntry = {
      id: 'entry-1',
      email: 'a@example.com',
      status: WaitlistStatus.SIGNED_UP,
      promotional_credit_cents: 700,
      promotional_credit_granted: false,
    };

    beforeEach(() => {
      mockPrismaService.waitlistEntry.findUnique.mockResolvedValue(
        waitlistEntry,
      );
    });

    it('credits with the shared idempotency key and returns true', async () => {
      mockBillingService.addBalance.mockResolvedValue({ created: true });

      await expect(service.grantWelcomeBonusIfEligible(AUTH0_ID)).resolves.toBe(
        true,
      );

      expect(mockBillingService.addBalance).toHaveBeenCalledWith(
        AUTH0_ID,
        700,
        expect.objectContaining({
          idempotencyKey: `welcome-bonus:${AUTH0_ID}`,
        }),
      );
    });

    it('sets the flags and stops before first login when the credit exists already', async () => {
      mockBillingService.addBalance.mockResolvedValue({ created: false });

      await expect(service.grantWelcomeBonusIfEligible(AUTH0_ID)).resolves.toBe(
        false,
      );

      expect(mockPrismaService.$transaction).toHaveBeenCalledTimes(1);
      expect(mockBillingService.addBalance).toHaveBeenCalledTimes(1);
      expect(mockLoggerService.log).not.toHaveBeenCalledWith(
        expect.stringContaining('Successfully granted'),
      );
    });

    it('grants no first-login bonus when the waitlist credit was granted on activation', async () => {
      mockPrismaService.waitlistEntry.findUnique.mockResolvedValue({
        ...waitlistEntry,
        promotional_credit_granted: true,
      });

      await expect(service.grantWelcomeBonusIfEligible(AUTH0_ID)).resolves.toBe(
        false,
      );

      expect(mockPrismaService.appUser.update).toHaveBeenCalledWith({
        where: { auth0_user_id: AUTH0_ID },
        data: { welcome_bonus_granted: true },
      });
      expect(mockBillingService.addBalance).not.toHaveBeenCalled();
    });
  });
});
