import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from './database/prisma.service';
import { LoggerService } from './logger/logger.service';

// Mocks for AppService dependencies
const mockConfigService = {
  get: jest.fn((key: string) => {
    if (key === 'llm') {
      return {
        availableProviders: ['openai'],
        providers: {
          openai: {
            apiKey: 'test-key',
            models: {
              fast: 'gpt-4o-mini',
              quality: 'gpt-4-turbo',
            },
          },
        },
        costs: {
          openai: {
            'gpt-4-turbo': {
              promptTokensPerDollar: 100000,
              completionTokensPerDollar: 50000,
            },
          },
        },
      };
    }
    if (key === 'app.port') {
      return 3001;
    }
    return null;
  }),
};

const mockPrismaService = {
  // Mock Prisma methods if AppService were to use them directly in getHello or constructor logic tested by controller
};

describe('AppController', () => {
  let appController: AppController;
  // No need to get appService instance directly if only testing controller's interaction with it.
  // let appService: AppService;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService, // The actual AppService
        { provide: ConfigService, useValue: mockConfigService }, // Mock for AppService's dependency
        { provide: PrismaService, useValue: mockPrismaService }, // Mock for AppService's dependency
        // Provide a mock logger for AppService if its logs are not part of the test
        {
          provide: LoggerService, // This mock will be used by AppService if it injects LoggerService directly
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

    appController = app.get<AppController>(AppController);
    // appService = app.get<AppService>(AppService); // Not strictly needed for this controller test
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      // We can also spy on appService.getHello if we want to ensure the controller calls it
      // const getHelloSpy = jest.spyOn(appService, 'getHello');
      expect(appController.getHello()).toBe('Hello World!');
      // expect(getHelloSpy).toHaveBeenCalled();
    });
  });
});
