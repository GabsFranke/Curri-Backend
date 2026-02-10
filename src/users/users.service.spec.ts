import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { BillingService } from '../billing/billing.service';
import { AppUser, Prisma } from '@prisma/client';

// Mock PrismaService
const mockPrismaService = {
  appUser: {
    findUnique: jest.fn(),
    create: jest.fn(),
    upsert: jest.fn(),
  },
  waitlistEntry: {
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

describe('UsersService', () => {
  let service: UsersService;
  let prisma: typeof mockPrismaService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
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
        // Provide a mock logger to suppress actual logging during tests if not explicitly tested
        {
          provide: LoggerService,
          useValue: {
            log: jest.fn(),
            error: jest.fn(),
            warn: jest.fn(),
            debug: jest.fn(),
            verbose: jest.fn(),
            setContext: jest.fn(),
            setPath: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
    prisma = module.get(PrismaService);
    // Reset mocks before each test
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('findOrCreate', () => {
    const auth0UserId = 'auth0|testuser123';
    const email = 'testuser@example.com';
    const userMock: AppUser = {
      auth0_user_id: auth0UserId,
      email: email,
      paddle_customer_id: null,
      balance_usd_cents: new Prisma.Decimal(0),
      purchased_balance_usd_cents: new Prisma.Decimal(0),
      subscription_balance_usd_cents: new Prisma.Decimal(0),
      created_at: new Date(),
      updated_at: new Date(),
      preferences: null,
      terms_accepted_at: null,
      privacy_accepted_at: null,
    };

    it('should create a new user if one does not exist', async () => {
      prisma.appUser.upsert.mockResolvedValue(userMock);
      prisma.waitlistEntry.findUnique.mockResolvedValue(null);

      const result = await service.findOrCreate(auth0UserId, email);

      expect(prisma.appUser.upsert).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
        update: {},
        create: {
          auth0_user_id: auth0UserId,
          email: email,
        },
      });
      expect(result).toEqual(userMock);
    });

    it('should return an existing user if one is found', async () => {
      prisma.appUser.upsert.mockResolvedValue(userMock);
      prisma.waitlistEntry.findUnique.mockResolvedValue(null);

      const result = await service.findOrCreate(auth0UserId, email);

      expect(prisma.appUser.upsert).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
        update: {},
        create: {
          auth0_user_id: auth0UserId,
          email: email,
        },
      });
      expect(result).toEqual(userMock);
    });

    it('should throw an error if prisma.appUser.findUnique fails', async () => {
      const errorMessage = 'Database error on findUnique';
      prisma.appUser.upsert.mockRejectedValue(new Error(errorMessage));

      await expect(service.findOrCreate(auth0UserId, email)).rejects.toThrow(
        errorMessage,
      );
    });

    it('should throw an error if prisma.appUser.create fails', async () => {
      const errorMessage = 'Database error on create';
      prisma.appUser.upsert.mockRejectedValue(new Error(errorMessage));

      await expect(service.findOrCreate(auth0UserId, email)).rejects.toThrow(
        errorMessage,
      );
    });
  });

  // Basic test for findByAuth0Id
  describe('findByAuth0Id', () => {
    const auth0UserId = 'auth0|testuser456';
    const userMock: AppUser = {
      auth0_user_id: auth0UserId,
      email: 'findme@example.com',
      paddle_customer_id: null,
      balance_usd_cents: new Prisma.Decimal(0),
      purchased_balance_usd_cents: new Prisma.Decimal(0),
      subscription_balance_usd_cents: new Prisma.Decimal(0),
      created_at: new Date(),
      updated_at: new Date(),
      preferences: null,
      terms_accepted_at: null,
      privacy_accepted_at: null,
    };

    it('should return a user if found', async () => {
      prisma.appUser.findUnique.mockResolvedValue(userMock);
      const result = await service.findByAuth0Id(auth0UserId);
      expect(prisma.appUser.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
      });
      expect(result).toEqual(userMock);
    });

    it('should return null if user not found', async () => {
      prisma.appUser.findUnique.mockResolvedValue(null);
      const result = await service.findByAuth0Id(auth0UserId);
      expect(prisma.appUser.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
      });
      expect(result).toBeNull();
    });
  });

  // Basic test for updateUserPaddleCustomerId
  describe('updateUserPaddleCustomerId', () => {
    const auth0UserId = 'auth0|paddleuser789';
    const paddleCustomerId = 'paddle_cust_123';
    const userMock: AppUser = {
      auth0_user_id: auth0UserId,
      email: 'paddle@example.com',
      paddle_customer_id: null, // Initial state
      balance_usd_cents: new Prisma.Decimal(0),
      purchased_balance_usd_cents: new Prisma.Decimal(0),
      subscription_balance_usd_cents: new Prisma.Decimal(0),
      created_at: new Date(),
      updated_at: new Date(),
      preferences: null,
      terms_accepted_at: null,
      privacy_accepted_at: null,
    };
    const updatedUserMock: AppUser = {
      ...userMock,
      paddle_customer_id: paddleCustomerId,
      updated_at: new Date(), // Should be updated
    };

    // Mock for update operation
    const mockPrismaServiceWithUpdate = {
      ...mockPrismaService,
      appUser: {
        ...mockPrismaService.appUser,
        update: jest.fn(),
      },
      waitlistEntry: {
        ...mockPrismaService.waitlistEntry,
      },
    };

    let serviceWithUpdateMock: UsersService;

    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          UsersService,
          {
            provide: PrismaService,
            useValue: mockPrismaServiceWithUpdate, // Use the one with update
          },
          {
            provide: BillingService,
            useValue: mockBillingService,
          },
          {
            provide: LoggerService,
            useValue: {
              log: jest.fn(),
              error: jest.fn(),
              warn: jest.fn(),
              debug: jest.fn(),
              verbose: jest.fn(),
              setContext: jest.fn(),
              setPath: jest.fn(),
            },
          },
        ],
      }).compile();
      serviceWithUpdateMock = module.get<UsersService>(UsersService);
      // Reset specific mock for update
      mockPrismaServiceWithUpdate.appUser.update.mockClear();
    });

    it('should update paddle_customer_id and return the updated user', async () => {
      mockPrismaServiceWithUpdate.appUser.update.mockResolvedValue(
        updatedUserMock,
      );

      const result = await serviceWithUpdateMock.updateUserPaddleCustomerId(
        auth0UserId,
        paddleCustomerId,
      );
      expect(mockPrismaServiceWithUpdate.appUser.update).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
        data: { paddle_customer_id: paddleCustomerId },
      });
      expect(result).toEqual(updatedUserMock);
      expect(result.paddle_customer_id).toBe(paddleCustomerId);
    });

    it('should throw NotFoundException if user to update is not found', async () => {
      const error = new Prisma.PrismaClientKnownRequestError('User not found', {
        code: 'P2025',
        clientVersion: 'x.y.z',
      });
      mockPrismaServiceWithUpdate.appUser.update.mockRejectedValue(error);

      await expect(
        serviceWithUpdateMock.updateUserPaddleCustomerId(
          auth0UserId,
          'new_paddle_id',
        ),
      ).rejects.toThrow(`User with Auth0 ID ${auth0UserId} not found.`);
    });
  });
});
