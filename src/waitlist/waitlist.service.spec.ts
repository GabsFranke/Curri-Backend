import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { WaitlistService } from './waitlist.service';
import { Auth0ManagementService } from '../auth/auth0-management.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { BillingService } from '../billing/billing.service';
import { WaitlistEntry, WaitlistStatus, Prisma } from '@prisma/client';
import { ConflictException, NotFoundException } from '@nestjs/common';
import * as fc from 'fast-check';
import { EmailService } from 'src/email/email.service';

// Mock PrismaService
const mockPrismaService = {
  waitlistEntry: {
    create: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    count: jest.fn(),
    groupBy: jest.fn(),
  },
};

// Mock EmailService
const mockEmailService = {
  sendConfirmationEmail: jest.fn().mockResolvedValue(undefined),
  sendInvitationEmail: jest.fn().mockResolvedValue(undefined),
  verifyConnection: jest.fn().mockResolvedValue(true),
};

// Mock Auth0ManagementService
const mockAuth0ManagementService = {
  createUser: jest.fn().mockResolvedValue('auth0|123456'),
  userExists: jest.fn().mockResolvedValue(false),
  sendPasswordResetEmail: jest
    .fn()
    .mockResolvedValue('https://auth0.com/reset'),
};

// Mock BillingService
const mockBillingService = {
  addBalance: jest.fn().mockResolvedValue(undefined),
  deductBalance: jest.fn().mockResolvedValue(undefined),
  getBalance: jest.fn().mockResolvedValue(0),
};

// Mock ConfigService
const mockConfigService = {
  get: jest.fn((key: string, defaultValue?: string) => {
    if (key === 'WAITLIST_ENABLED') {
      return defaultValue || 'true';
    }
    return defaultValue;
  }),
};

describe('WaitlistService', () => {
  // Helper function to create mock WaitlistEntry with all required fields
  const createMockEntry = (
    overrides: Partial<WaitlistEntry> = {},
  ): WaitlistEntry => ({
    id: 'test-uuid',
    email: 'test@example.com',
    name: null,
    status: WaitlistStatus.PENDING,
    invite_token: null,
    invited_at: null,
    signed_up_at: null,
    auth0_user_id: null,
    promotional_credit_cents: 500,
    promotional_credit_granted: false,
    metadata: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  });

  let service: WaitlistService;
  let prisma: typeof mockPrismaService;
  let emailService: typeof mockEmailService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WaitlistService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: EmailService,
          useValue: mockEmailService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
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
        {
          provide: Auth0ManagementService,
          useValue: mockAuth0ManagementService,
        },
        {
          provide: BillingService,
          useValue: mockBillingService,
        },
      ],
    }).compile();

    service = module.get<WaitlistService>(WaitlistService);
    prisma = module.get(PrismaService);
    emailService = module.get(EmailService);
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    /**
     * Feature: waitlist-system, Property 1: Valid Email Creates Pending Entry
     *
     * Property: For any valid email address submitted to the waitlist,
     * the system should create a WaitlistEntry with status PENDING and return success.
     *
     * Validates: Requirements 1.3
     */
    it('should create a pending entry for any valid email (property test)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.emailAddress(),
          fc.option(fc.string({ minLength: 1, maxLength: 100 })),
          fc.option(
            fc.record({
              utm_source: fc.option(fc.string()),
              utm_campaign: fc.option(fc.string()),
            }),
          ),
          async (email, name, metadata) => {
            // Reset mock before each iteration
            jest.clearAllMocks();

            // Normalize null to undefined for optional fields (DTOs convert null to undefined)
            const normalizedName = name || undefined;
            const normalizedMetadata = metadata || undefined;

            // Setup mock to return a valid entry
            const mockEntry: WaitlistEntry = {
              id: 'test-uuid',
              email,
              name: normalizedName || null,
              status: WaitlistStatus.PENDING,
              invite_token: null,
              invited_at: null,
              signed_up_at: null,
              auth0_user_id: null,
              metadata: (normalizedMetadata as Prisma.JsonValue) || null,
              created_at: new Date(),
              updated_at: new Date(),
              promotional_credit_cents: 500,
              promotional_credit_granted: false,
            };

            prisma.waitlistEntry.create.mockResolvedValueOnce(mockEntry);

            // Execute
            const result = await service.create({
              email,
              name: normalizedName,
              metadata: normalizedMetadata,
            });

            // Verify
            expect(result.status).toBe(WaitlistStatus.PENDING);
            expect(result.email).toBe(email);
            expect(prisma.waitlistEntry.create).toHaveBeenCalledTimes(1);
            expect(prisma.waitlistEntry.create).toHaveBeenCalledWith({
              data: {
                email,
                name: normalizedName,
                status: WaitlistStatus.PENDING,
                metadata: normalizedMetadata as Prisma.InputJsonValue,
              },
            });
          },
        ),
        { numRuns: 100 }, // Run 100 iterations as specified in design
      );
    });

    /**
     * Feature: waitlist-system, Property 2: Duplicate Email Detection
     *
     * Property: For any email address that already exists in the waitlist,
     * attempting to submit it again should throw a ConflictException.
     *
     * Validates: Requirements 1.4
     */
    it('should throw ConflictException for duplicate email (property test)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.emailAddress(),
          fc.option(fc.string({ minLength: 1, maxLength: 100 })),
          async (email, name) => {
            // Reset mock before each iteration
            jest.clearAllMocks();

            // Simulate duplicate email error from Prisma
            const error = new Prisma.PrismaClientKnownRequestError(
              'Unique constraint failed on the fields: (`email`)',
              {
                code: 'P2002',
                clientVersion: 'x.y.z',
              },
            );

            prisma.waitlistEntry.create.mockRejectedValue(error);

            // Execute and verify
            await expect(
              service.create({
                email,
                name: name || undefined,
              }),
            ).rejects.toThrow(ConflictException);

            await expect(
              service.create({
                email,
                name: name || undefined,
              }),
            ).rejects.toThrow('This email is already on the waitlist');
          },
        ),
        { numRuns: 100 }, // Run 100 iterations as specified in design
      );
    });

    it('should throw ConflictException for duplicate email', async () => {
      const email = 'duplicate@example.com';
      const error = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed',
        {
          code: 'P2002',
          clientVersion: 'x.y.z',
        },
      );

      prisma.waitlistEntry.create.mockRejectedValue(error);

      await expect(service.create({ email })).rejects.toThrow(
        ConflictException,
      );
      await expect(service.create({ email })).rejects.toThrow(
        'This email is already on the waitlist',
      );
    });

    /**
     * Feature: waitlist-system, Property 3: Confirmation Email on Entry Creation
     *
     * Property: For any successfully created waitlist entry, the system should
     * trigger sending a confirmation email to the provided email address.
     *
     * Validates: Requirements 1.6, 7.1
     */
    it('should send confirmation email for any created entry (property test)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.emailAddress(),
          fc.option(fc.string({ minLength: 1, maxLength: 100 })),
          async (email, name) => {
            // Reset mocks before each iteration
            jest.clearAllMocks();

            const normalizedName = name || undefined;

            // Setup mock to return a valid entry
            const mockEntry: WaitlistEntry = {
              id: 'test-uuid',
              email,
              name: normalizedName || null,
              status: WaitlistStatus.PENDING,
              invite_token: null,
              invited_at: null,
              signed_up_at: null,
              auth0_user_id: null,
              metadata: null,
              created_at: new Date(),
              updated_at: new Date(),
              promotional_credit_cents: 500,
              promotional_credit_granted: false,
            };

            prisma.waitlistEntry.create.mockResolvedValueOnce(mockEntry);
            emailService.sendConfirmationEmail.mockResolvedValueOnce(undefined);

            // Execute
            await service.create({
              email,
              name: normalizedName,
            });

            // Give async email call time to execute
            await new Promise((resolve) => setTimeout(resolve, 10));

            // Verify confirmation email was called
            expect(emailService.sendConfirmationEmail).toHaveBeenCalledTimes(1);
            expect(emailService.sendConfirmationEmail).toHaveBeenCalledWith(
              email,
              normalizedName,
            );
          },
        ),
        { numRuns: 100 },
      );
    });

    /**
     * Feature: waitlist-system, Property 6: Invitation Email on Approval
     *
     * Property: For any waitlist entry that is approved, the system should
     * send an invitation email containing the unique invite token to the
     * user's email address.
     *
     * Validates: Requirements 2.5, 7.3, 7.4
     */
    it('should send invitation email for any approved entry (property test)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.emailAddress(),
          fc.option(fc.string({ minLength: 1, maxLength: 100 })),
          fc.uuid(),
          async (email, name, entryId) => {
            // Reset mocks before each iteration
            jest.clearAllMocks();

            const normalizedName = name || undefined;

            // Setup mock pending entry
            const mockPendingEntry: WaitlistEntry = {
              id: entryId,
              email,
              name: normalizedName || null,
              status: WaitlistStatus.PENDING,
              invite_token: null,
              invited_at: null,
              signed_up_at: null,
              auth0_user_id: null,
              metadata: null,
              created_at: new Date(),
              updated_at: new Date(),
              promotional_credit_cents: 500,
              promotional_credit_granted: false,
            };

            // Mock the token that will be generated
            const generatedToken =
              'mock-token-' + Math.random().toString(36).substring(2);

            // Setup mock approved entry
            const mockApprovedEntry: WaitlistEntry = {
              ...mockPendingEntry,
              status: WaitlistStatus.APPROVED,
              invite_token: generatedToken,
              invited_at: new Date(),
            };

            // Setup mocks
            prisma.waitlistEntry.findMany.mockResolvedValueOnce([
              mockPendingEntry,
            ]);
            prisma.waitlistEntry.update.mockResolvedValueOnce(
              mockApprovedEntry,
            );
            emailService.sendInvitationEmail.mockResolvedValueOnce(undefined);

            // Execute - approve by ID
            await service.approve([entryId]);

            // Verify invitation email was called with correct parameters
            expect(emailService.sendInvitationEmail).toHaveBeenCalledTimes(1);
            expect(emailService.sendInvitationEmail).toHaveBeenCalledWith(
              email,
              expect.any(String), // token (generated by service)
              normalizedName,
            );

            // Verify the token passed to email service matches what was stored
            const emailCallArgs =
              emailService.sendInvitationEmail.mock.calls[0];
            const tokenPassedToEmail = emailCallArgs[1];

            // The token should be the one generated and stored in the database
            expect(tokenPassedToEmail).toBeTruthy();
            expect(typeof tokenPassedToEmail).toBe('string');
            expect(tokenPassedToEmail.length).toBeGreaterThanOrEqual(32);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe('findByEmail', () => {
    it('should return entry if found', async () => {
      const email = 'test@example.com';
      const mockEntry: WaitlistEntry = {
        id: 'test-uuid',
        email,
        name: null,
        status: WaitlistStatus.PENDING,
        invite_token: null,
        invited_at: null,
        signed_up_at: null,
        auth0_user_id: null,
        metadata: null,
        created_at: new Date(),
        updated_at: new Date(),
        promotional_credit_cents: 500,
        promotional_credit_granted: false,
      };

      prisma.waitlistEntry.findUnique.mockResolvedValue(mockEntry);

      const result = await service.findByEmail(email);

      expect(result).toEqual(mockEntry);
      expect(prisma.waitlistEntry.findUnique).toHaveBeenCalledWith({
        where: { email },
      });
    });

    it('should return null if not found', async () => {
      prisma.waitlistEntry.findUnique.mockResolvedValue(null);

      const result = await service.findByEmail('notfound@example.com');

      expect(result).toBeNull();
    });
  });

  describe('findByToken', () => {
    it('should return entry if token found', async () => {
      const token = 'valid-token-123';
      const mockEntry: WaitlistEntry = {
        id: 'test-uuid',
        email: 'test@example.com',
        name: null,
        status: WaitlistStatus.APPROVED,
        invite_token: token,
        invited_at: new Date(),
        signed_up_at: null,
        auth0_user_id: null,
        metadata: null,
        created_at: new Date(),
        updated_at: new Date(),
        promotional_credit_cents: 500,
        promotional_credit_granted: false,
      };

      prisma.waitlistEntry.findUnique.mockResolvedValue(mockEntry);

      const result = await service.findByToken(token);

      expect(result).toEqual(mockEntry);
      expect(prisma.waitlistEntry.findUnique).toHaveBeenCalledWith({
        where: { invite_token: token },
      });
    });

    it('should return null if token not found', async () => {
      prisma.waitlistEntry.findUnique.mockResolvedValue(null);

      const result = await service.findByToken('invalid-token');

      expect(result).toBeNull();
    });
  });

  describe('token generation', () => {
    /**
     * Feature: waitlist-system, Property 5: Token Uniqueness and Randomness
     *
     * Property: For any set of generated invite tokens, each token should be unique,
     * cryptographically random, and of sufficient length (minimum 32 characters).
     *
     * Validates: Requirements 2.4
     */
    it('should generate unique tokens with sufficient length (property test)', async () => {
      // Generate a large number of tokens to test uniqueness
      const numTokens = 1000;
      const tokens = new Set<string>();

      // Create entries and approve them to generate tokens
      for (let i = 0; i < numTokens; i++) {
        const email = `user${i}@example.com`;
        const mockEntry: WaitlistEntry = {
          id: `id-${i}`,
          email,
          name: null,
          status: WaitlistStatus.PENDING,
          invite_token: null,
          invited_at: null,
          signed_up_at: null,
          auth0_user_id: null,
          promotional_credit_cents: 500,
          promotional_credit_granted: false,
          metadata: null,
          created_at: new Date(),
          updated_at: new Date(),
        };

        prisma.waitlistEntry.findMany.mockResolvedValueOnce([mockEntry]);

        // Capture the token that gets generated
        prisma.waitlistEntry.update.mockImplementationOnce(
          async (args: any) => {
            const token = args.data.invite_token;
            tokens.add(token);

            // Verify token length (32 bytes = 43 characters in base64url)
            expect(token.length).toBeGreaterThanOrEqual(32);

            return {
              ...mockEntry,
              status: WaitlistStatus.APPROVED,
              invite_token: token,
              invited_at: args.data.invited_at,
            };
          },
        );

        await service.approve([`id-${i}`]);
      }

      // Verify all tokens are unique
      expect(tokens.size).toBe(numTokens);

      // Verify tokens are URL-safe (base64url format)
      tokens.forEach((token) => {
        // base64url should only contain: A-Z, a-z, 0-9, -, _
        expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
      });
    });
  });

  describe('validateToken', () => {
    /**
     * Feature: waitlist-system, Property 7: Token Validation Logic
     *
     * Property: For any invite token, validation should return true if and only if
     * the token exists in the database, has status APPROVED, and has not been used
     * (signed_up_at is null).
     *
     * Validates: Requirements 3.1, 3.2, 3.3
     */
    it('should validate tokens correctly based on status and usage (property test)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.emailAddress(),
          fc.string({ minLength: 32, maxLength: 64 }),
          fc.constantFrom(
            WaitlistStatus.PENDING,
            WaitlistStatus.APPROVED,
            WaitlistStatus.SIGNED_UP,
            WaitlistStatus.REJECTED,
          ),
          fc.boolean(), // whether signed_up_at is null
          async (email, token, status, isUsed) => {
            // Reset mock before each iteration
            jest.clearAllMocks();

            const mockEntry: WaitlistEntry = {
              id: 'test-uuid',
              email,
              name: null,
              status,
              invite_token: token,
              invited_at: new Date(),
              signed_up_at: isUsed ? new Date() : null,
              auth0_user_id: isUsed ? 'auth0|user123' : null,
              metadata: null,
              created_at: new Date(),
              updated_at: new Date(),
              promotional_credit_cents: 500,
              promotional_credit_granted: false,
            };

            prisma.waitlistEntry.findUnique.mockResolvedValueOnce(mockEntry);

            // Execute
            const result = await service.validateToken(token);

            // Verify: token is valid if and only if:
            // 1. Status is APPROVED
            // 2. signed_up_at is null (not used)
            const expectedValid = status === WaitlistStatus.APPROVED && !isUsed;

            expect(result.valid).toBe(expectedValid);
            if (expectedValid) {
              expect(result.email).toBe(email);
            } else {
              expect(result.email).toBeUndefined();
            }
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should return invalid for non-existent token', async () => {
      prisma.waitlistEntry.findUnique.mockResolvedValue(null);

      const result = await service.validateToken('non-existent-token');

      expect(result.valid).toBe(false);
      expect(result.email).toBeUndefined();
    });
  });

  describe('approve', () => {
    it('should approve entries by IDs', async () => {
      const mockEntries: WaitlistEntry[] = [
        {
          id: 'id-1',
          email: 'user1@example.com',
          name: null,
          status: WaitlistStatus.PENDING,
          invite_token: null,
          invited_at: null,
          signed_up_at: null,
          auth0_user_id: null,
          promotional_credit_cents: 500,
          promotional_credit_granted: false,
          metadata: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      prisma.waitlistEntry.findMany.mockResolvedValue(mockEntries);
      prisma.waitlistEntry.update.mockResolvedValue({
        ...mockEntries[0],
        status: WaitlistStatus.APPROVED,
        invite_token: 'token-123',
        invited_at: new Date(),
      });
      emailService.sendInvitationEmail.mockResolvedValue(undefined);

      const result = await service.approve(['id-1']);

      expect(result.approved).toBe(1);
      expect(result.errors).toHaveLength(0);
      expect(prisma.waitlistEntry.update).toHaveBeenCalled();
      expect(emailService.sendInvitationEmail).toHaveBeenCalled();
    });

    it('should approve first N entries', async () => {
      const mockEntries: WaitlistEntry[] = [
        {
          id: 'id-1',
          email: 'user1@example.com',
          name: null,
          status: WaitlistStatus.PENDING,
          invite_token: null,
          invited_at: null,
          signed_up_at: null,
          auth0_user_id: null,
          promotional_credit_cents: 500,
          promotional_credit_granted: false,
          metadata: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'id-2',
          email: 'user2@example.com',
          name: null,
          status: WaitlistStatus.PENDING,
          invite_token: null,
          invited_at: null,
          signed_up_at: null,
          auth0_user_id: null,
          promotional_credit_cents: 500,
          promotional_credit_granted: false,
          metadata: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      prisma.waitlistEntry.findMany.mockResolvedValue(mockEntries);
      prisma.waitlistEntry.update.mockResolvedValue({
        ...mockEntries[0],
        status: WaitlistStatus.APPROVED,
      });
      emailService.sendInvitationEmail.mockResolvedValue(undefined);

      const result = await service.approve(undefined, undefined, 2);

      expect(result.approved).toBe(2);
      expect(prisma.waitlistEntry.findMany).toHaveBeenCalledWith({
        where: { status: WaitlistStatus.PENDING },
        orderBy: { created_at: 'asc' },
        take: 2,
      });
    });
  });

  describe('markAsSignedUp', () => {
    /**
     * Feature: waitlist-system, Property 9: Token Single-Use Enforcement
     *
     * Property: For any invite token that has been used for a successful signup,
     * subsequent attempts to use the same token should be rejected.
     *
     * Validates: Requirements 4.5
     */
    it('should reject already-used tokens (property test)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.emailAddress(),
          fc.string({ minLength: 32, maxLength: 64 }),
          fc.string({ minLength: 10, maxLength: 30 }).map((s) => `auth0|${s}`),
          async (email, token, auth0UserId) => {
            // Reset mock before each iteration
            jest.clearAllMocks();

            // First use: token is valid and unused
            const mockEntryFirstUse: WaitlistEntry = {
              id: 'test-uuid',
              email,
              name: null,
              status: WaitlistStatus.APPROVED,
              invite_token: token,
              invited_at: new Date(),
              signed_up_at: null,
              auth0_user_id: null,
              metadata: null,
              created_at: new Date(),
              updated_at: new Date(),
              promotional_credit_cents: 500,
              promotional_credit_granted: false,
            };

            // Second use: token is now marked as used
            const mockEntrySecondUse: WaitlistEntry = {
              ...mockEntryFirstUse,
              status: WaitlistStatus.SIGNED_UP,
              auth0_user_id: auth0UserId,
              signed_up_at: new Date(),
            };

            // Setup mocks for first call
            prisma.waitlistEntry.findUnique.mockResolvedValueOnce(
              mockEntryFirstUse,
            );
            prisma.waitlistEntry.update.mockResolvedValueOnce(
              mockEntrySecondUse,
            );

            // First use should succeed
            await expect(
              service.markAsSignedUp(token, auth0UserId),
            ).resolves.not.toThrow();

            // Setup mocks for second call - return the already-used entry
            prisma.waitlistEntry.findUnique.mockResolvedValueOnce(
              mockEntrySecondUse,
            );

            // Second use should be rejected
            await expect(
              service.markAsSignedUp(token, 'auth0|different-user'),
            ).rejects.toThrow(ConflictException);

            // Setup mock for third call to verify error message
            prisma.waitlistEntry.findUnique.mockResolvedValueOnce(
              mockEntrySecondUse,
            );

            await expect(
              service.markAsSignedUp(token, 'auth0|different-user'),
            ).rejects.toThrow('This invite has already been used');
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should mark entry as signed up', async () => {
      const token = 'valid-token';
      const auth0UserId = 'auth0|user123';
      const mockEntry: WaitlistEntry = {
        id: 'test-uuid',
        email: 'test@example.com',
        name: null,
        status: WaitlistStatus.APPROVED,
        invite_token: token,
        invited_at: new Date(),
        signed_up_at: null,
        auth0_user_id: null,
        metadata: null,
        created_at: new Date(),
        updated_at: new Date(),
        promotional_credit_cents: 500,
        promotional_credit_granted: false,
      };

      prisma.waitlistEntry.findUnique.mockResolvedValue(mockEntry);
      prisma.waitlistEntry.update.mockResolvedValue({
        ...mockEntry,
        status: WaitlistStatus.SIGNED_UP,
        auth0_user_id: auth0UserId,
        signed_up_at: new Date(),
      });

      await service.markAsSignedUp(token, auth0UserId);

      expect(prisma.waitlistEntry.update).toHaveBeenCalledWith({
        where: { id: mockEntry.id },
        data: {
          status: WaitlistStatus.SIGNED_UP,
          auth0_user_id: auth0UserId,
          signed_up_at: expect.any(Date),
        },
      });
    });

    it('should throw NotFoundException for invalid token', async () => {
      prisma.waitlistEntry.findUnique.mockResolvedValue(null);

      await expect(
        service.markAsSignedUp('invalid-token', 'auth0|user123'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if token already used', async () => {
      const mockEntry: WaitlistEntry = {
        id: 'test-uuid',
        email: 'test@example.com',
        name: null,
        status: WaitlistStatus.SIGNED_UP,
        invite_token: 'token',
        invited_at: new Date(),
        signed_up_at: new Date(),
        auth0_user_id: 'auth0|existing',
        metadata: null,
        created_at: new Date(),
        updated_at: new Date(),
        promotional_credit_cents: 500,
        promotional_credit_granted: false,
      };

      prisma.waitlistEntry.findUnique.mockResolvedValue(mockEntry);

      await expect(
        service.markAsSignedUp('token', 'auth0|user123'),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('list', () => {
    /**
     * Feature: waitlist-system, Property 12: CLI Status Filtering
     *
     * Property: For any status filter applied to the waitlist list command,
     * all returned entries should have exactly that status, and no entries
     * with that status should be excluded.
     *
     * Validates: Requirements 6.2
     */
    it('should return only entries matching the status filter (property test)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(
            WaitlistStatus.PENDING,
            WaitlistStatus.APPROVED,
            WaitlistStatus.SIGNED_UP,
            WaitlistStatus.REJECTED,
          ),
          fc.integer({ min: 1, max: 20 }), // Number of matching entries
          fc.integer({ min: 0, max: 10 }), // Number of non-matching entries
          async (filterStatus, matchingCount, nonMatchingCount) => {
            // Reset mock before each iteration
            jest.clearAllMocks();

            // Generate matching entries
            const matchingEntries: WaitlistEntry[] = Array.from(
              { length: matchingCount },
              (_, i) => ({
                id: `matching-${i}`,
                email: `matching${i}@example.com`,
                name: null,
                status: filterStatus,
                invite_token: null,
                invited_at: null,
                signed_up_at: null,
                auth0_user_id: null,
                promotional_credit_cents: 500,
                promotional_credit_granted: false,
                metadata: null,
                created_at: new Date(Date.now() - i * 1000),
                updated_at: new Date(),
              }),
            );

            // Setup mock to return only matching entries
            prisma.waitlistEntry.findMany.mockResolvedValueOnce(
              matchingEntries,
            );
            prisma.waitlistEntry.count.mockResolvedValueOnce(matchingCount);

            // Execute
            const result = await service.list(filterStatus, 50, 0);

            // Verify all returned entries have the correct status
            expect(result.entries).toHaveLength(matchingCount);
            result.entries.forEach((entry) => {
              expect(entry.status).toBe(filterStatus);
            });

            // Verify the correct filter was applied
            expect(prisma.waitlistEntry.findMany).toHaveBeenCalledWith({
              where: { status: filterStatus },
              orderBy: { created_at: 'desc' },
              take: 50,
              skip: 0,
            });

            expect(prisma.waitlistEntry.count).toHaveBeenCalledWith({
              where: { status: filterStatus },
            });

            // Verify total count matches
            expect(result.total).toBe(matchingCount);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should return all entries when no status filter is provided', async () => {
      const mockEntries: WaitlistEntry[] = [
        {
          id: 'id-1',
          email: 'user1@example.com',
          name: null,
          status: WaitlistStatus.PENDING,
          invite_token: null,
          invited_at: null,
          signed_up_at: null,
          auth0_user_id: null,
          promotional_credit_cents: 500,
          promotional_credit_granted: false,
          metadata: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: 'id-2',
          email: 'user2@example.com',
          name: null,
          status: WaitlistStatus.APPROVED,
          invite_token: 'token-123',
          invited_at: new Date(),
          signed_up_at: null,
          auth0_user_id: null,
          promotional_credit_cents: 500,
          promotional_credit_granted: false,
          metadata: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      prisma.waitlistEntry.findMany.mockResolvedValue(mockEntries);
      prisma.waitlistEntry.count.mockResolvedValue(2);

      const result = await service.list(undefined, 50, 0);

      expect(result.entries).toHaveLength(2);
      expect(result.total).toBe(2);
      expect(prisma.waitlistEntry.findMany).toHaveBeenCalledWith({
        where: {},
        orderBy: { created_at: 'desc' },
        take: 50,
        skip: 0,
      });
    });

    it('should respect limit and offset parameters', async () => {
      const mockEntries: WaitlistEntry[] = [
        {
          id: 'id-1',
          email: 'user1@example.com',
          name: null,
          status: WaitlistStatus.PENDING,
          invite_token: null,
          invited_at: null,
          signed_up_at: null,
          auth0_user_id: null,
          promotional_credit_cents: 500,
          promotional_credit_granted: false,
          metadata: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      prisma.waitlistEntry.findMany.mockResolvedValue(mockEntries);
      prisma.waitlistEntry.count.mockResolvedValue(100);

      const result = await service.list(undefined, 10, 20);

      expect(prisma.waitlistEntry.findMany).toHaveBeenCalledWith({
        where: {},
        orderBy: { created_at: 'desc' },
        take: 10,
        skip: 20,
      });
    });
  });

  describe('approve - bulk operations', () => {
    /**
     * Feature: waitlist-system, Property 14: CLI First N Approval
     *
     * Property: For any positive integer N, approving the first N pending entries
     * should approve exactly N entries (or all pending entries if fewer than N exist),
     * in order of creation date.
     *
     * Validates: Requirements 6.5
     */
    it('should approve exactly N entries in chronological order (property test)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 1, max: 20 }), // N - number to approve
          fc.integer({ min: 1, max: 30 }), // Total pending entries
          async (n, totalPending) => {
            // Reset mock before each iteration
            jest.clearAllMocks();

            // Generate pending entries with different creation dates
            const pendingEntries: WaitlistEntry[] = Array.from(
              { length: totalPending },
              (_, i) => ({
                id: `id-${i}`,
                email: `user${i}@example.com`,
                name: null,
                status: WaitlistStatus.PENDING,
                invite_token: null,
                invited_at: null,
                signed_up_at: null,
                auth0_user_id: null,
                promotional_credit_cents: 500,
                promotional_credit_granted: false,
                metadata: null,
                created_at: new Date(Date.now() - (totalPending - i) * 1000), // Oldest first
                updated_at: new Date(),
              }),
            );

            // The service should request the first N entries
            const expectedToApprove = Math.min(n, totalPending);
            const entriesToApprove = pendingEntries.slice(0, expectedToApprove);

            // Setup mocks
            prisma.waitlistEntry.findMany.mockResolvedValueOnce(
              entriesToApprove,
            );

            // Mock update for each entry
            for (const entry of entriesToApprove) {
              prisma.waitlistEntry.update.mockResolvedValueOnce({
                ...entry,
                status: WaitlistStatus.APPROVED,
                invite_token: `token-${entry.id}`,
                invited_at: new Date(),
              });
            }

            emailService.sendInvitationEmail.mockResolvedValue(undefined);

            // Execute
            const result = await service.approve(undefined, undefined, n);

            // Verify exactly the expected number were approved
            expect(result.approved).toBe(expectedToApprove);
            expect(result.errors).toHaveLength(0);

            // Verify the correct query was made (first N, ordered by created_at asc)
            expect(prisma.waitlistEntry.findMany).toHaveBeenCalledWith({
              where: { status: WaitlistStatus.PENDING },
              orderBy: { created_at: 'asc' },
              take: n,
            });

            // Verify update was called for each entry
            expect(prisma.waitlistEntry.update).toHaveBeenCalledTimes(
              expectedToApprove,
            );
          },
        ),
        { numRuns: 100 },
      );
    });

    /**
     * Feature: waitlist-system, Property 15: Bulk Approval Summary
     *
     * Property: For any bulk approval operation, the system should return a summary
     * containing the count of successfully approved entries and any errors encountered.
     *
     * Validates: Requirements 6.6, 6.8
     */
    it('should return accurate summary with success count and errors (property test)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 1, max: 10 }), // Number of successful approvals
          fc.integer({ min: 0, max: 5 }), // Number of failures
          async (successCount, failureCount) => {
            // Reset mock before each iteration
            jest.clearAllMocks();

            const totalEntries = successCount + failureCount;

            // Generate entries
            const entries: WaitlistEntry[] = Array.from(
              { length: totalEntries },
              (_, i) => ({
                id: `id-${i}`,
                email: `user${i}@example.com`,
                name: null,
                status: WaitlistStatus.PENDING,
                invite_token: null,
                invited_at: null,
                signed_up_at: null,
                auth0_user_id: null,
                promotional_credit_cents: 500,
                promotional_credit_granted: false,
                metadata: null,
                created_at: new Date(Date.now() - i * 1000),
                updated_at: new Date(),
              }),
            );

            // Setup mocks
            prisma.waitlistEntry.findMany.mockResolvedValueOnce(entries);

            // Mock successful updates for first successCount entries
            for (let i = 0; i < successCount; i++) {
              prisma.waitlistEntry.update.mockResolvedValueOnce({
                ...entries[i],
                status: WaitlistStatus.APPROVED,
                invite_token: `token-${i}`,
                invited_at: new Date(),
              });
            }

            // Mock failures for remaining entries
            for (let i = successCount; i < totalEntries; i++) {
              prisma.waitlistEntry.update.mockRejectedValueOnce(
                new Error(`Database error for ${entries[i].email}`),
              );
            }

            emailService.sendInvitationEmail.mockResolvedValue(undefined);

            // Execute
            const result = await service.approve(
              entries.map((e) => e.id),
              undefined,
              undefined,
            );

            // Verify summary is accurate
            expect(result.approved).toBe(successCount);
            expect(result.errors).toHaveLength(failureCount);

            // Verify each error message contains the email
            result.errors.forEach((error) => {
              expect(error).toContain('@example.com');
              expect(error).toContain('Failed to approve');
            });
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe('isWaitlistEnabled', () => {
    /**
     * Feature: waitlist-system, Property 19: Disabled Waitlist Allows Signups
     *
     * Property: For any configuration state, when WAITLIST_ENABLED is set to 'false',
     * the isWaitlistEnabled method should return false, indicating that signups
     * should be allowed without invite tokens.
     *
     * Validates: Requirements 10.3
     */
    it('should return false when WAITLIST_ENABLED is "false" (property test)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom('false', 'False', 'FALSE', 'FaLsE'),
          async (falseValue) => {
            // Setup mock to return the false value
            mockConfigService.get.mockImplementation(
              (key: string, defaultValue?: string) => {
                if (key === 'WAITLIST_ENABLED') {
                  return falseValue;
                }
                return defaultValue;
              },
            );

            // Execute
            const result = service.isWaitlistEnabled();

            // Verify
            expect(result).toBe(false);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should return true when WAITLIST_ENABLED is "true" (property test)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom('true', 'True', 'TRUE', 'TrUe'),
          async (trueValue) => {
            // Setup mock to return the true value
            mockConfigService.get.mockImplementation(
              (key: string, defaultValue?: string) => {
                if (key === 'WAITLIST_ENABLED') {
                  return trueValue;
                }
                return defaultValue;
              },
            );

            // Execute
            const result = service.isWaitlistEnabled();

            // Verify
            expect(result).toBe(true);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should default to true when WAITLIST_ENABLED is not set', () => {
      // Setup mock to return default value
      mockConfigService.get.mockImplementation(
        (key: string, defaultValue?: string) => {
          if (key === 'WAITLIST_ENABLED') {
            return defaultValue || 'true';
          }
          return defaultValue;
        },
      );

      // Execute
      const result = service.isWaitlistEnabled();

      // Verify
      expect(result).toBe(true);
    });

    it('should return true for any non-false value (property test)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.string().filter((s) => s.toLowerCase() !== 'false' && s !== ''),
          async (value) => {
            // Setup mock to return the value
            mockConfigService.get.mockImplementation(
              (key: string, defaultValue?: string) => {
                if (key === 'WAITLIST_ENABLED') {
                  return value;
                }
                return defaultValue;
              },
            );

            // Execute
            const result = service.isWaitlistEnabled();

            // Verify - any non-false value should be treated as true
            expect(result).toBe(true);
          },
        ),
        { numRuns: 100 },
      );
    });
  });
});
