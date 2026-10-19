import { Test, TestingModule } from '@nestjs/testing';
import { CvService } from './cv.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { STORAGE_SERVICE } from '../storage/storage.service.interface';
import { PdfGenerationService } from './pdf-generation.service';
import { TemplatesService } from './templates.service';
import { StyleGenerationService } from './style-generation.service';
import { HandlebarsService } from './handlebars.service';
import { ThumbnailGenerationService } from './thumbnail-generation.service';
import { ThumbnailDebounceService } from './thumbnail-debounce.service';
import { NotFoundException } from '@nestjs/common';
import { CvStatus } from '@prisma/client';

describe('CvService - Advanced CV Management', () => {
  let service: CvService;
  let prismaService: PrismaService;

  const mockPrismaService = {
    cvMetadata: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const mockStorageService = {
    upload: jest.fn(),
    getDownloadUrl: jest.fn(),
    delete: jest.fn(),
  };

  const mockPdfGenerationService = {
    generatePdf: jest.fn(),
  };

  const mockTemplatesService = {
    getTemplateById: jest.fn(),
  };

  const mockStyleGenerationService = {
    isValidStyleVariables: jest.fn(),
  };

  const mockLoggerService = {
    setPath: jest.fn(),
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
  };

  const mockHandlebarsService = {
    compile: jest.fn(),
  };

  const mockThumbnailGenerationService = {
    generateThumbnail: jest.fn(),
    deleteThumbnail: jest.fn(),
  };

  const mockThumbnailDebounceService = {
    debounceThumbnailGeneration: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CvService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: STORAGE_SERVICE,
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
          provide: StyleGenerationService,
          useValue: mockStyleGenerationService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
        {
          provide: HandlebarsService,
          useValue: mockHandlebarsService,
        },
        {
          provide: ThumbnailGenerationService,
          useValue: mockThumbnailGenerationService,
        },
        {
          provide: ThumbnailDebounceService,
          useValue: mockThumbnailDebounceService,
        },
      ],
    }).compile();

    service = module.get<CvService>(CvService);
    prismaService = module.get<PrismaService>(PrismaService);

    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('listCvsForUser', () => {
    it('should return paginated CV list with all fields including tags, last_downloaded_at, and application_count', async () => {
      const auth0UserId = 'user123';
      const page = 1;
      const limit = 10;

      const mockCvs = [
        {
          id: 'cv1',
          auth0_user_id: auth0UserId,
          cv_name: 'My CV',
          chat_session_id: null,
          status: CvStatus.DRAFT,
          template_id: 'template1',
          job_description: null,
          preview_content: {},
          pdf_storage_location_key: null,
          is_favorite: false,
          style_overrides: null,
          section_visibility: null,
          section_metadata: null,
          error_message: null,
          version: null,
          notes: null,
          thumbnail_storage_location_key: null,
          thumbnailUrl: null,
          tags: ['backend', 'senior'],
          last_downloaded_at: new Date('2025-10-26'),
          application_count: 3,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockPrismaService.$transaction.mockImplementation(async (queries) => {
        // Return the mocked results for findMany and count
        return [mockCvs, 1];
      });

      const result = await service.listCvsForUser(auth0UserId, page, limit);

      expect(result).toEqual({
        data: mockCvs,
        total: 1,
        limit: 10,
        page: 1,
        totalPages: 1,
      });

      expect(mockPrismaService.$transaction).toHaveBeenCalled();
    });

    it('should handle pagination correctly', async () => {
      const auth0UserId = 'user123';
      const page = 2;
      const limit = 5;

      mockPrismaService.$transaction.mockResolvedValue([[], 12]);

      const result = await service.listCvsForUser(auth0UserId, page, limit);

      expect(result.page).toBe(2);
      expect(result.limit).toBe(5);
      expect(result.total).toBe(12);
      expect(result.totalPages).toBe(3);
    });
  });

  describe('patchCvMetadata', () => {
    const auth0UserId = 'user123';
    const cvId = 'cv123';

    it('should update only provided fields', async () => {
      const updateDto = {
        cv_name: 'Updated CV Name',
        tags: ['nodejs', 'typescript'],
      };

      const existingCv = {
        id: cvId,
        auth0_user_id: auth0UserId,
        cv_name: 'Old Name',
        is_favorite: false,
        tags: ['old-tag'],
      };

      const updatedCv = {
        ...existingCv,
        ...updateDto,
      };

      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(existingCv);
      mockPrismaService.cvMetadata.update.mockResolvedValue(updatedCv);

      const result = await service.patchCvMetadata(
        auth0UserId,
        cvId,
        updateDto,
      );

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual(updatedCv);
      }
      expect(mockPrismaService.cvMetadata.update).toHaveBeenCalledWith({
        where: { id: cvId, auth0_user_id: auth0UserId },
        data: expect.objectContaining({
          cv_name: 'Updated CV Name',
          tags: ['nodejs', 'typescript'],
        }),
      });
    });

    it('should handle is_favorite update', async () => {
      const updateDto = {
        is_favorite: true,
      };

      const existingCv = {
        id: cvId,
        is_favorite: false,
      };

      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(existingCv);
      mockPrismaService.cvMetadata.update.mockResolvedValue({
        ...existingCv,
        is_favorite: true,
      });

      const result = await service.patchCvMetadata(
        auth0UserId,
        cvId,
        updateDto,
      );

      expect(result.success).toBe(true);
      expect(mockPrismaService.cvMetadata.update).toHaveBeenCalledWith({
        where: { id: cvId, auth0_user_id: auth0UserId },
        data: expect.objectContaining({
          is_favorite: true,
        }),
      });
    });

    it('should validate template_id if provided', async () => {
      const updateDto = {
        template_id: 'new-template-id',
      };

      const existingCv = { id: cvId };

      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(existingCv);
      mockTemplatesService.getTemplateById.mockResolvedValue({
        id: 'new-template-id',
        name: 'New Template',
      });
      mockPrismaService.cvMetadata.update.mockResolvedValue({
        ...existingCv,
        template_id: 'new-template-id',
      });

      const result = await service.patchCvMetadata(
        auth0UserId,
        cvId,
        updateDto,
      );

      expect(result.success).toBe(true);
      expect(mockTemplatesService.getTemplateById).toHaveBeenCalledWith(
        'new-template-id',
      );
    });

    it('should return failure if template not found', async () => {
      const updateDto = {
        template_id: 'invalid-template-id',
      };

      mockPrismaService.cvMetadata.findUnique.mockResolvedValue({ id: cvId });
      mockTemplatesService.getTemplateById.mockResolvedValue(null);

      const result = await service.patchCvMetadata(
        auth0UserId,
        cvId,
        updateDto,
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(NotFoundException);
      }
    });

    it('should return failure if CV not found', async () => {
      const updateDto = {
        cv_name: 'New Name',
      };

      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(null);

      const result = await service.patchCvMetadata(
        auth0UserId,
        cvId,
        updateDto,
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(NotFoundException);
      }
    });

    it('should handle last_downloaded_at as date string', async () => {
      const updateDto = {
        last_downloaded_at: '2025-10-26T12:00:00Z',
      };

      const existingCv = { id: cvId };

      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(existingCv);
      mockPrismaService.cvMetadata.update.mockResolvedValue({
        ...existingCv,
        last_downloaded_at: new Date('2025-10-26T12:00:00Z'),
      });

      const result = await service.patchCvMetadata(
        auth0UserId,
        cvId,
        updateDto,
      );

      expect(result.success).toBe(true);
      expect(mockPrismaService.cvMetadata.update).toHaveBeenCalledWith({
        where: { id: cvId, auth0_user_id: auth0UserId },
        data: expect.objectContaining({
          last_downloaded_at: expect.any(Date),
        }),
      });
    });
  });

  describe('trackDownload', () => {
    const auth0UserId = 'user123';
    const cvId = 'cv123';

    it('should update last_downloaded_at to current timestamp', async () => {
      const existingCv = {
        id: cvId,
        auth0_user_id: auth0UserId,
        last_downloaded_at: null,
      };

      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(existingCv);
      mockPrismaService.cvMetadata.update.mockResolvedValue({
        ...existingCv,
        last_downloaded_at: new Date(),
      });

      const result = await service.trackDownload(auth0UserId, cvId);

      expect(result.success).toBe(true);
      expect(mockPrismaService.cvMetadata.update).toHaveBeenCalledWith({
        where: { id: cvId, auth0_user_id: auth0UserId },
        data: {
          last_downloaded_at: expect.any(Date),
        },
      });
    });

    it('should return failure if CV not found', async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(null);

      const result = await service.trackDownload(auth0UserId, cvId);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(NotFoundException);
      }
      expect(mockPrismaService.cvMetadata.update).not.toHaveBeenCalled();
    });

    it('should verify CV ownership before tracking', async () => {
      const existingCv = {
        id: cvId,
        auth0_user_id: auth0UserId,
      };

      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(existingCv);
      mockPrismaService.cvMetadata.update.mockResolvedValue(existingCv);

      await service.trackDownload(auth0UserId, cvId);

      expect(mockPrismaService.cvMetadata.findUnique).toHaveBeenCalledWith({
        where: { id: cvId, auth0_user_id: auth0UserId },
      });
    });
  });

  describe('updateCvStatus', () => {
    const auth0UserId = 'user123';
    const cvId = 'cv123';

    const updateFrom = async (current: CvStatus, next: CvStatus) => {
      mockPrismaService.cvMetadata.findFirst.mockResolvedValue({
        id: cvId,
        status: current,
      });
      mockPrismaService.cvMetadata.update.mockResolvedValue({
        id: cvId,
        status: next,
      });
      return service.updateCvStatus(auth0UserId, cvId, next);
    };

    it('keeps the status an archive replaces', async () => {
      const result = await updateFrom(CvStatus.FINALIZED, CvStatus.ARCHIVED);

      expect(result.success).toBe(true);
      expect(mockPrismaService.cvMetadata.update).toHaveBeenCalledWith({
        where: { id: cvId },
        data: {
          status: CvStatus.ARCHIVED,
          status_before_archive: CvStatus.FINALIZED,
        },
      });
    });

    it('leaves the kept status alone when the CV is archived already', async () => {
      await updateFrom(CvStatus.ARCHIVED, CvStatus.ARCHIVED);

      expect(mockPrismaService.cvMetadata.update).toHaveBeenCalledWith({
        where: { id: cvId },
        data: { status: CvStatus.ARCHIVED },
      });
    });

    it('clears the kept status when the CV leaves ARCHIVED', async () => {
      await updateFrom(CvStatus.ARCHIVED, CvStatus.DRAFT);

      expect(mockPrismaService.cvMetadata.update).toHaveBeenCalledWith({
        where: { id: cvId },
        data: { status: CvStatus.DRAFT, status_before_archive: null },
      });
    });

    it('writes only the status between other statuses', async () => {
      await updateFrom(CvStatus.DRAFT, CvStatus.FINALIZED);

      expect(mockPrismaService.cvMetadata.update).toHaveBeenCalledWith({
        where: { id: cvId },
        data: { status: CvStatus.FINALIZED },
      });
    });

    it("returns NotFoundException for a CV that is not the user's", async () => {
      mockPrismaService.cvMetadata.findFirst.mockResolvedValue(null);

      const result = await service.updateCvStatus(
        auth0UserId,
        cvId,
        CvStatus.ARCHIVED,
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(NotFoundException);
      }
      expect(mockPrismaService.cvMetadata.findFirst).toHaveBeenCalledWith({
        where: { id: cvId, auth0_user_id: auth0UserId },
      });
      expect(mockPrismaService.cvMetadata.update).not.toHaveBeenCalled();
    });
  });
});
