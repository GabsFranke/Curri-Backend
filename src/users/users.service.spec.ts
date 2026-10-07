import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { BillingService } from '../billing/billing.service';
import { WelcomeBonusService } from './welcome-bonus.service';
import { AppUser, Prisma } from '@prisma/client';

// Mock PrismaService
const mockPrismaService = {
  appUser: {
    findUnique: jest.fn(),
    create: jest.fn(),
    upsert: jest.fn(),
    delete: jest.fn(),
  },
  waitlistEntry: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  ...userDataModelMocks(),
};

/**
 * Prisma delegates read by `exportUserData` and written by `deleteUser`,
 * each with resolved `findMany`, `findFirst`, `findUnique`, `deleteMany`,
 * `updateMany` and `delete` mocks.
 */
function userDataModelMocks() {
  const models = [
    'profileItemVersion',
    'cvMetadata',
    'cvApplication',
    'chatSession',
    'chatHistory',
    'subscription',
    'transaction',
    'usageCounter',
    'template',
    'tutorialEvent',
    'savedJobSearch',
    'savedJob',
    'hiddenJob',
    'jobMatchResult',
    'jobsFreeMatchClaim',
  ] as const;
  return Object.fromEntries(
    models.map((model) => [
      model,
      {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        deleteMany: jest.fn(),
        updateMany: jest.fn(),
        delete: jest.fn(),
      },
    ]),
  ) as unknown as Record<(typeof models)[number], Record<string, jest.Mock>>;
}

/** The five Jobs For You tables (critic fixes C14, C15). */
const JOBS_MODELS = [
  'savedJobSearch',
  'savedJob',
  'hiddenJob',
  'jobMatchResult',
  'jobsFreeMatchClaim',
] as const;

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
        {
          provide: WelcomeBonusService,
          useValue: mockWelcomeBonusService,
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
      balance_usd_cents: new Prisma.Decimal(0),
      purchased_balance_usd_cents: new Prisma.Decimal(0),
      subscription_balance_usd_cents: new Prisma.Decimal(0),
      created_at: new Date(),
      updated_at: new Date(),
      preferences: null,
      terms_accepted_at: null,
      privacy_accepted_at: null,
      welcome_bonus_granted: false,
    };

    it('should create a new user if one does not exist', async () => {
      prisma.appUser.findUnique.mockResolvedValue(null);
      prisma.appUser.create.mockResolvedValue(userMock);

      const result = await service.findOrCreate(auth0UserId, email);

      expect(prisma.appUser.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
      });
      expect(prisma.appUser.create).toHaveBeenCalledWith({
        data: {
          auth0_user_id: auth0UserId,
          email: email,
        },
      });
      expect(result).toEqual(userMock);
    });

    it('should return an existing user if one is found', async () => {
      prisma.appUser.findUnique.mockResolvedValue(userMock);

      const result = await service.findOrCreate(auth0UserId, email);

      expect(prisma.appUser.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
      });
      expect(prisma.appUser.create).not.toHaveBeenCalled();
      expect(result).toEqual(userMock);
    });

    it('should throw an error if prisma.appUser.findUnique fails', async () => {
      const errorMessage = 'Database error on findUnique';
      prisma.appUser.findUnique.mockRejectedValue(new Error(errorMessage));

      await expect(service.findOrCreate(auth0UserId, email)).rejects.toThrow(
        errorMessage,
      );
    });

    it('should throw an error if prisma.appUser.create fails', async () => {
      const errorMessage = 'Database error on create';
      prisma.appUser.findUnique.mockResolvedValue(null);
      prisma.appUser.create.mockRejectedValue(new Error(errorMessage));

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
      balance_usd_cents: new Prisma.Decimal(0),
      purchased_balance_usd_cents: new Prisma.Decimal(0),
      subscription_balance_usd_cents: new Prisma.Decimal(0),
      created_at: new Date(),
      updated_at: new Date(),
      preferences: null,
      terms_accepted_at: null,
      privacy_accepted_at: null,
      welcome_bonus_granted: false,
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

  describe('Jobs For You data (GDPR)', () => {
    const auth0UserId = 'auth0|jobs-user';
    const userMock: AppUser = {
      auth0_user_id: auth0UserId,
      email: 'jobs@example.com',
      balance_usd_cents: new Prisma.Decimal(0),
      purchased_balance_usd_cents: new Prisma.Decimal(0),
      subscription_balance_usd_cents: new Prisma.Decimal(0),
      created_at: new Date(),
      updated_at: new Date(),
      preferences: null,
      terms_accepted_at: null,
      privacy_accepted_at: null,
      welcome_bonus_granted: false,
    };

    beforeEach(() => {
      const mocks = prisma as unknown as Record<
        string,
        Record<string, jest.Mock>
      >;
      for (const delegate of Object.values(mocks)) {
        delegate.findMany?.mockResolvedValue([]);
        delegate.findFirst?.mockResolvedValue(null);
        delegate.deleteMany?.mockResolvedValue({ count: 0 });
        delegate.updateMany?.mockResolvedValue({ count: 0 });
      }
      prisma.appUser.findUnique.mockResolvedValue(userMock);
    });

    it('exportUserData includes every Jobs For You table for the user', async () => {
      const savedSearch = { id: 's1', name: 'Remote React' };
      const savedJob = {
        id: 'j1',
        source: 'fixture',
        external_job_id: 'fx-01',
      };
      const hiddenJob = {
        id: 'h1',
        source: 'fixture',
        external_job_id: 'fx-02',
      };
      const matchResult = { id: 'm1', overall: 82 };
      const claim = { auth0_user_id: auth0UserId, claimed_at: new Date() };
      prisma.savedJobSearch.findMany.mockResolvedValue([savedSearch]);
      prisma.savedJob.findMany.mockResolvedValue([savedJob]);
      prisma.hiddenJob.findMany.mockResolvedValue([hiddenJob]);
      prisma.jobMatchResult.findMany.mockResolvedValue([matchResult]);
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValue(claim);

      const result = await service.exportUserData(auth0UserId);

      expect(result.jobs).toEqual({
        savedSearches: [savedSearch],
        savedJobs: [savedJob],
        hiddenJobs: [hiddenJob],
        matchResults: [matchResult],
        freeMatchClaim: claim,
      });
      for (const model of [
        'savedJobSearch',
        'savedJob',
        'hiddenJob',
        'jobMatchResult',
      ] as const) {
        expect(prisma[model].findMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: { auth0_user_id: auth0UserId } }),
        );
      }
      expect(prisma.jobsFreeMatchClaim.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
      });
    });

    it('exportUserData reports no free match claim as null', async () => {
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValue(null);

      const result = await service.exportUserData(auth0UserId);

      expect(result.jobs).toEqual(
        expect.objectContaining({ savedJobs: [], freeMatchClaim: null }),
      );
    });

    it('deleteUser deletes the user rows of every Jobs For You table before the user', async () => {
      await service.deleteUser(auth0UserId);

      for (const model of JOBS_MODELS) {
        expect(prisma[model].deleteMany).toHaveBeenCalledTimes(1);
        expect(prisma[model].deleteMany).toHaveBeenCalledWith({
          where: { auth0_user_id: auth0UserId },
        });
        expect(
          prisma[model].deleteMany.mock.invocationCallOrder[0],
        ).toBeLessThan(prisma.appUser.delete.mock.invocationCallOrder[0]);
      }
      expect(prisma.appUser.delete).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
      });
    });

    it('deleteUser stops before deleting the user when a jobs table delete fails', async () => {
      prisma.savedJob.deleteMany.mockRejectedValue(new Error('db down'));

      await expect(service.deleteUser(auth0UserId)).rejects.toThrow('db down');
      expect(prisma.appUser.delete).not.toHaveBeenCalled();
    });
  });
});
