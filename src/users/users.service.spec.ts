import { UnauthorizedException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { BillingService } from '../billing/billing.service';
import { WelcomeBonusService } from './welcome-bonus.service';
import { LemonSqueezyService } from '../lemon-squeezy-integration/lemon-squeezy.service';
import { LangGraphCheckpointerService } from '../agent/services/langgraph-checkpointer.service';
import { AppUser, Prisma } from '@prisma/client';
import { STORAGE_SERVICE } from '../storage/storage.service.interface';

// Mock PrismaService
const mockPrismaService = {
  $executeRaw: jest.fn(),
  appUser: {
    findUnique: jest.fn(),
    create: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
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
    'profileItemVersionArchive',
    'cvMetadata',
    'cvApplication',
    'chatSession',
    'agentTask',
    'chatHistory',
    'subscription',
    'transaction',
    'usageCounter',
    'template',
    'tutorialEvent',
    'savedJobSearch',
    'jobsFreeMatchClaim',
    'jobsUserSettings',
    'jobSearchRun',
    'jobMatchRun',
    'userJobState',
    'jobPosting',
    'providerQueryFetch',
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

/** The per-user Jobs For You tables (spec D18). */
const JOBS_MODELS = [
  'jobSearchRun',
  'jobMatchRun',
  'userJobState',
  'jobsUserSettings',
  'savedJobSearch',
  'jobsFreeMatchClaim',
] as const;

/** Shared Jobs For You tables that hold no user data (spec D18). */
const SHARED_JOBS_MODELS = ['jobPosting', 'providerQueryFetch'] as const;

// Mock BillingService
const mockBillingService = {
  getBalance: jest.fn(),
  getBalanceBreakdown: jest.fn(),
  addBalance: jest.fn(),
  deductBalance: jest.fn(),
  recordTransaction: jest.fn(),
  calculateLlmCost: jest.fn(),
};

// Mock LangGraphCheckpointerService
const mockCheckpointer = { deleteThread: jest.fn() };
const mockCheckpointerService = {
  getCheckpointer: jest.fn(),
};

// Mock storage: the files under a user's prefix are listed and deleted on account deletion
const mockStorage = {
  listFiles: jest.fn(),
  getPathFromUrl: jest.fn((url: string) => url.replace('https://files/', '')),
  delete: jest.fn(),
  read: jest.fn(),
};

// Mock LemonSqueezyService: account deletion cancels the user's subscriptions
const mockLemonSqueezyService = { cancelSubscription: jest.fn() };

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
          provide: LemonSqueezyService,
          useValue: mockLemonSqueezyService,
        },
        {
          provide: WelcomeBonusService,
          useValue: mockWelcomeBonusService,
        },
        {
          provide: LangGraphCheckpointerService,
          useValue: mockCheckpointerService,
        },
        { provide: STORAGE_SERVICE, useValue: mockStorage },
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
    mockCheckpointerService.getCheckpointer.mockResolvedValue(mockCheckpointer);
    mockCheckpointer.deleteThread.mockResolvedValue(undefined);
    mockStorage.listFiles.mockResolvedValue([]);
    mockStorage.delete.mockResolvedValue(undefined);
    prisma.appUser.update.mockResolvedValue({});
    prisma.$executeRaw.mockResolvedValue(0);
    prisma.subscription.findMany.mockResolvedValue([]);
    mockLemonSqueezyService.cancelSubscription.mockResolvedValue({});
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
      photo_storage_key: null,
      photo_focus: null,
    };

    it('should create a new user if one does not exist', async () => {
      prisma.appUser.findUnique.mockResolvedValue(null);
      prisma.appUser.create.mockResolvedValue(userMock);

      const result = await service.findOrCreate(auth0UserId, email, true);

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

    it('creates a new user whose email is not verified when no account has that email', async () => {
      prisma.appUser.findUnique.mockResolvedValue(null);
      prisma.appUser.create.mockResolvedValue(userMock);

      const result = await service.findOrCreate(auth0UserId, email, false);

      expect(result).toEqual(userMock);
    });

    it('should return an existing user if one is found', async () => {
      prisma.appUser.findUnique.mockResolvedValue(userMock);

      const result = await service.findOrCreate(auth0UserId, email, true);

      expect(prisma.appUser.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
      });
      expect(prisma.appUser.create).not.toHaveBeenCalled();
      expect(result).toEqual(userMock);
    });

    it('should throw an error if prisma.appUser.findUnique fails', async () => {
      const errorMessage = 'Database error on findUnique';
      prisma.appUser.findUnique.mockRejectedValue(new Error(errorMessage));

      await expect(
        service.findOrCreate(auth0UserId, email, true),
      ).rejects.toThrow(errorMessage);
    });

    it('should throw an error if prisma.appUser.create fails', async () => {
      const errorMessage = 'Database error on create';
      prisma.appUser.findUnique.mockResolvedValue(null);
      prisma.appUser.create.mockRejectedValue(new Error(errorMessage));

      await expect(
        service.findOrCreate(auth0UserId, email, true),
      ).rejects.toThrow(errorMessage);
    });

    describe('unique violation on create (Prisma 7 adapter-pg error shape)', () => {
      // Prisma 7's adapter reports no meta.target: only the driver error.
      const uniqueViolation = () =>
        new Prisma.PrismaClientKnownRequestError(
          'Unique constraint failed on the constraint: `app_users_email_key`',
          {
            code: 'P2002',
            clientVersion: '7.10.1',
            meta: {
              driverAdapterError: {
                cause: {
                  originalCode: '23505',
                  kind: 'UniqueConstraintViolation',
                  constraint: { index: 'app_users_email_key' },
                  table: 'app_users',
                },
              },
              modelName: 'AppUser',
            },
          },
        );

      it('returns the user holding the email when the Auth0 id is new', async () => {
        const existing = { ...userMock, auth0_user_id: 'google-oauth2|other' };
        prisma.appUser.findUnique
          .mockResolvedValueOnce(null) // initial lookup by Auth0 id
          .mockResolvedValueOnce(null) // after the conflict, by Auth0 id
          .mockResolvedValueOnce(existing); // by email
        prisma.appUser.create.mockRejectedValue(uniqueViolation());

        const result = await service.findOrCreate(auth0UserId, email, true);

        expect(result).toBe(existing);
        expect(prisma.appUser.findUnique).toHaveBeenLastCalledWith({
          where: { email },
        });
      });

      it('refuses the account holding the email when the token does not say it is verified', async () => {
        const existing = { ...userMock, auth0_user_id: 'google-oauth2|other' };
        prisma.appUser.findUnique
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(existing);
        prisma.appUser.create.mockRejectedValue(uniqueViolation());

        await expect(
          service.findOrCreate(auth0UserId, email, false),
        ).rejects.toThrow(UnauthorizedException);
      });

      it('lets a user whose Auth0 id already has a row in without a verified email', async () => {
        prisma.appUser.findUnique.mockResolvedValue(userMock);

        await expect(
          service.findOrCreate(auth0UserId, email, false),
        ).resolves.toBe(userMock);
      });

      it('returns the row a concurrent request created for the same Auth0 id', async () => {
        prisma.appUser.findUnique
          .mockResolvedValueOnce(null) // initial lookup
          .mockResolvedValueOnce(userMock); // after the conflict, by Auth0 id
        prisma.appUser.create.mockRejectedValue(uniqueViolation());

        const result = await service.findOrCreate(auth0UserId, email, true);

        expect(result).toBe(userMock);
        expect(prisma.appUser.findUnique).toHaveBeenCalledTimes(2);
      });

      it('rethrows when neither the Auth0 id nor the email is found', async () => {
        const error = uniqueViolation();
        prisma.appUser.findUnique.mockResolvedValue(null);
        prisma.appUser.create.mockRejectedValue(error);

        await expect(
          service.findOrCreate(auth0UserId, email, true),
        ).rejects.toBe(error);
      });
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
      photo_storage_key: null,
      photo_focus: null,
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
      photo_storage_key: null,
      photo_focus: null,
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
      const settings = {
        auth0_user_id: auth0UserId,
        draft_queries: ['react'],
        auto_score: true,
        auto_score_limit_cents: 150,
        score_settings_updated_at: new Date('2026-10-02T00:00:00Z'),
      };
      const searchRun = {
        id: 'sr1',
        status: 'completed',
        auto_score: true,
        auto_score_limit_cents: 150,
        auto_score_outcome: { status: 'queued', matchRunId: 'mr1', queued: 3 },
      };
      const matchRun = {
        id: 'mr1',
        status: 'completed',
        scored: 3,
        origin: 'auto',
        lane: 'bulk',
        queue_seq: 7,
        search_run_id: 'sr1',
        estimated_cost_cents: new Prisma.Decimal('4.5'),
        selection: { kind: 'auto', searchRunId: 'sr1', filters: {} },
      };
      const foundAt = new Date('2026-10-01T00:00:00Z');
      const jobState = {
        id: 'st1',
        auth0_user_id: auth0UserId,
        posting_id: 'p1',
        first_found_at: foundAt,
        saved_at: foundAt,
        match_overall: 82,
        custom_description: 'The full description the user pasted.',
        custom_description_updated_at: foundAt,
        // The scorer's version.
        match_scorer_version: 2,
        posting: {
          source: 'fixture',
          external_id: 'fx-01',
          title: 'Frontend Engineer',
          company: 'Acme',
          url: 'https://example.com/fx-01',
        },
      };
      const claim = { auth0_user_id: auth0UserId, claimed_at: new Date() };
      prisma.savedJobSearch.findMany.mockResolvedValue([savedSearch]);
      prisma.jobsUserSettings.findUnique.mockResolvedValue(settings);
      prisma.jobSearchRun.findMany.mockResolvedValue([searchRun]);
      prisma.jobMatchRun.findMany.mockResolvedValue([matchRun]);
      // The job states, then the descriptions of pasted jobs (none here).
      prisma.userJobState.findMany
        .mockResolvedValueOnce([jobState])
        .mockResolvedValueOnce([]);
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValue(claim);

      const result = await service.exportUserData(auth0UserId);

      expect(result.jobs).toEqual({
        savedSearches: [savedSearch],
        settings,
        searchRuns: [searchRun],
        matchRuns: [matchRun],
        jobStates: [
          {
            id: 'st1',
            auth0_user_id: auth0UserId,
            posting_id: 'p1',
            first_found_at: foundAt,
            saved_at: foundAt,
            match_overall: 82,
            custom_description: 'The full description the user pasted.',
            custom_description_updated_at: foundAt,
            match_scorer_version: 2,
            posting: {
              source: 'fixture',
              externalId: 'fx-01',
              title: 'Frontend Engineer',
              company: 'Acme',
              url: 'https://example.com/fx-01',
            },
          },
        ],
        freeMatchClaim: claim,
      });
      for (const model of [
        'savedJobSearch',
        'jobSearchRun',
        'jobMatchRun',
        'userJobState',
      ] as const) {
        expect(prisma[model].findMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: { auth0_user_id: auth0UserId } }),
        );
      }
      expect(prisma.userJobState.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            posting: {
              select: {
                source: true,
                external_id: true,
                title: true,
                company: true,
                url: true,
              },
            },
          },
        }),
      );
      for (const model of ['jobsUserSettings', 'jobsFreeMatchClaim'] as const) {
        expect(prisma[model].findUnique).toHaveBeenCalledWith({
          where: { auth0_user_id: auth0UserId },
        });
      }
      // The queue columns serialize: queue_seq is an Int, the reservation
      // a Decimal string.
      const json = JSON.stringify(result.jobs);
      expect(json).toContain('"queue_seq":7');
      expect(json).toContain('"estimated_cost_cents":"4.5"');
      expect(json).toContain('"auto_score_limit_cents":150');
    });

    it('exportUserData includes the description of a job the user pasted, and only of those', async () => {
      const state = (postingId: string, source: string) => ({
        id: `st-${postingId}`,
        posting_id: postingId,
        posting: {
          source,
          external_id: `ext-${postingId}`,
          title: 'Backend Engineer',
          company: 'Globex',
          url: '',
        },
      });
      prisma.userJobState.findMany
        .mockResolvedValueOnce([state('p1', 'manual'), state('p2', 'jsearch')])
        .mockResolvedValueOnce([
          { posting_id: 'p1', posting: { description: 'My pasted job.' } },
        ]);

      const result = await service.exportUserData(auth0UserId);

      expect(prisma.userJobState.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId, posting: { source: 'manual' } },
        select: {
          posting_id: true,
          posting: { select: { description: true } },
        },
      });
      const [pasted, found] = (
        result.jobs as { jobStates: Array<{ posting: object }> }
      ).jobStates;
      expect(pasted.posting).toEqual({
        source: 'manual',
        externalId: 'ext-p1',
        title: 'Backend Engineer',
        company: 'Globex',
        url: '',
        description: 'My pasted job.',
      });
      expect(found.posting).not.toHaveProperty('description');
    });

    it('exportUserData reports a user without jobs data as empty lists and nulls', async () => {
      prisma.jobsUserSettings.findUnique.mockResolvedValue(null);
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValue(null);

      const result = await service.exportUserData(auth0UserId);

      expect(result.jobs).toEqual({
        savedSearches: [],
        settings: null,
        searchRuns: [],
        matchRuns: [],
        jobStates: [],
        freeMatchClaim: null,
      });
    });

    it('exportUserData does not read the shared jobs tables', async () => {
      await service.exportUserData(auth0UserId);

      for (const model of SHARED_JOBS_MODELS) {
        for (const method of Object.values(prisma[model])) {
          expect(method).not.toHaveBeenCalled();
        }
      }
    });

    it('exportUserData lists every job application of the user with its events, and CVs without them', async () => {
      const application = {
        id: 'app1',
        auth0_user_id: auth0UserId,
        cv_metadata_id: null,
        company_name: 'Acme',
        status: 'REJECTED',
        stage: 'INTERVIEWING',
        events: [
          { id: 'e1', from_status: null, to_status: 'INTERVIEWING' },
          { id: 'e2', from_status: 'INTERVIEWING', to_status: 'REJECTED' },
        ],
      };
      const cv = { id: 'cv1', auth0_user_id: auth0UserId, cv_name: 'My CV' };
      prisma.cvApplication.findMany.mockResolvedValue([application]);
      prisma.cvMetadata.findMany.mockResolvedValue([cv]);

      const result = await service.exportUserData(auth0UserId);

      expect(result.applications).toEqual([application]);
      expect(result.cvs).toEqual([cv]);
      expect(prisma.cvApplication.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
        orderBy: [{ application_date: 'desc' }, { created_at: 'desc' }],
        include: {
          events: {
            orderBy: [
              { created_at: 'asc' },
              { from_status: { sort: 'asc', nulls: 'first' } },
            ],
          },
        },
      });
      expect(prisma.cvMetadata.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
      });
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

    it('deleteUser deletes the runs before the job states so an active run cannot re-insert them', async () => {
      await service.deleteUser(auth0UserId);

      const jobStatesOrder =
        prisma.userJobState.deleteMany.mock.invocationCallOrder[0];
      for (const model of ['jobSearchRun', 'jobMatchRun'] as const) {
        expect(
          prisma[model].deleteMany.mock.invocationCallOrder[0],
        ).toBeLessThan(jobStatesOrder);
      }
    });

    it('deleteUser deletes only the postings the user pasted from the shared jobs tables, before the job states', async () => {
      await service.deleteUser(auth0UserId);

      expect(prisma.jobPosting.deleteMany).toHaveBeenCalledTimes(1);
      expect(prisma.jobPosting.deleteMany).toHaveBeenCalledWith({
        where: {
          source: 'manual',
          user_states: { some: { auth0_user_id: auth0UserId } },
        },
      });
      expect(
        prisma.jobPosting.deleteMany.mock.invocationCallOrder[0],
      ).toBeLessThan(
        prisma.userJobState.deleteMany.mock.invocationCallOrder[0],
      );
      for (const model of SHARED_JOBS_MODELS) {
        for (const [name, method] of Object.entries(prisma[model])) {
          if (model !== 'jobPosting' || name !== 'deleteMany') {
            expect(method).not.toHaveBeenCalled();
          }
        }
      }
    });

    it('deleteUser deletes the job applications by their owner, so those without a CV go too', async () => {
      await service.deleteUser(auth0UserId);

      expect(prisma.cvApplication.deleteMany).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
      });
      expect(
        prisma.cvApplication.deleteMany.mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.appUser.delete.mock.invocationCallOrder[0]);
    });

    it('exportUserData includes the profile versions moved to the archive', async () => {
      const version = { id: 'v11', auth0_user_id: auth0UserId, version: 11 };
      const archived = { id: 'v1', auth0_user_id: auth0UserId, version: 1 };
      prisma.profileItemVersion.findMany.mockResolvedValue([version]);
      prisma.profileItemVersionArchive.findMany.mockResolvedValue([archived]);

      const result = await service.exportUserData(auth0UserId);

      expect(result.profile).toEqual([version]);
      expect(result.profileArchive).toEqual([archived]);
      expect(prisma.profileItemVersionArchive.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
        orderBy: { archived_at: 'desc' },
      });
    });

    it('deleteUser deletes the profile versions moved to the archive before the user', async () => {
      await service.deleteUser(auth0UserId);

      for (const model of [
        'profileItemVersion',
        'profileItemVersionArchive',
      ] as const) {
        expect(prisma[model].deleteMany).toHaveBeenCalledWith({
          where: { auth0_user_id: auth0UserId },
        });
        expect(
          prisma[model].deleteMany.mock.invocationCallOrder[0],
        ).toBeLessThan(prisma.appUser.delete.mock.invocationCallOrder[0]);
      }
    });

    it("deleteUser deletes the LangGraph threads (old and curri: keys) of each of the user's sessions, child sessions included, before the session rows", async () => {
      prisma.chatSession.findMany.mockResolvedValue([
        { id: 'session-1' },
        { id: 'child-session-1' },
      ]);

      await service.deleteUser(auth0UserId);

      expect(prisma.chatSession.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
        select: { id: true },
      });
      expect(mockCheckpointer.deleteThread.mock.calls).toEqual([
        ['session-1'],
        ['curri:session-1'],
        ['child-session-1'],
        ['curri:child-session-1'],
      ]);
      expect(
        mockCheckpointer.deleteThread.mock.invocationCallOrder[3],
      ).toBeLessThan(prisma.chatSession.deleteMany.mock.invocationCallOrder[0]);
    });

    it("deleteUser deletes the events of the user's chat runs before the session and user rows", async () => {
      await service.deleteUser(auth0UserId);

      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      const [sql, ...values] = prisma.$executeRaw.mock.calls[0] as [
        string[],
        ...unknown[],
      ];
      expect(sql.join('?')).toContain(
        'DELETE FROM user_content.agent_task_events',
      );
      expect(values).toEqual([auth0UserId]);
      const eventsDeleted = prisma.$executeRaw.mock.invocationCallOrder[0];
      expect(eventsDeleted).toBeLessThan(
        prisma.chatSession.deleteMany.mock.invocationCallOrder[0],
      );
      expect(eventsDeleted).toBeLessThan(
        prisma.appUser.delete.mock.invocationCallOrder[0],
      );
    });

    it('deleteUser stops before the sessions and the user when the event delete fails', async () => {
      prisma.$executeRaw.mockRejectedValue(new Error('db down'));

      await expect(service.deleteUser(auth0UserId)).rejects.toThrow('db down');
      expect(prisma.chatSession.deleteMany).not.toHaveBeenCalled();
      expect(prisma.appUser.delete).not.toHaveBeenCalled();
    });

    it('deleteUser does not open the checkpointer for a user with no sessions', async () => {
      await service.deleteUser(auth0UserId);

      expect(mockCheckpointerService.getCheckpointer).not.toHaveBeenCalled();
    });

    it('deleteUser rethrows a checkpoint delete failure and deletes nothing', async () => {
      prisma.chatSession.findMany.mockResolvedValue([{ id: 'session-1' }]);
      mockCheckpointer.deleteThread.mockRejectedValue(new Error('pg down'));

      await expect(service.deleteUser(auth0UserId)).rejects.toThrow('pg down');
      expect(prisma.chatSession.deleteMany).not.toHaveBeenCalled();
      expect(prisma.appUser.delete).not.toHaveBeenCalled();
    });

    it('deleteUser stops before deleting the user when a jobs table delete fails', async () => {
      prisma.userJobState.deleteMany.mockRejectedValue(new Error('db down'));

      await expect(service.deleteUser(auth0UserId)).rejects.toThrow('db down');
      expect(prisma.appUser.delete).not.toHaveBeenCalled();
    });

    it('deleteUser cancels each live Lemon Squeezy subscription of the user before it deletes anything', async () => {
      prisma.subscription.findMany.mockResolvedValue([
        { subscription_id: 'ls-1' },
        { subscription_id: 'ls-2' },
      ]);

      await service.deleteUser(auth0UserId);

      expect(prisma.subscription.findMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: auth0UserId,
          status: { not: 'CANCELED' },
          cancel_at_period_end: false,
        },
        select: { subscription_id: true },
      });
      expect(mockLemonSqueezyService.cancelSubscription.mock.calls).toEqual([
        ['ls-1'],
        ['ls-2'],
      ]);
      for (const mock of [
        prisma.appUser.update,
        mockStorage.listFiles,
        prisma.appUser.delete,
      ]) {
        expect(
          mockLemonSqueezyService.cancelSubscription.mock
            .invocationCallOrder[1],
        ).toBeLessThan(mock.mock.invocationCallOrder[0]);
      }
    });

    it('deleteUser marks a cancelled subscription, so a retry does not cancel it again', async () => {
      prisma.subscription.findMany.mockResolvedValue([
        { subscription_id: 'ls-1' },
      ]);

      await service.deleteUser(auth0UserId);

      expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
        where: { subscription_id: 'ls-1' },
        data: { cancel_at_period_end: true, canceled_at: expect.any(Date) },
      });
    });

    it('deleteUser deletes nothing when a subscription cannot be cancelled', async () => {
      prisma.subscription.findMany.mockResolvedValue([
        { subscription_id: 'ls-1' },
      ]);
      mockLemonSqueezyService.cancelSubscription.mockRejectedValue(
        new Error('lemon squeezy down'),
      );

      await expect(service.deleteUser(auth0UserId)).rejects.toThrow(
        'lemon squeezy down',
      );
      expect(prisma.appUser.update).not.toHaveBeenCalled();
      expect(mockStorage.listFiles).not.toHaveBeenCalled();
      expect(prisma.subscription.deleteMany).not.toHaveBeenCalled();
      expect(prisma.appUser.delete).not.toHaveBeenCalled();
    });

    it('deleteUser clears the photo key before it lists or deletes any file', async () => {
      mockStorage.listFiles.mockResolvedValue([
        'https://files/users/auth0_jobs-user/photos/a.jpg',
      ]);

      await service.deleteUser(auth0UserId);

      expect(prisma.appUser.update).toHaveBeenCalledWith({
        where: { auth0_user_id: auth0UserId },
        data: { photo_storage_key: null },
      });
      expect(prisma.appUser.update.mock.invocationCallOrder[0]).toBeLessThan(
        mockStorage.listFiles.mock.invocationCallOrder[0],
      );
    });

    it("deleteUser deletes every file under the user's three storage prefixes before any other row", async () => {
      mockStorage.listFiles.mockImplementation((prefix: string) =>
        Promise.resolve(
          {
            'users/auth0_jobs-user/': [
              'https://files/users/auth0_jobs-user/photos/a.jpg',
              'https://files/users/auth0_jobs-user/cvs/cv.pdf',
            ],
            'thumbnails/auth0_jobs-user/': [
              'https://files/thumbnails/auth0_jobs-user/cvs/cv-1-abc.webp',
            ],
            'chat-attachments/auth0_jobs-user/': [
              'https://files/chat-attachments/auth0_jobs-user/s1/m1/cv.pdf',
            ],
          }[prefix] ?? [],
        ),
      );

      await service.deleteUser(auth0UserId);

      expect(mockStorage.listFiles.mock.calls).toEqual([
        ['users/auth0_jobs-user/'],
        ['thumbnails/auth0_jobs-user/'],
        ['chat-attachments/auth0_jobs-user/'],
      ]);
      expect(mockStorage.delete.mock.calls).toEqual([
        ['users/auth0_jobs-user/photos/a.jpg'],
        ['users/auth0_jobs-user/cvs/cv.pdf'],
        ['thumbnails/auth0_jobs-user/cvs/cv-1-abc.webp'],
        ['chat-attachments/auth0_jobs-user/s1/m1/cv.pdf'],
      ]);
      expect(mockStorage.delete.mock.invocationCallOrder[3]).toBeLessThan(
        prisma.chatSession.findMany.mock.invocationCallOrder[0],
      );
    });

    it('deleteUser stops with every row still there when a file cannot be deleted', async () => {
      mockStorage.listFiles.mockResolvedValue([
        'https://files/users/auth0_jobs-user/photos/a.jpg',
      ]);
      mockStorage.delete.mockRejectedValue(new Error('storage down'));

      await expect(service.deleteUser(auth0UserId)).rejects.toThrow(
        'storage down',
      );
      expect(prisma.chatSession.findMany).not.toHaveBeenCalled();
      expect(prisma.cvMetadata.deleteMany).not.toHaveBeenCalled();
      expect(prisma.appUser.delete).not.toHaveBeenCalled();
    });

    it('deleteUser stops when a later prefix cannot be listed', async () => {
      mockStorage.listFiles
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(new Error('list failed'));

      await expect(service.deleteUser(auth0UserId)).rejects.toThrow(
        'list failed',
      );
      expect(mockStorage.listFiles).toHaveBeenCalledTimes(2);
      expect(prisma.chatSession.findMany).not.toHaveBeenCalled();
      expect(prisma.appUser.delete).not.toHaveBeenCalled();
    });

    it("exportUserData includes the user's photo as a data URI, and null without one", async () => {
      const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);
      prisma.appUser.findUnique.mockResolvedValue({
        ...userMock,
        photo_storage_key: 'users/auth0_jobs-user/photos/a.jpg',
        photo_focus: { x: 0.4, y: 0.3, zoom: 2 },
      });
      mockStorage.read.mockResolvedValue(bytes);

      const withPhoto = await service.exportUserData(auth0UserId);
      expect(mockStorage.read).toHaveBeenCalledWith(
        'users/auth0_jobs-user/photos/a.jpg',
      );
      expect((withPhoto.user as { photo: string }).photo).toBe(
        'data:image/jpeg;base64,/9j/4AEC',
      );
      expect((withPhoto.user as { photoFocus: unknown }).photoFocus).toEqual({
        x: 0.4,
        y: 0.3,
        zoom: 2,
      });

      prisma.appUser.findUnique.mockResolvedValue(userMock);
      const without = await service.exportUserData(auth0UserId);
      expect((without.user as { photo: unknown }).photo).toBeNull();
      expect((without.user as { photoFocus: unknown }).photoFocus).toBeNull();
    });

    it('exportUserData maps each distinct CV photo key to its data URI, once', async () => {
      mockStorage.read.mockImplementation((key: string) =>
        Promise.resolve(Buffer.from(key)),
      );
      prisma.cvMetadata.findMany.mockResolvedValue([
        { id: 'cv1', photo_storage_key: 'users/u/photos/a.jpg' },
        { id: 'cv2', photo_storage_key: 'users/u/photos/a.jpg' },
        { id: 'cv3', photo_storage_key: 'users/u/photos/b.jpg' },
        { id: 'cv4', photo_storage_key: null },
      ]);

      const data = await service.exportUserData(auth0UserId);

      const b64 = (text: string) => Buffer.from(text).toString('base64');
      expect(data.cvPhotos).toEqual({
        'users/u/photos/a.jpg': `data:image/jpeg;base64,${b64('users/u/photos/a.jpg')}`,
        'users/u/photos/b.jpg': `data:image/jpeg;base64,${b64('users/u/photos/b.jpg')}`,
      });
      expect(mockStorage.read).toHaveBeenCalledTimes(2);
    });

    it('exportUserData writes null for a photo it cannot read, logs the key, and still exports', async () => {
      const logger = (service as unknown as { logger: { warn: jest.Mock } })
        .logger;
      prisma.appUser.findUnique.mockResolvedValue({
        ...userMock,
        photo_storage_key: 'users/u/photos/profile-gone.jpg',
      });
      mockStorage.read.mockImplementation((key: string) =>
        key.includes('gone')
          ? Promise.reject(new Error('not found'))
          : Promise.resolve(Buffer.from(key)),
      );
      prisma.cvMetadata.findMany.mockResolvedValue([
        { id: 'cv1', photo_storage_key: 'users/u/photos/cv-gone.jpg' },
        { id: 'cv2', photo_storage_key: 'users/u/photos/ok.jpg' },
      ]);

      const data = await service.exportUserData(auth0UserId);

      expect((data.user as { photo: unknown }).photo).toBeNull();
      expect(data.cvPhotos).toEqual({
        'users/u/photos/cv-gone.jpg': null,
        'users/u/photos/ok.jpg': `data:image/jpeg;base64,${Buffer.from('users/u/photos/ok.jpg').toString('base64')}`,
      });
      const warned = logger.warn.mock.calls.map((call) => String(call[0]));
      expect(warned).toEqual([
        expect.stringContaining('users/u/photos/profile-gone.jpg'),
        expect.stringContaining('users/u/photos/cv-gone.jpg'),
      ]);
    });

    it('exportUserData has no cvPhotos entries for CVs without a photo', async () => {
      prisma.cvMetadata.findMany.mockResolvedValue([
        { id: 'cv1', photo_storage_key: null },
      ]);

      const data = await service.exportUserData(auth0UserId);

      expect(data.cvPhotos).toEqual({});
      expect(mockStorage.read).not.toHaveBeenCalled();
    });
  });
});
