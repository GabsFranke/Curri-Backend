import { Test, TestingModule } from '@nestjs/testing';
import { AppService } from './app.service';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from './database/prisma.service';
import { LoggerService } from './logger/logger.service';

// Mocks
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
  // Mock any Prisma methods that might be called by AppService if necessary
  // For now, AppService constructor logs, but doesn't deeply use Prisma methods that need results.
};

describe('AppService', () => {
  let service: AppService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AppService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: PrismaService, useValue: mockPrismaService },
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

    service = module.get<AppService>(AppService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getHello', () => {
    it('should return "Hello World!"', () => {
      expect(service.getHello()).toBe('Hello World!');
    });
  });
});
