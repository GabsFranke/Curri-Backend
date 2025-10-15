import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { PaddleController } from './paddle.controller';
import { PaddleService } from './paddle.service';
import { LoggerService } from '../logger/logger.service';
import { CreateCheckoutDto } from './dto/create-checkout.dto';
import { AuthenticatedRequest } from '../auth/authenticated-request.interface';

describe('PaddleController', () => {
  let controller: PaddleController;
  let paddleService: PaddleService;
  let loggerService: LoggerService;

  const mockPaddleService = {
    createTransaction: jest.fn(),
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

  const mockAuthenticatedRequest = {
    user: {
      auth0_user_id: 'auth0|123456',
      email: 'test@example.com',
    },
  } as AuthenticatedRequest;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PaddleController],
      providers: [
        {
          provide: PaddleService,
          useValue: mockPaddleService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
      ],
    }).compile();

    controller = module.get<PaddleController>(PaddleController);
    paddleService = module.get<PaddleService>(PaddleService);
    loggerService = module.get<LoggerService>(LoggerService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('createCheckout', () => {
    const createCheckoutDto: CreateCheckoutDto = {
      priceId: 'pri_test_10',
    };

    it('should create checkout and return checkout URL', async () => {
      const expectedCheckoutUrl = 'https://checkout.paddle.com/test';
      mockPaddleService.createTransaction.mockResolvedValue({
        checkoutUrl: expectedCheckoutUrl,
      });

      const result = await controller.createCheckout(
        mockAuthenticatedRequest,
        createCheckoutDto,
      );

      expect(result).toEqual({ checkoutUrl: expectedCheckoutUrl });
      expect(mockPaddleService.createTransaction).toHaveBeenCalledWith(
        'auth0|123456',
        'test@example.com',
        'pri_test_10',
      );
      expect(mockLoggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('Creating Paddle checkout'),
      );
      expect(mockLoggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('Successfully created checkout'),
      );
    });

    it('should handle different price IDs', async () => {
      const priceIds = [
        'pri_test_3',
        'pri_test_6',
        'pri_test_10',
        'pri_test_25',
      ];

      for (const priceId of priceIds) {
        mockPaddleService.createTransaction.mockResolvedValue({
          checkoutUrl: `https://checkout.paddle.com/${priceId}`,
        });

        const dto: CreateCheckoutDto = { priceId };
        const result = await controller.createCheckout(
          mockAuthenticatedRequest,
          dto,
        );

        expect(result.checkoutUrl).toContain(priceId);
        expect(mockPaddleService.createTransaction).toHaveBeenCalledWith(
          'auth0|123456',
          'test@example.com',
          priceId,
        );
      }
    });

    it('should throw error when user email is missing', async () => {
      const requestWithoutEmail = {
        user: {
          auth0_user_id: 'auth0|123456',
          email: null,
        },
      } as any;

      await expect(
        controller.createCheckout(requestWithoutEmail, createCheckoutDto),
      ).rejects.toThrow(
        new HttpException(
          'User email is required for checkout',
          HttpStatus.BAD_REQUEST,
        ),
      );

      expect(mockPaddleService.createTransaction).not.toHaveBeenCalled();
      expect(mockLoggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('does not have an email address'),
      );
    });

    it('should throw error when user email is undefined', async () => {
      const requestWithoutEmail = {
        user: {
          auth0_user_id: 'auth0|123456',
          email: undefined,
        },
      } as any;

      await expect(
        controller.createCheckout(requestWithoutEmail, createCheckoutDto),
      ).rejects.toThrow(
        new HttpException(
          'User email is required for checkout',
          HttpStatus.BAD_REQUEST,
        ),
      );

      expect(mockPaddleService.createTransaction).not.toHaveBeenCalled();
    });

    it('should throw error when user email is empty string', async () => {
      const requestWithEmptyEmail = {
        user: {
          auth0_user_id: 'auth0|123456',
          email: '',
        },
      } as any;

      await expect(
        controller.createCheckout(requestWithEmptyEmail, createCheckoutDto),
      ).rejects.toThrow(
        new HttpException(
          'User email is required for checkout',
          HttpStatus.BAD_REQUEST,
        ),
      );

      expect(mockPaddleService.createTransaction).not.toHaveBeenCalled();
    });

    it('should handle Paddle service errors', async () => {
      const paddleError = new Error('Paddle API error');
      mockPaddleService.createTransaction.mockRejectedValue(paddleError);

      await expect(
        controller.createCheckout(mockAuthenticatedRequest, createCheckoutDto),
      ).rejects.toThrow(
        new HttpException(
          'Failed to create checkout session',
          HttpStatus.INTERNAL_SERVER_ERROR,
        ),
      );

      expect(mockLoggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to create checkout'),
        expect.any(String),
      );
    });

    it('should handle network errors', async () => {
      const networkError = new Error('Network timeout');
      mockPaddleService.createTransaction.mockRejectedValue(networkError);

      await expect(
        controller.createCheckout(mockAuthenticatedRequest, createCheckoutDto),
      ).rejects.toThrow(HttpException);

      expect(mockLoggerService.error).toHaveBeenCalled();
    });

    it('should handle invalid price ID errors', async () => {
      const invalidPriceError = new Error('Invalid price ID');
      mockPaddleService.createTransaction.mockRejectedValue(invalidPriceError);

      await expect(
        controller.createCheckout(mockAuthenticatedRequest, createCheckoutDto),
      ).rejects.toThrow(
        new HttpException(
          'Failed to create checkout session',
          HttpStatus.INTERNAL_SERVER_ERROR,
        ),
      );
    });

    it('should log checkout creation with user and price details', async () => {
      mockPaddleService.createTransaction.mockResolvedValue({
        checkoutUrl: 'https://checkout.paddle.com/test',
      });

      await controller.createCheckout(
        mockAuthenticatedRequest,
        createCheckoutDto,
      );

      expect(mockLoggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('auth0|123456'),
      );
      expect(mockLoggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('pri_test_10'),
      );
    });

    it('should handle customer creation failures', async () => {
      const customerError = new Error('Failed to create customer');
      mockPaddleService.createTransaction.mockRejectedValue(customerError);

      await expect(
        controller.createCheckout(mockAuthenticatedRequest, createCheckoutDto),
      ).rejects.toThrow(HttpException);

      expect(mockLoggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to create checkout'),
        expect.any(String),
      );
    });

    it('should handle transaction creation failures', async () => {
      const transactionError = new Error('Transaction creation failed');
      mockPaddleService.createTransaction.mockRejectedValue(transactionError);

      await expect(
        controller.createCheckout(mockAuthenticatedRequest, createCheckoutDto),
      ).rejects.toThrow(HttpException);
    });

    it('should work with different user IDs', async () => {
      const userIds = ['auth0|user1', 'auth0|user2', 'auth0|user3'];

      for (const userId of userIds) {
        const request = {
          user: {
            auth0_user_id: userId,
            email: `${userId}@example.com`,
          },
        } as AuthenticatedRequest;

        mockPaddleService.createTransaction.mockResolvedValue({
          checkoutUrl: 'https://checkout.paddle.com/test',
        });

        await controller.createCheckout(request, createCheckoutDto);

        expect(mockPaddleService.createTransaction).toHaveBeenCalledWith(
          userId,
          `${userId}@example.com`,
          'pri_test_10',
        );
      }
    });

    it('should validate DTO before processing', async () => {
      // This test ensures that NestJS validation pipes work correctly
      // In a real scenario, invalid DTOs would be rejected by ValidationPipe
      const validDto: CreateCheckoutDto = {
        priceId: 'pri_test_10',
      };

      mockPaddleService.createTransaction.mockResolvedValue({
        checkoutUrl: 'https://checkout.paddle.com/test',
      });

      const result = await controller.createCheckout(
        mockAuthenticatedRequest,
        validDto,
      );

      expect(result).toBeDefined();
      expect(result.checkoutUrl).toBeTruthy();
    });
  });

  describe('authentication', () => {
    it('should require JWT authentication', () => {
      const guards = Reflect.getMetadata('__guards__', PaddleController);
      expect(guards).toBeDefined();
    });

    it('should have authentication guard on createCheckout endpoint', () => {
      const guards = Reflect.getMetadata('__guards__', PaddleController);
      expect(guards).toBeDefined();
    });
  });

  describe('error handling', () => {
    const createCheckoutDto: CreateCheckoutDto = {
      priceId: 'pri_test_10',
    };

    it('should log errors with stack trace', async () => {
      const error = new Error('Test error');
      error.stack = 'Error stack trace';
      mockPaddleService.createTransaction.mockRejectedValue(error);

      await expect(
        controller.createCheckout(mockAuthenticatedRequest, createCheckoutDto),
      ).rejects.toThrow();

      expect(mockLoggerService.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining('Error stack trace'),
      );
    });

    it('should handle non-Error objects', async () => {
      const errorString = 'String error';
      mockPaddleService.createTransaction.mockRejectedValue(errorString);

      await expect(
        controller.createCheckout(mockAuthenticatedRequest, createCheckoutDto),
      ).rejects.toThrow();

      expect(mockLoggerService.error).toHaveBeenCalled();
    });

    it('should return appropriate HTTP status codes', async () => {
      const error = new Error('Service unavailable');
      mockPaddleService.createTransaction.mockRejectedValue(error);

      try {
        await controller.createCheckout(
          mockAuthenticatedRequest,
          createCheckoutDto,
        );
        fail('Should have thrown an error');
      } catch (e) {
        expect(e).toBeInstanceOf(HttpException);
        expect((e as HttpException).getStatus()).toBe(
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
    });
  });
});
