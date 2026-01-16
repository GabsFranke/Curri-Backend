import { Test, TestingModule } from '@nestjs/testing';
import { WaitlistController } from './waitlist.controller';
import { WaitlistService } from './waitlist.service';
import { LoggerService } from '../logger/logger.service';
import { ConfigService } from '@nestjs/config';
import { Auth0ManagementService } from '../auth/auth0-management.service';
import {
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { WaitlistStatus } from '@prisma/client';

describe('WaitlistController', () => {
  let controller: WaitlistController;
  let service: WaitlistService;
  let logger: LoggerService;

  const mockWaitlistService = {
    create: jest.fn(),
    validateToken: jest.fn(),
    markAsSignedUp: jest.fn(),
    list: jest.fn(),
    approve: jest.fn(),
    getStats: jest.fn(),
  };

  const mockLoggerService = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
    setContext: jest.fn(),
    setPath: jest.fn(),
  };

  const mockConfigService = {
    get: jest.fn((key: string) => {
      const config: Record<string, string> = {
        API_KEY: 'test-api-key',
      };
      return config[key];
    }),
  };

  const mockAuth0ManagementService = {
    createUser: jest.fn(),
    sendPasswordSetupEmail: jest.fn(),
    getUserByEmail: jest.fn(),
    updateUser: jest.fn(),
    deleteUser: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WaitlistController],
      providers: [
        { provide: WaitlistService, useValue: mockWaitlistService },
        { provide: LoggerService, useValue: mockLoggerService },
        { provide: ConfigService, useValue: mockConfigService },
        {
          provide: Auth0ManagementService,
          useValue: mockAuth0ManagementService,
        },
      ],
    })
      .overrideGuard('ApiKeyGuard')
      .useValue({ canActivate: jest.fn(() => true) })
      .compile();

    controller = module.get<WaitlistController>(WaitlistController);
    service = module.get<WaitlistService>(WaitlistService);
    logger = module.get<LoggerService>(LoggerService);

    // Clear all mocks before each test
    jest.clearAllMocks();
  });

  describe('submitToWaitlist', () => {
    const createDto = {
      email: 'test@example.com',
      name: 'Test User',
    };

    it('should successfully create a waitlist entry', async () => {
      const mockEntry = {
        id: '123e4567-e89b-12d3-a456-426614174000',
        email: createDto.email,
        name: createDto.name,
        status: WaitlistStatus.PENDING,
        invite_token: null,
        invited_at: null,
        signed_up_at: null,
        auth0_user_id: null,
        metadata: null,
        created_at: new Date(),
        updated_at: new Date(),
      };

      mockWaitlistService.create.mockResolvedValue(mockEntry);

      const result = await controller.submitToWaitlist(createDto);

      expect(result).toEqual({
        id: mockEntry.id,
        message:
          'Successfully added to waitlist. Check your email for confirmation.',
      });
      expect(service.create).toHaveBeenCalledWith(createDto);
      expect(logger.log).toHaveBeenCalled();
    });

    it('should throw ConflictException for duplicate email', async () => {
      mockWaitlistService.create.mockRejectedValue(
        new ConflictException('This email is already on the waitlist'),
      );

      await expect(controller.submitToWaitlist(createDto)).rejects.toThrow(
        ConflictException,
      );
      expect(service.create).toHaveBeenCalledWith(createDto);
      expect(logger.warn).toHaveBeenCalled();
    });

    it('should handle and rethrow other errors', async () => {
      const error = new Error('Database error');
      mockWaitlistService.create.mockRejectedValue(error);

      await expect(controller.submitToWaitlist(createDto)).rejects.toThrow(
        error,
      );
      expect(service.create).toHaveBeenCalledWith(createDto);
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('validateToken', () => {
    const validToken = 'valid-token-123';

    it('should return valid result for valid token', async () => {
      const mockResult = {
        valid: true,
        email: 'test@example.com',
      };

      mockWaitlistService.validateToken.mockResolvedValue(mockResult);

      const result = await controller.validateToken(validToken);

      expect(result).toEqual(mockResult);
      expect(service.validateToken).toHaveBeenCalledWith(validToken);
      expect(logger.log).toHaveBeenCalled();
    });

    it('should return invalid result for invalid token', async () => {
      const mockResult = {
        valid: false,
      };

      mockWaitlistService.validateToken.mockResolvedValue(mockResult);

      const result = await controller.validateToken('invalid-token');

      expect(result).toEqual(mockResult);
      expect(service.validateToken).toHaveBeenCalledWith('invalid-token');
    });

    it('should throw BadRequestException for empty token', async () => {
      await expect(controller.validateToken('')).rejects.toThrow(
        BadRequestException,
      );
      expect(service.validateToken).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalled();
    });

    it('should handle service errors', async () => {
      const error = new Error('Service error');
      mockWaitlistService.validateToken.mockRejectedValue(error);

      await expect(controller.validateToken(validToken)).rejects.toThrow(error);
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('completeSignup', () => {
    const validToken = 'valid-token-123';
    const auth0UserId = 'auth0|123456';

    it('should successfully mark token as used', async () => {
      mockWaitlistService.markAsSignedUp.mockResolvedValue(undefined);

      const result = await controller.completeSignup(validToken, auth0UserId);

      expect(result).toEqual({ success: true });
      expect(service.markAsSignedUp).toHaveBeenCalledWith(
        validToken,
        auth0UserId,
      );
      expect(logger.log).toHaveBeenCalled();
    });

    it('should throw BadRequestException for empty token', async () => {
      await expect(controller.completeSignup('', auth0UserId)).rejects.toThrow(
        BadRequestException,
      );
      expect(service.markAsSignedUp).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException for empty auth0_user_id', async () => {
      await expect(controller.completeSignup(validToken, '')).rejects.toThrow(
        BadRequestException,
      );
      expect(service.markAsSignedUp).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException for invalid token', async () => {
      mockWaitlistService.markAsSignedUp.mockRejectedValue(
        new NotFoundException('Invalid invite token'),
      );

      await expect(
        controller.completeSignup(validToken, auth0UserId),
      ).rejects.toThrow(NotFoundException);
      expect(logger.warn).toHaveBeenCalled();
    });

    it('should throw ConflictException for already used token', async () => {
      mockWaitlistService.markAsSignedUp.mockRejectedValue(
        new ConflictException('This invite has already been used'),
      );

      await expect(
        controller.completeSignup(validToken, auth0UserId),
      ).rejects.toThrow(ConflictException);
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('listEntries', () => {
    it('should return list of entries with default pagination', async () => {
      const mockResult = {
        entries: [
          {
            id: '1',
            email: 'test1@example.com',
            name: 'Test 1',
            status: WaitlistStatus.PENDING,
            invite_token: null,
            invited_at: null,
            signed_up_at: null,
            auth0_user_id: null,
            metadata: null,
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
        total: 1,
      };

      mockWaitlistService.list.mockResolvedValue(mockResult);

      const result = await controller.listEntries();

      expect(result).toEqual(mockResult);
      expect(service.list).toHaveBeenCalledWith(undefined, 50, 0);
      expect(logger.log).toHaveBeenCalled();
    });

    it('should filter by status', async () => {
      const mockResult = {
        entries: [],
        total: 0,
      };

      mockWaitlistService.list.mockResolvedValue(mockResult);

      await controller.listEntries(WaitlistStatus.APPROVED);

      expect(service.list).toHaveBeenCalledWith(WaitlistStatus.APPROVED, 50, 0);
    });

    it('should use custom pagination parameters', async () => {
      const mockResult = {
        entries: [],
        total: 0,
      };

      mockWaitlistService.list.mockResolvedValue(mockResult);

      await controller.listEntries(undefined, 100, 20);

      expect(service.list).toHaveBeenCalledWith(undefined, 100, 20);
    });
  });

  describe('approveEntries', () => {
    it('should approve entries by IDs', async () => {
      const approveDto = {
        ids: ['id1', 'id2'],
      };

      const mockResult = {
        approved: 2,
        errors: [],
      };

      mockWaitlistService.approve.mockResolvedValue(mockResult);

      const result = await controller.approveEntries(approveDto);

      expect(result).toEqual({
        approved: 2,
        invited: 2,
        errors: [],
      });
      expect(service.approve).toHaveBeenCalledWith(
        approveDto.ids,
        undefined,
        undefined,
      );
    });

    it('should approve entries by emails', async () => {
      const approveDto = {
        emails: ['test1@example.com', 'test2@example.com'],
      };

      const mockResult = {
        approved: 2,
        errors: [],
      };

      mockWaitlistService.approve.mockResolvedValue(mockResult);

      const result = await controller.approveEntries(approveDto);

      expect(result).toEqual({
        approved: 2,
        invited: 2,
        errors: [],
      });
      expect(service.approve).toHaveBeenCalledWith(
        undefined,
        approveDto.emails,
        undefined,
      );
    });

    it('should approve first N entries', async () => {
      const approveDto = {
        first: 10,
      };

      const mockResult = {
        approved: 10,
        errors: [],
      };

      mockWaitlistService.approve.mockResolvedValue(mockResult);

      const result = await controller.approveEntries(approveDto);

      expect(result).toEqual({
        approved: 10,
        invited: 10,
        errors: [],
      });
      expect(service.approve).toHaveBeenCalledWith(
        undefined,
        undefined,
        approveDto.first,
      );
    });

    it('should throw BadRequestException when no parameters provided', async () => {
      const approveDto = {};

      await expect(controller.approveEntries(approveDto)).rejects.toThrow(
        BadRequestException,
      );
      expect(service.approve).not.toHaveBeenCalled();
    });

    it('should return errors for failed approvals', async () => {
      const approveDto = {
        first: 5,
      };

      const mockResult = {
        approved: 3,
        errors: [
          'Failed to approve test1@example.com',
          'Failed to approve test2@example.com',
        ],
      };

      mockWaitlistService.approve.mockResolvedValue(mockResult);

      const result = await controller.approveEntries(approveDto);

      expect(result).toEqual({
        approved: 3,
        invited: 3,
        errors: mockResult.errors,
      });
    });
  });

  describe('getStats', () => {
    it('should return waitlist statistics', async () => {
      const mockStats = {
        pending: 10,
        approved: 5,
        signed_up: 3,
        total: 18,
      };

      mockWaitlistService.getStats.mockResolvedValue(mockStats);

      const result = await controller.getStats();

      expect(result).toEqual(mockStats);
      expect(service.getStats).toHaveBeenCalled();
      expect(logger.log).toHaveBeenCalled();
    });

    it('should handle service errors', async () => {
      const error = new Error('Database error');
      mockWaitlistService.getStats.mockRejectedValue(error);

      await expect(controller.getStats()).rejects.toThrow(error);
      expect(logger.error).toHaveBeenCalled();
    });
  });
});
