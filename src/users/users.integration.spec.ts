import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { STORAGE_SERVICE } from '../storage/storage.service.interface';
import { UsersController } from './users.controller';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { BillingService } from '../billing/billing.service';
import { WelcomeBonusService } from './welcome-bonus.service';
import { LemonSqueezyService } from '../lemon-squeezy-integration/lemon-squeezy.service';
import { LangGraphCheckpointerService } from '../agent/services/langgraph-checkpointer.service';
import { AppUser, Prisma } from '@prisma/client';
import { UpdatePreferencesDto } from './dto/update-preferences.dto';
import { NotFoundException } from '@nestjs/common';

// Mock PrismaService
const mockPrismaService = {
  appUser: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
};

// Mock BillingService
const mockBillingService = {
  getBalance: jest.fn(),
  getBalanceBreakdown: jest.fn(),
  addBalance: jest.fn(),
  deductBalance: jest.fn(),
  recordTransaction: jest.fn(),
  calculateLlmCost: jest.fn(),
};

// Mock WelcomeBonusService
const mockWelcomeBonusService = {
  grantWelcomeBonusIfEligible: jest.fn().mockResolvedValue(false),
};

// Mock LoggerService
const mockLoggerService = {
  log: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
  debug: jest.fn(),
  verbose: jest.fn(),
  setContext: jest.fn(),
  setPath: jest.fn(),
};

describe('Users Integration Tests', () => {
  let service: UsersService;
  let controller: UsersController;
  let prisma: typeof mockPrismaService;

  const auth0UserId = 'auth0|testuser123';
  const email = 'testuser@example.com';

  const baseUserMock: AppUser = {
    auth0_user_id: auth0UserId,
    email: email,
    balance_usd_cents: new Prisma.Decimal(0),
    purchased_balance_usd_cents: new Prisma.Decimal(0),
    subscription_balance_usd_cents: new Prisma.Decimal(0),
    preferences: {},
    created_at: new Date(),
    updated_at: new Date(),
    terms_accepted_at: null,
    privacy_accepted_at: null,
    welcome_bonus_granted: false,
    photo_storage_key: null,
    photo_focus: null,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        UsersService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: BillingService,
          useValue: mockBillingService,
        },
        {
          provide: LemonSqueezyService,
          useValue: {},
        },
        {
          provide: WelcomeBonusService,
          useValue: mockWelcomeBonusService,
        },
        {
          provide: LangGraphCheckpointerService,
          useValue: {},
        },
        { provide: STORAGE_SERVICE, useValue: {} },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
    controller = module.get<UsersController>(UsersController);
    prisma = module.get(PrismaService);

    // Reset mocks before each test
    jest.clearAllMocks();
  });

  describe('Preferences Persistence', () => {
    it('should update user preferences with tutorial state', async () => {
      const updateDto: UpdatePreferencesDto = {
        tutorial: {
          currentStep: 'needs_credits',
          completedAt: null,
          skippedAt: null,
          profileTourCompleted: false,
          dashboardTourCompleted: false,
        },
      };

      const updatedUser: AppUser = {
        ...baseUserMock,
        preferences: updateDto as Prisma.JsonValue,
        updated_at: new Date(),
      };

      prisma.appUser.findUnique.mockResolvedValue(baseUserMock);
      prisma.appUser.update.mockResolvedValue(updatedUser);

      const result = await service.updatePreferences(auth0UserId, updateDto);

      expect(prisma.appUser.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
      });
      expect(prisma.appUser.update).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
        data: { preferences: updateDto },
      });
      expect(result.preferences).toEqual(updateDto);
    });

    it('should merge tutorial preferences with existing preferences', async () => {
      const existingPreferences = {
        tutorial: {
          currentStep: 'needs_credits',
          completedAt: null,
        },
        otherSetting: 'value',
      };

      const userWithPreferences: AppUser = {
        ...baseUserMock,
        preferences: existingPreferences,
      };

      const updateDto: UpdatePreferencesDto = {
        tutorial: {
          currentStep: 'needs_import',
          profileTourCompleted: true,
        },
      };

      const expectedMergedPreferences = {
        tutorial: {
          currentStep: 'needs_import',
          completedAt: null,
          profileTourCompleted: true,
        },
        otherSetting: 'value',
      };

      const updatedUser: AppUser = {
        ...userWithPreferences,
        preferences: expectedMergedPreferences,
        updated_at: new Date(),
      };

      prisma.appUser.findUnique.mockResolvedValue(userWithPreferences);
      prisma.appUser.update.mockResolvedValue(updatedUser);

      const result = await service.updatePreferences(auth0UserId, updateDto);

      expect(result.preferences).toEqual(expectedMergedPreferences);
    });

    it('keeps the language next to the tutorial state when it is saved', async () => {
      const userWithTutorial: AppUser = {
        ...baseUserMock,
        preferences: { tutorial: { currentStep: 'needs_import' } },
      };
      const merged = {
        tutorial: { currentStep: 'needs_import' },
        language: 'es',
      };
      prisma.appUser.findUnique.mockResolvedValue(userWithTutorial);
      prisma.appUser.update.mockResolvedValue({
        ...userWithTutorial,
        preferences: merged,
      });

      const result = await service.updatePreferences(auth0UserId, {
        language: 'es',
      });

      expect(prisma.appUser.update).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
        data: { preferences: merged },
      });
      expect(result.preferences).toEqual(merged);
    });

    it('replaces a saved language and keeps the other preferences', async () => {
      const saved: AppUser = {
        ...baseUserMock,
        preferences: { language: 'es', otherSetting: 'value' },
      };
      prisma.appUser.findUnique.mockResolvedValue(saved);
      prisma.appUser.update.mockImplementation(
        ({ data }: { data: { preferences: Prisma.JsonValue } }) =>
          Promise.resolve({ ...saved, preferences: data.preferences }),
      );

      const result = await service.updatePreferences(auth0UserId, {
        language: 'de',
      });

      expect(result.preferences).toEqual({
        language: 'de',
        otherSetting: 'value',
      });
    });

    it('returns the saved language from the current user', async () => {
      prisma.appUser.findUnique.mockResolvedValue({
        ...baseUserMock,
        preferences: { language: 'fr' },
      });
      mockBillingService.getBalance.mockResolvedValue(0);

      const result = await service.getCurrentUserWithBalance(auth0UserId);

      expect(result.preferences).toEqual({ language: 'fr' });
    });

    it('should throw NotFoundException if user does not exist', async () => {
      const updateDto: UpdatePreferencesDto = {
        tutorial: {
          currentStep: 'needs_credits',
        },
      };

      prisma.appUser.findUnique.mockResolvedValue(null);

      await expect(
        service.updatePreferences(auth0UserId, updateDto),
      ).rejects.toThrow(NotFoundException);
    });

    it('should handle preferences update through controller', async () => {
      const updateDto: UpdatePreferencesDto = {
        tutorial: {
          currentStep: 'profile_tour',
          profileTourCompleted: true,
        },
      };

      const updatedUser: AppUser = {
        ...baseUserMock,
        preferences: updateDto as Prisma.JsonValue,
        updated_at: new Date(),
      };

      prisma.appUser.findUnique.mockResolvedValue(baseUserMock);
      prisma.appUser.update.mockResolvedValue(updatedUser);

      const mockRequest = {
        user: { auth0_user_id: auth0UserId },
      };

      const result = await controller.updatePreferences(mockRequest, updateDto);

      expect(result.preferences).toEqual(updateDto);
    });
  });

  describe('Consent', () => {
    it('answers accept-consent with a message and no success key', async () => {
      jest.spyOn(service, 'recordConsent').mockResolvedValue(undefined);

      const result = await controller.acceptConsent({
        user: { auth0_user_id: auth0UserId },
      });

      expect(result).toEqual({ message: 'Consent recorded successfully' });
    });
  });

  describe('End-to-End Tutorial Flow', () => {
    it('should handle a complete tutorial flow through preferences', async () => {
      // Step 1: Update preferences to track progress
      const preferencesUpdate1 = {
        tutorial: {
          currentStep: 'needs_credits',
        },
      };

      const userAfterStep1: AppUser = {
        ...baseUserMock,
        preferences: preferencesUpdate1,
      };

      prisma.appUser.findUnique.mockResolvedValueOnce(baseUserMock);
      prisma.appUser.update.mockResolvedValueOnce(userAfterStep1);

      await service.updatePreferences(auth0UserId, preferencesUpdate1);

      // Step 2: Update preferences to next step
      const preferencesUpdate2 = {
        tutorial: {
          currentStep: 'needs_import',
        },
      };

      const userAfterStep2: AppUser = {
        ...baseUserMock,
        preferences: {
          tutorial: {
            currentStep: 'needs_import',
          },
        },
      };

      prisma.appUser.findUnique.mockResolvedValueOnce(userAfterStep1);
      prisma.appUser.update.mockResolvedValueOnce(userAfterStep2);

      const finalUser = await service.updatePreferences(
        auth0UserId,
        preferencesUpdate2,
      );

      // Verify final state
      expect(finalUser.preferences).toHaveProperty('tutorial');
      expect((finalUser.preferences as any).tutorial.currentStep).toBe(
        'needs_import',
      );

      expect(prisma.appUser.update).toHaveBeenCalledTimes(2);
    });
  });
});
