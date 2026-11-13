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
import {
  CreateTutorialEventDto,
  TutorialEventType,
} from './dto/tutorial-event.dto';
import { NotFoundException } from '@nestjs/common';

// Mock PrismaService
const mockPrismaService = {
  appUser: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  tutorialEvent: {
    create: jest.fn(),
    findMany: jest.fn(),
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
  getConfiguration: jest.fn(),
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

  describe('Tutorial Analytics Tracking', () => {
    it('should create a tutorial event', async () => {
      const eventDto: CreateTutorialEventDto = {
        eventType: TutorialEventType.STEP_STARTED,
        step: 'needs_credits',
        metadata: { source: 'modal' },
      };

      const createdEvent = {
        id: 'event-123',
        auth0_user_id: auth0UserId,
        event_type: TutorialEventType.STEP_STARTED,
        step: 'needs_credits',
        metadata: { source: 'modal' },
        timestamp: new Date(),
      };

      prisma.tutorialEvent.create.mockResolvedValue(createdEvent);

      const result = await service.createTutorialEvent(auth0UserId, eventDto);

      expect(prisma.tutorialEvent.create).toHaveBeenCalledWith({
        data: {
          auth0_user_id: auth0UserId,
          event_type: TutorialEventType.STEP_STARTED,
          step: 'needs_credits',
          metadata: { source: 'modal' },
        },
      });
      expect(result).toEqual(createdEvent);
    });

    it('should track tutorial completion event', async () => {
      const eventDto: CreateTutorialEventDto = {
        eventType: TutorialEventType.TUTORIAL_COMPLETED,
        step: 'dashboard_tour',
        metadata: { duration: 300 },
      };

      const createdEvent = {
        id: 'event-456',
        auth0_user_id: auth0UserId,
        event_type: TutorialEventType.TUTORIAL_COMPLETED,
        step: 'dashboard_tour',
        metadata: { duration: 300 },
        timestamp: new Date(),
      };

      prisma.tutorialEvent.create.mockResolvedValue(createdEvent);

      const result = await service.createTutorialEvent(auth0UserId, eventDto);

      expect(result.event_type).toBe(TutorialEventType.TUTORIAL_COMPLETED);
    });

    it('should track tutorial skip event', async () => {
      const eventDto: CreateTutorialEventDto = {
        eventType: TutorialEventType.TUTORIAL_SKIPPED,
        step: 'needs_import',
        metadata: { reason: 'user_preference' },
      };

      const createdEvent = {
        id: 'event-789',
        auth0_user_id: auth0UserId,
        event_type: TutorialEventType.TUTORIAL_SKIPPED,
        step: 'needs_import',
        metadata: { reason: 'user_preference' },
        timestamp: new Date(),
      };

      prisma.tutorialEvent.create.mockResolvedValue(createdEvent);

      const result = await service.createTutorialEvent(auth0UserId, eventDto);

      expect(result.event_type).toBe(TutorialEventType.TUTORIAL_SKIPPED);
    });

    it('should get all tutorial events for a user', async () => {
      const events = [
        {
          id: 'event-1',
          auth0_user_id: auth0UserId,
          event_type: TutorialEventType.STEP_STARTED,
          step: 'needs_credits',
          metadata: {},
          timestamp: new Date('2024-01-01'),
        },
        {
          id: 'event-2',
          auth0_user_id: auth0UserId,
          event_type: TutorialEventType.STEP_COMPLETED,
          step: 'needs_credits',
          metadata: {},
          timestamp: new Date('2024-01-02'),
        },
      ];

      prisma.tutorialEvent.findMany.mockResolvedValue(events);

      const result = await service.getTutorialEvents(auth0UserId);

      expect(prisma.tutorialEvent.findMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: auth0UserId,
        },
        orderBy: {
          timestamp: 'desc',
        },
      });
      expect(result).toEqual(events);
      expect(result).toHaveLength(2);
    });

    it('should filter tutorial events by event type', async () => {
      const events = [
        {
          id: 'event-1',
          auth0_user_id: auth0UserId,
          event_type: TutorialEventType.STEP_COMPLETED,
          step: 'needs_credits',
          metadata: {},
          timestamp: new Date('2024-01-01'),
        },
      ];

      prisma.tutorialEvent.findMany.mockResolvedValue(events);

      const result = await service.getTutorialEvents(
        auth0UserId,
        TutorialEventType.STEP_COMPLETED,
      );

      expect(prisma.tutorialEvent.findMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: auth0UserId,
          event_type: TutorialEventType.STEP_COMPLETED,
        },
        orderBy: {
          timestamp: 'desc',
        },
      });
      expect(result).toEqual(events);
    });

    it('should track tutorial event through controller', async () => {
      const eventDto: CreateTutorialEventDto = {
        eventType: TutorialEventType.STEP_STARTED,
        step: 'profile_tour',
        metadata: {},
      };

      const createdEvent = {
        id: 'event-ctrl-1',
        auth0_user_id: auth0UserId,
        event_type: TutorialEventType.STEP_STARTED,
        step: 'profile_tour',
        metadata: {},
        timestamp: new Date(),
      };

      prisma.tutorialEvent.create.mockResolvedValue(createdEvent);

      const mockRequest = {
        user: { auth0_user_id: auth0UserId },
      };

      const result = await controller.trackTutorialEvent(mockRequest, eventDto);

      expect(result).toEqual(createdEvent);
    });

    it('should get tutorial events through controller', async () => {
      const events = [
        {
          id: 'event-1',
          auth0_user_id: auth0UserId,
          event_type: TutorialEventType.STEP_STARTED,
          step: 'needs_credits',
          metadata: {},
          timestamp: new Date(),
        },
      ];

      prisma.tutorialEvent.findMany.mockResolvedValue(events);

      const mockRequest = {
        user: { auth0_user_id: auth0UserId },
      };

      const result = await controller.getTutorialEvents(mockRequest);

      expect(result).toEqual(events);
    });
  });

  describe('End-to-End Tutorial Flow', () => {
    it('should handle complete tutorial flow with preferences and events', async () => {
      // Step 1: User starts tutorial
      const startEvent = {
        id: 'event-start',
        auth0_user_id: auth0UserId,
        event_type: TutorialEventType.STEP_STARTED,
        step: 'needs_credits',
        metadata: {},
        timestamp: new Date(),
      };

      prisma.tutorialEvent.create.mockResolvedValueOnce(startEvent);

      await service.createTutorialEvent(auth0UserId, {
        eventType: TutorialEventType.STEP_STARTED,
        step: 'needs_credits',
      });

      // Step 2: Update preferences to track progress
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

      // Step 3: Complete step and move to next
      const completeEvent = {
        id: 'event-complete',
        auth0_user_id: auth0UserId,
        event_type: TutorialEventType.STEP_COMPLETED,
        step: 'needs_credits',
        metadata: {},
        timestamp: new Date(),
      };

      prisma.tutorialEvent.create.mockResolvedValueOnce(completeEvent);

      await service.createTutorialEvent(auth0UserId, {
        eventType: TutorialEventType.STEP_COMPLETED,
        step: 'needs_credits',
      });

      // Step 4: Update preferences to next step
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

      // Verify all events were tracked
      expect(prisma.tutorialEvent.create).toHaveBeenCalledTimes(2);
      expect(prisma.appUser.update).toHaveBeenCalledTimes(2);
    });
  });
});
