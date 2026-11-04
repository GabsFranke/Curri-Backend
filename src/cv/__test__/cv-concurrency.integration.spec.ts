import { Test, TestingModule } from '@nestjs/testing';
import { CvService } from '../cv.service';
import { LoggerService } from '../../logger/logger.service';
import { CvOperationQueueService } from '../../agent/services/cv-operation-queue.service';
import type { StorageService } from '../../storage/storage.service.interface';
import { STORAGE_SERVICE } from '../../storage/storage.service.interface';
import { PdfGenerationService } from '../pdf-generation.service';
import { TemplatesService } from '../templates.service';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { StyleGenerationService } from '../style-generation.service';
import { HandlebarsService } from '../handlebars.service';
import { ThumbnailGenerationService } from '../thumbnail-generation.service';
import { ThumbnailDebounceService } from '../thumbnail-debounce.service';
import { UserPhotoService } from '../user-photo.service';

const mockStorageService: StorageService = {
  upload: jest.fn(),
  getDownloadUrl: jest.fn(),
  delete: jest.fn(),
  read: jest.fn(),
  listFiles: jest.fn().mockResolvedValue([]),
  copy: jest.fn(),
  getPathFromUrl: jest.fn((url: string) => url.split('/').slice(4).join('/')), // Mock parsing
  getPublicUrl: jest.fn().mockResolvedValue('https://example.com/mock-url'),
  getCacheableUrl: jest.fn().mockResolvedValue('https://example.com/mock-url'),
};

const mockConfigService: ConfigService = {
  get: jest.fn((key: string) => {
    if (key === 'PUPPETEER_EXECUTABLE_PATH') {
      return undefined; // Or a mock path if needed
    }
    return undefined;
  }),
} as unknown as ConfigService;

const mockPrismaService: PrismaService = {
  cvMetadata: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  template: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
  },
  $transaction: jest.fn(),
} as unknown as PrismaService;

const mockLoggerService: LoggerService = {
  log: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
  setContext: jest.fn(),
  setPath: jest.fn(),
} as unknown as LoggerService;

const mockPdfGenerationService: PdfGenerationService = {
  generatePdf: jest.fn(),
  configService: mockConfigService, // Provide the mock config service
  logger: mockLoggerService, // Provide the mock logger
} as unknown as PdfGenerationService;

const mockTemplatesService: TemplatesService = {
  getTemplateById: jest.fn(),
  getAvailableTemplates: jest.fn(),
  prisma: mockPrismaService, // Provide the mock prisma service
  logger: mockLoggerService, // Provide the mock logger
} as unknown as TemplatesService;

describe('CV Concurrency Integration Tests', () => {
  let cvOperationQueue: CvOperationQueueService;
  let module: TestingModule;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      providers: [
        CvService,
        CvOperationQueueService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: STORAGE_SERVICE, // Use the imported STORAGE_SERVICE token
          useValue: mockStorageService,
        },
        {
          provide: PdfGenerationService,
          useValue: mockPdfGenerationService,
        },
        {
          provide: TemplatesService,
          useValue: mockTemplatesService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
        {
          provide: StyleGenerationService,
          useValue: {
            generateCssFromVariables: jest.fn().mockReturnValue(''),
          },
        },
        {
          provide: HandlebarsService,
          useValue: {
            compile: jest.fn().mockImplementation((html: string) => html),
          },
        },
        {
          provide: ThumbnailGenerationService,
          useValue: {
            generateThumbnail: jest.fn(),
            deleteThumbnail: jest.fn(),
          },
        },
        {
          provide: ThumbnailDebounceService,
          useValue: {
            debounceThumbnailGeneration: jest.fn(),
          },
        },
        {
          provide: UserPhotoService,
          useValue: { dataUriFor: jest.fn().mockResolvedValue(null) },
        },
      ],
    }).compile();

    module.get<CvService>(CvService);
    cvOperationQueue = module.get<CvOperationQueueService>(
      CvOperationQueueService,
    );
  });

  afterAll(async () => {
    if (module) {
      await module.close();
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    cvOperationQueue.clearAllQueues();
  });

  describe('Queue Service', () => {
    it('should process operations sequentially for the same CV', async () => {
      const cvId = 'test-cv-queue';
      const executionOrder: number[] = [];

      const operation1 = async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        executionOrder.push(1);
        return 'result1';
      };

      const operation2 = async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        executionOrder.push(2);
        return 'result2';
      };

      const operation3 = () => {
        executionOrder.push(3);
        return Promise.resolve('result3');
      };

      // Queue operations
      const promises = [
        cvOperationQueue.queueOperation(cvId, 'op1', operation1),
        cvOperationQueue.queueOperation(cvId, 'op2', operation2),
        cvOperationQueue.queueOperation(cvId, 'op3', operation3),
      ];

      const results = await Promise.all(promises);

      // Verify results
      expect(results).toEqual(['result1', 'result2', 'result3']);

      // Verify sequential execution (despite operation2 having shorter delay)
      expect(executionOrder).toEqual([1, 2, 3]);
    });

    it('should process operations in parallel for different CVs', async () => {
      const cvId1 = 'test-cv-1';
      const cvId2 = 'test-cv-2';
      const startTime = Date.now();
      const executionTimes: Record<string, number> = {};

      const createOperation = (id: string, delay: number) => async () => {
        await new Promise((resolve) => setTimeout(resolve, delay));
        executionTimes[id] = Date.now() - startTime;
        return `result-${id}`;
      };

      // Queue operations for different CVs
      const promises = [
        cvOperationQueue.queueOperation(
          cvId1,
          'op1',
          createOperation('cv1-op1', 100),
        ),
        cvOperationQueue.queueOperation(
          cvId2,
          'op2',
          createOperation('cv2-op1', 100),
        ),
        cvOperationQueue.queueOperation(
          cvId1,
          'op3',
          createOperation('cv1-op2', 50),
        ),
        cvOperationQueue.queueOperation(
          cvId2,
          'op4',
          createOperation('cv2-op2', 50),
        ),
      ];

      await Promise.all(promises);

      // Operations for different CVs should run in parallel
      // cv1-op1 and cv2-op1 should start around the same time
      const timeDiff = Math.abs(
        executionTimes['cv1-op1'] - executionTimes['cv2-op1'],
      );
      expect(timeDiff).toBeLessThan(100); // Allow variance for CI environments

      // Operations for the same CV should run sequentially
      // cv1-op2 should start after cv1-op1 completes
      expect(executionTimes['cv1-op2']).toBeGreaterThan(
        executionTimes['cv1-op1'],
      );
      expect(executionTimes['cv2-op2']).toBeGreaterThan(
        executionTimes['cv2-op1'],
      );
    });

    it('should handle queue status correctly', () => {
      const cvId = 'test-cv-status';

      // Initially empty
      const initialStatus = cvOperationQueue.getQueueStatus(cvId);
      expect(initialStatus.queueLength).toBe(0);
      expect(initialStatus.isProcessing).toBe(false);
      expect(initialStatus.operations).toEqual([]);

      // Queue an operation
      const promise = cvOperationQueue.queueOperation(
        cvId,
        'test-op',
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 100));
          return 'done';
        },
      );

      // Check service status
      const serviceStatus = cvOperationQueue.getServiceStatus();
      expect(serviceStatus.totalQueues).toBeGreaterThan(0);

      return promise;
    });

    it('should handle operation errors correctly', async () => {
      const cvId = 'test-cv-error';
      const errorMessage = 'Test operation failed';

      const failingOperation = () => {
        return Promise.reject(new Error(errorMessage));
      };

      await expect(
        cvOperationQueue.queueOperation(cvId, 'failing-op', failingOperation),
      ).rejects.toThrow(errorMessage);
    });
  });
});
