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
import { UserPhotoService } from './user-photo.service';
import {
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { CvStatus, Prisma } from '@prisma/client';
import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';
import { HandlebarsService as RealHandlebarsService } from './handlebars.service';
import { MANUAL_POSTING_SOURCE } from '../jobs/shared/postings/posting.constants';

describe('CvService - Advanced CV Management', () => {
  let service: CvService;
  let prismaService: PrismaService;

  const mockPrismaService = {
    cvMetadata: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    template: {
      findUnique: jest.fn(),
    },
    userJobState: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
    jobPosting: { findUnique: jest.fn() },
    cvApplication: {
      findMany: jest.fn(),
    },
    appUser: { findUnique: jest.fn() },
    $transaction: jest.fn(),
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn(),
  };

  const mockStorageService = {
    upload: jest.fn(),
    getDownloadUrl: jest.fn(),
    delete: jest.fn(),
    copy: jest.fn(),
    getPathFromUrl: jest.fn(),
    getPublicUrl: jest.fn(),
    getCacheableUrl: jest.fn(),
  };

  const mockPdfGenerationService = {
    generatePdf: jest.fn(),
  };

  const mockTemplatesService = {
    getTemplateById: jest.fn(),
    assertCanUseTemplate: jest.fn(),
    composeTemplate: jest.fn(),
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
    scheduleCvThumbnailGeneration: jest.fn(),
    ensureCvThumbnail: jest.fn(),
    cancelPendingGeneration: jest.fn(),
  };

  const mockUserPhotoService = {
    dataUriFor: jest.fn(),
    profileColumns: jest.fn(),
    releaseFile: jest.fn(),
    withPhotoLock: jest.fn(),
  };

  /** Storage keys are full bucket URLs; their path is what follows the bucket. */
  const BUCKET = 'https://storage.googleapis.com/b/';
  const fromBucketUrl = (url: string) => {
    if (!url.startsWith(BUCKET)) throw new Error('Invalid GCS URL format.');
    return url.slice(BUCKET.length);
  };
  /** CV content with something to show. */
  const CONTENT = { summary: 'Frontend engineer' };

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
        { provide: UserPhotoService, useValue: mockUserPhotoService },
      ],
    }).compile();

    service = module.get<CvService>(CvService);
    prismaService = module.get<PrismaService>(PrismaService);

    jest.clearAllMocks();
    // clearAllMocks keeps a rejection an earlier test set
    mockTemplatesService.assertCanUseTemplate.mockResolvedValue(undefined);
    mockUserPhotoService.dataUriFor.mockResolvedValue(null);
    mockUserPhotoService.profileColumns.mockResolvedValue(null);
    mockUserPhotoService.releaseFile.mockResolvedValue(undefined);
    mockUserPhotoService.withPhotoLock.mockImplementation(
      (_userId: string, write: (tx: unknown) => Promise<unknown>) =>
        write(mockPrismaService),
    );
    mockPrismaService.appUser.findUnique.mockResolvedValue({
      photo_storage_key: null,
      photo_focus: null,
    });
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

      // The content is read to decide on a thumbnail and not sent
      const listed: Partial<(typeof mockCvs)[0]> = { ...mockCvs[0] };
      delete listed.preview_content;
      expect(result).toEqual({
        data: [listed],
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

    it.each([
      [0, 0, 1, 1, 0, 1],
      [-3, 100000, 1, 100, 0, 100],
      [3, 25, 3, 25, 50, 25],
    ])(
      'reads page %i with limit %i as page %i with limit %i',
      async (page, limit, safePage, safeLimit, skip, take) => {
        mockPrismaService.$transaction.mockResolvedValue([[], 0]);

        const result = await service.listCvsForUser('user123', page, limit);

        expect(result.page).toBe(safePage);
        expect(result.limit).toBe(safeLimit);
        expect(Number.isFinite(result.totalPages)).toBe(true);
        expect(mockPrismaService.cvMetadata.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ skip, take }),
        );
      },
    );

    it("signs the CV's own thumbnails for the hour, and repairs missing, old or foreign ones that have content", async () => {
      const own = `${BUCKET}thumbnails/user123/cvs`;
      mockPrismaService.$transaction.mockResolvedValue([
        [
          {
            id: 'none',
            thumbnail_storage_location_key: null,
            preview_content: CONTENT,
          },
          {
            id: 'old',
            thumbnail_storage_location_key: `${own}/cv-old.jpg`,
            preview_content: CONTENT,
          },
          {
            id: 'new',
            thumbnail_storage_location_key: `${own}/cv-new-x.webp`,
            preview_content: CONTENT,
          },
          // Another CV's file: never signed, replaced by its own.
          {
            id: 'foreign',
            thumbnail_storage_location_key: `${own}/cv-new-x.webp`,
            preview_content: CONTENT,
          },
          // Nothing to show yet: keeps the gallery's placeholder.
          {
            id: 'empty',
            thumbnail_storage_location_key: null,
            preview_content: { summary: '', experience: [] },
          },
        ],
        5,
      ]);
      mockStorageService.getPathFromUrl.mockImplementation(fromBucketUrl);
      mockStorageService.getCacheableUrl.mockResolvedValue(
        'signed-for-the-hour',
      );

      const result = await service.listCvsForUser('user123', 1, 10);

      expect(mockThumbnailDebounceService.ensureCvThumbnail.mock.calls).toEqual(
        [
          ['user123', 'none'],
          ['user123', 'old'],
          ['user123', 'foreign'],
        ],
      );
      expect(mockStorageService.getCacheableUrl.mock.calls).toEqual([
        [`${own}/cv-old.jpg`],
        [`${own}/cv-new-x.webp`],
      ]);
      expect(mockStorageService.getPublicUrl).not.toHaveBeenCalled();
      expect(result.data.map((cv) => cv.thumbnailUrl)).toEqual([
        null,
        'signed-for-the-hour',
        'signed-for-the-hour',
        null,
        null,
      ]);
      // A key that is not the CV's own is not passed on (the client would ask to sign it).
      expect(result.data[3].thumbnail_storage_location_key).toBeNull();
      expect(result.data.some((cv) => 'preview_content' in cv)).toBe(false);
    });

    it('repairs a WebP thumbnail generated more than 5 minutes before the CV was last updated, and keeps a newer one', async () => {
      const own = `${BUCKET}thumbnails/user123/cvs`;
      const generated = Date.UTC(2026, 0, 15, 12);
      const key = (id: string) =>
        `${own}/cv-${id}-${generated.toString(36)}.webp`;
      mockPrismaService.$transaction.mockResolvedValue([
        [
          {
            id: 'stale',
            thumbnail_storage_location_key: key('stale'),
            preview_content: CONTENT,
            updated_at: new Date(generated + 6 * 60 * 1000),
          },
          {
            id: 'current',
            thumbnail_storage_location_key: key('current'),
            preview_content: CONTENT,
            updated_at: new Date(generated - 60 * 1000),
          },
        ],
        2,
      ]);
      mockStorageService.getPathFromUrl.mockImplementation(fromBucketUrl);
      mockStorageService.getCacheableUrl.mockResolvedValue(
        'signed-for-the-hour',
      );

      const result = await service.listCvsForUser('user123', 1, 10);

      expect(mockThumbnailDebounceService.ensureCvThumbnail.mock.calls).toEqual(
        [['user123', 'stale']],
      );
      // The stale image still shows until the new one is saved.
      expect(result.data.map((cv) => cv.thumbnailUrl)).toEqual([
        'signed-for-the-hour',
        'signed-for-the-hour',
      ]);
    });

    it('returns seniority and role_category for each CV', async () => {
      const cv = {
        id: 'cv1',
        thumbnail_storage_location_key: null,
        seniority: 'senior',
        role_category: 'frontend',
      };
      mockPrismaService.$transaction.mockResolvedValue([[cv], 1]);

      const result = await service.listCvsForUser('user123', 1, 10);

      expect(mockPrismaService.cvMetadata.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            seniority: true,
            role_category: true,
          }) as unknown,
        }),
      );
      expect(result.data[0]).toMatchObject({
        seniority: 'senior',
        role_category: 'frontend',
      });
    });
  });

  describe('createCvDraft', () => {
    beforeEach(() => {
      mockTemplatesService.assertCanUseTemplate.mockResolvedValue(undefined);
      mockPrismaService.cvMetadata.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ id: 'cv-new', ...data }),
      );
    });

    const createWithTitle = (jobTitle?: string) =>
      service.createCvDraft(
        'user123',
        'template1',
        'My CV',
        undefined,
        jobTitle,
      );

    const createdData = (): Record<string, unknown> =>
      (
        mockPrismaService.cvMetadata.create.mock.calls[0] as [
          { data: Record<string, unknown> },
        ]
      )[0].data;

    it('refuses a template the user may not use and creates no CV', async () => {
      mockTemplatesService.assertCanUseTemplate.mockRejectedValue(
        new ForbiddenException('Template not found or access denied'),
      );

      const result = await createWithTitle('Senior Frontend Engineer');

      expect(mockTemplatesService.assertCanUseTemplate).toHaveBeenCalledWith(
        'template1',
        'user123',
      );
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(ForbiddenException);
      }
      expect(mockPrismaService.cvMetadata.create).not.toHaveBeenCalled();
    });

    it('fails with a not found for a template that does not exist', async () => {
      mockTemplatesService.assertCanUseTemplate.mockRejectedValue(
        new NotFoundException('Template with ID "template1" not found'),
      );

      const result = await createWithTitle();

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(NotFoundException);
      }
      expect(mockPrismaService.cvMetadata.create).not.toHaveBeenCalled();
    });

    it('schedules a thumbnail for a new CV with content, not for an empty draft', async () => {
      await createWithTitle('Senior Frontend Engineer');
      expect(
        mockThumbnailDebounceService.scheduleCvThumbnailGeneration,
      ).not.toHaveBeenCalled();

      await service.createCvDraft(
        'user123',
        'template1',
        'My CV',
        undefined,
        undefined,
        undefined,
        undefined,
        {
          summary: 'Frontend engineer',
        },
      );
      expect(
        mockThumbnailDebounceService.scheduleCvThumbnailGeneration,
      ).toHaveBeenCalledWith('user123', 'cv-new');
    });

    it('sets seniority from the job title and no role', async () => {
      const result = await createWithTitle('Senior Frontend Engineer');

      expect(result.success).toBe(true);
      expect(createdData()).toMatchObject({
        job_title: 'Senior Frontend Engineer',
        seniority: 'senior',
        role_category: null,
      });
    });

    it.each([[undefined], [''], ['   ']])(
      'sets no seniority for the empty title %p',
      async (jobTitle) => {
        await createWithTitle(jobTitle);

        expect(createdData()).toMatchObject({ seniority: null });
      },
    );

    it('starts from the profile photo and focus', async () => {
      const columns = {
        photo_storage_key: 'users/u/photos/p.jpg',
        photo_focus: { x: 0.2, y: 0.4, zoom: 1.5 },
      };
      mockUserPhotoService.profileColumns.mockResolvedValue(columns);

      await createWithTitle('Engineer');

      // Read inside the user's photo lock, on its transaction
      expect(mockUserPhotoService.withPhotoLock).toHaveBeenCalledWith(
        'user123',
        expect.any(Function),
      );
      expect(mockUserPhotoService.profileColumns).toHaveBeenCalledWith(
        'user123',
        mockPrismaService,
      );
      expect(createdData()).toMatchObject(columns);
    });

    it('starts with no photo of its own when the profile has none', async () => {
      await createWithTitle('Engineer');

      expect(createdData()).not.toHaveProperty('photo_storage_key');
      expect(createdData()).not.toHaveProperty('photo_focus');
    });

    it('stores the role category Tailor CV passes', async () => {
      await service.createCvDraft(
        'user123',
        'template1',
        'My CV',
        undefined,
        'Data Engineer',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        'data',
      );

      expect(createdData()).toMatchObject({
        seniority: 'mid',
        role_category: 'data',
      });
    });

    describe('language', () => {
      const createIn = (
        language?: string,
        sectionMetadata?: Record<string, { title: string }>,
      ) =>
        service.createCvDraft(
          'user123',
          'template1',
          'My CV',
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          sectionMetadata,
          undefined,
          language,
        );

      it('stores no language and the English titles when none is given', async () => {
        await createIn();

        expect(createdData()).toMatchObject({
          language: null,
          section_metadata: {
            about_me: { title: 'About Me' },
            volunteer_experience: { title: 'Volunteer Experience' },
          },
        });
      });

      it('stores the language and its default titles', async () => {
        await createIn('es');

        expect(createdData()).toMatchObject({
          language: 'es',
          section_metadata: {
            about_me: { title: 'Sobre mí' },
            experience: { title: 'Experiencia' },
            languages: { title: 'Idiomas' },
          },
        });
      });

      it('keeps a title that is passed over the default of the language', async () => {
        await createIn('de', { experience: { title: 'Laufbahn' } });

        expect(createdData()).toMatchObject({
          section_metadata: {
            experience: { title: 'Laufbahn' },
            education: { title: 'Ausbildung' },
          },
        });
      });
    });
  });

  describe('generateCvThumbnail', () => {
    const oldKey = `${BUCKET}thumbnails/user123/cvs/cv-cv1.jpg`;
    const cvRow = (key: string | null) => ({
      id: 'cv1',
      auth0_user_id: 'user123',
      preview_content: CONTENT,
      section_visibility: null,
      section_metadata: null,
      style_overrides: null,
      thumbnail_storage_location_key: key,
      template: { id: 't1', style_variables: {} },
    });

    beforeEach(() => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cvRow(oldKey));
      mockTemplatesService.composeTemplate.mockResolvedValue({
        html: '<p>CV</p>',
        css: 'p {}',
        variables: {},
      });
      mockHandlebarsService.compile.mockReturnValue('<p>CV</p>');
      mockThumbnailGenerationService.generateThumbnail.mockResolvedValue(
        Buffer.from('webp'),
      );
      mockStorageService.upload.mockImplementation(
        (_buffer: Buffer, path: string) =>
          Promise.resolve({ path, url: `${BUCKET}${path}` }),
      );
      mockStorageService.getPathFromUrl.mockImplementation(fromBucketUrl);
      mockStorageService.delete.mockResolvedValue(undefined);
      mockPrismaService.$executeRaw.mockResolvedValue(1);
      mockPrismaService.$queryRaw.mockResolvedValue([{ found: 1 }]);
    });

    const uploadedPath = () =>
      (mockStorageService.upload.mock.calls[0] as [Buffer, string])[1];

    it('saves a 160 x 226 WebP under a new name, keeps updated_at and deletes the old file', async () => {
      const result = await service.generateCvThumbnail('user123', 'cv1');

      expect(
        mockThumbnailGenerationService.generateThumbnail,
      ).toHaveBeenCalledWith('<p>CV</p>', expect.anything(), 'p {}', {
        width: 160,
        height: 226,
        format: 'webp',
        quality: 60,
      });
      const [, path, contentType, options] = mockStorageService.upload.mock
        .calls[0] as [Buffer, string, string, unknown];
      expect(path).toMatch(
        /^thumbnails\/user123\/cvs\/cv-cv1-[a-z0-9]+\.webp$/,
      );
      expect(contentType).toBe('image/webp');
      expect(options).toEqual({ cacheControl: 'private, max-age=3600' });
      // Raw SQL, not a Prisma update (which would bump updated_at).
      expect(mockPrismaService.$executeRaw).toHaveBeenCalledTimes(1);
      expect(mockPrismaService.cvMetadata.update).not.toHaveBeenCalled();
      expect(mockStorageService.delete.mock.calls).toEqual([
        ['thumbnails/user123/cvs/cv-cv1.jpg'],
      ]);
      expect(result).toEqual({ success: true, data: `${BUCKET}${path}` });
    });

    it('drops the new file and fails as not found when the CV was deleted meanwhile', async () => {
      mockPrismaService.$executeRaw.mockResolvedValue(0);
      mockPrismaService.$queryRaw.mockResolvedValue([]);

      const result = await service.generateCvThumbnail('user123', 'cv1');

      expect(result.success).toBe(false);
      if (!result.success)
        expect(result.error).toBeInstanceOf(NotFoundException);
      expect(mockStorageService.delete.mock.calls).toEqual([[uploadedPath()]]);
    });

    it('drops the new file and keeps the saved one when another render saved first', async () => {
      mockPrismaService.$executeRaw.mockResolvedValue(0);

      const result = await service.generateCvThumbnail('user123', 'cv1');

      expect(result).toEqual({ success: true, data: null });
      expect(mockStorageService.delete.mock.calls).toEqual([[uploadedPath()]]);
    });

    it('as a repair, does nothing when the CV has a current thumbnail by now or nothing to show', async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValueOnce(
        cvRow(`${BUCKET}thumbnails/user123/cvs/cv-cv1-abc.webp`),
      );
      expect(
        await service.generateCvThumbnail('user123', 'cv1', {
          onlyIfNeeded: true,
        }),
      ).toEqual({
        success: true,
        data: null,
      });
      mockPrismaService.cvMetadata.findUnique.mockResolvedValueOnce({
        ...cvRow(null),
        preview_content: { summary: '' },
      });
      expect(
        await service.generateCvThumbnail('user123', 'cv1', {
          onlyIfNeeded: true,
        }),
      ).toEqual({
        success: true,
        data: null,
      });
      expect(
        mockThumbnailGenerationService.generateThumbnail,
      ).not.toHaveBeenCalled();
    });

    it('as a repair, renders again a thumbnail generated more than 5 minutes before the CV was last updated', async () => {
      const generated = Date.UTC(2026, 0, 15, 12);
      const staleKey = `${BUCKET}thumbnails/user123/cvs/cv-cv1-${generated.toString(36)}.webp`;
      mockPrismaService.cvMetadata.findUnique.mockResolvedValueOnce({
        ...cvRow(staleKey),
        updated_at: new Date(generated + 6 * 60 * 1000),
      });

      const result = await service.generateCvThumbnail('user123', 'cv1', {
        onlyIfNeeded: true,
      });

      expect(result).toEqual({
        success: true,
        data: `${BUCKET}${uploadedPath()}`,
      });
      expect(mockStorageService.delete.mock.calls).toEqual([
        [`thumbnails/user123/cvs/cv-cv1-${generated.toString(36)}.webp`],
      ]);
    });

    it('saves only if the CV and profile photo are as they were when the render started', async () => {
      const focus = { x: 0.1, y: 0.2, zoom: 1 };
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
        ...cvRow(oldKey),
        photo_storage_key: 'users/u/photos/own.jpg',
        photo_focus: focus,
      });
      mockPrismaService.appUser.findUnique.mockResolvedValue({
        photo_storage_key: 'users/u/photos/profile.jpg',
        photo_focus: null,
      });

      await service.generateCvThumbnail('user123', 'cv1');

      // The tagged call's values, with the photo clause's own values opened
      const values = (mockPrismaService.$executeRaw.mock.calls[0] as unknown[])
        .slice(1)
        .flatMap((value) =>
          typeof value === 'object' && value !== null && 'values' in value
            ? (value.values as unknown[])
            : [value],
        );
      expect(values).toEqual(
        expect.arrayContaining([
          'users/u/photos/own.jpg',
          JSON.stringify(focus),
          'users/u/photos/profile.jpg',
        ]),
      );
    });

    it("replaces a key that is not the CV's own without deleting that file", async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(
        cvRow(`${BUCKET}thumbnails/public/templates/template-1.jpg`),
      );

      const result = await service.generateCvThumbnail('user123', 'cv1', {
        onlyIfNeeded: true,
      });

      expect(result.success).toBe(true);
      expect(mockStorageService.delete).not.toHaveBeenCalled();
    });
  });

  describe('duplicateCv', () => {
    const source = (overrides: Record<string, unknown> = {}) => ({
      id: 'cv1',
      auth0_user_id: 'user123',
      template_id: 'template1',
      cv_name: 'My CV',
      preview_content: null,
      style_overrides: null,
      section_visibility: null,
      section_metadata: null,
      thumbnail_storage_location_key: null,
      photo_storage_key: null,
      photo_focus: null,
      ...overrides,
    });

    it('copies the photo and focus of its source, not the profile photo', async () => {
      const focus = { x: 0.7, y: 0.3, zoom: 2 };
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(
        source({
          photo_storage_key: 'users/u/photos/own.jpg',
          photo_focus: focus,
        }),
      );
      mockPrismaService.cvMetadata.create.mockResolvedValue({ id: 'cv2' });
      mockUserPhotoService.profileColumns.mockResolvedValue({
        photo_storage_key: 'users/u/photos/profile.jpg',
        photo_focus: Prisma.DbNull,
      });

      await service.duplicateCv('user123', 'cv1');

      expect(mockPrismaService.cvMetadata.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          photo_storage_key: 'users/u/photos/own.jpg',
          photo_focus: focus,
        }) as unknown,
      });
    });

    it('copies the photo its source has when the lock is taken, not the one it had when first read', async () => {
      mockPrismaService.cvMetadata.findUnique
        .mockResolvedValueOnce(
          source({ photo_storage_key: 'users/u/photos/own.jpg' }),
        )
        .mockResolvedValueOnce(source({ photo_storage_key: null }));
      mockPrismaService.cvMetadata.create.mockResolvedValue({ id: 'cv2' });

      await service.duplicateCv('user123', 'cv1');

      expect(mockUserPhotoService.withPhotoLock).toHaveBeenCalledWith(
        'user123',
        expect.any(Function),
      );
      expect(mockPrismaService.cvMetadata.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          photo_storage_key: null,
          photo_focus: Prisma.DbNull,
        }) as unknown,
      });
    });

    it('copies "no photo of its own" as no photo and no focus', async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(source());
      mockPrismaService.cvMetadata.create.mockResolvedValue({ id: 'cv2' });

      await service.duplicateCv('user123', 'cv1');

      expect(mockPrismaService.cvMetadata.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          photo_storage_key: null,
          photo_focus: Prisma.DbNull,
        }) as unknown,
      });
    });

    it('copies the language', async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(
        source({ language: 'fr' }),
      );
      mockPrismaService.cvMetadata.create.mockResolvedValue({ id: 'cv2' });

      await service.duplicateCv('user123', 'cv1');

      expect(mockPrismaService.cvMetadata.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ language: 'fr' }) as unknown,
      });
    });

    it('copies seniority and role_category', async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
        id: 'cv1',
        auth0_user_id: 'user123',
        template_id: 'template1',
        cv_name: 'My CV',
        preview_content: null,
        style_overrides: null,
        section_visibility: null,
        section_metadata: null,
        thumbnail_storage_location_key: null,
        seniority: 'lead',
        role_category: 'backend',
      });
      mockPrismaService.cvMetadata.create.mockResolvedValue({ id: 'cv2' });

      const result = await service.duplicateCv('user123', 'cv1');

      expect(result.success).toBe(true);
      expect(mockPrismaService.cvMetadata.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          seniority: 'lead',
          role_category: 'backend',
        }) as unknown,
      });
    });

    it("copies the original's own thumbnail to a file of the copy's own, in its format, and nothing else", async () => {
      const original = (key: string) => ({
        id: 'cv1',
        auth0_user_id: 'user123',
        template_id: 'template1',
        cv_name: 'My CV',
        preview_content: null,
        style_overrides: null,
        section_visibility: null,
        section_metadata: null,
        thumbnail_storage_location_key: key,
      });
      mockStorageService.getPathFromUrl.mockImplementation(fromBucketUrl);
      mockStorageService.copy.mockImplementation(
        (_source: string, destination: string) =>
          Promise.resolve({
            path: destination,
            url: `${BUCKET}${destination}`,
          }),
      );
      mockPrismaService.cvMetadata.create.mockResolvedValue({ id: 'cv2' });

      mockPrismaService.cvMetadata.findUnique.mockResolvedValueOnce(
        original(`${BUCKET}thumbnails/user123/cvs/cv-cv1-abc.webp`),
      );
      await service.duplicateCv('user123', 'cv1');
      mockPrismaService.cvMetadata.findUnique.mockResolvedValueOnce(
        original(`${BUCKET}thumbnails/user123/cvs/cv-cv1.jpg`),
      );
      await service.duplicateCv('user123', 'cv1');
      // A key that is not the original's own file is never copied.
      mockPrismaService.cvMetadata.findUnique.mockResolvedValueOnce(
        original(`${BUCKET}thumbnails/public/templates/template-1.jpg`),
      );
      await service.duplicateCv('user123', 'cv1');

      const copies = mockStorageService.copy.mock.calls as [string, string][];
      expect(copies).toHaveLength(2);
      expect(copies[0][0]).toBe('thumbnails/user123/cvs/cv-cv1-abc.webp');
      expect(copies[0][1]).toMatch(
        /^thumbnails\/user123\/cvs\/cv-cv2-[a-z0-9]+\.webp$/,
      );
      expect(copies[1][1]).toMatch(
        /^thumbnails\/user123\/cvs\/cv-cv2-[a-z0-9]+\.jpg$/,
      );
    });
  });

  describe('section_order', () => {
    const cv = {
      id: 'cv1',
      auth0_user_id: 'user123',
      template_id: 'template1',
      cv_name: 'My CV',
      preview_content: CONTENT,
      style_overrides: {},
      section_visibility: { summary: true },
      section_order: ['experience', 'summary'],
      section_metadata: null,
      thumbnail_storage_location_key: null,
      template: { id: 'template1', style_variables: {} },
    };

    it('is saved by the customization endpoint, and left alone when not sent', async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cv);
      mockPrismaService.cvMetadata.update.mockResolvedValue(cv);

      await service.updateCvCustomization('user123', 'cv1', {
        section_order: ['skills', 'experience'],
      });
      await service.updateCvCustomization('user123', 'cv1', {
        section_visibility: { summary: false },
      });

      const [saved, untouched] = mockPrismaService.cvMetadata.update.mock
        .calls as [{ data: Record<string, unknown> }][];
      expect(saved[0].data.section_order).toEqual(['skills', 'experience']);
      expect(untouched[0].data).not.toHaveProperty('section_order');
    });

    it('is copied by duplicate', async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cv);
      mockPrismaService.cvMetadata.create.mockResolvedValue({ id: 'cv2' });

      await service.duplicateCv('user123', 'cv1');

      expect(mockPrismaService.cvMetadata.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          section_order: ['experience', 'summary'],
        }) as unknown,
      });
    });

    it('reaches the template when the thumbnail renders', async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cv);
      mockTemplatesService.composeTemplate.mockResolvedValue({
        html: '<p>CV</p>',
        css: '',
        variables: {},
      });
      mockHandlebarsService.compile.mockReturnValue('<p>CV</p>');
      mockThumbnailGenerationService.generateThumbnail.mockResolvedValue(
        Buffer.from('webp'),
      );
      mockStorageService.upload.mockResolvedValue({
        path: 'p',
        url: `${BUCKET}p`,
      });
      mockPrismaService.$executeRaw.mockResolvedValue(1);

      await service.generateCvThumbnail('user123', 'cv1');

      expect(mockHandlebarsService.compile).toHaveBeenCalledWith(
        '<p>CV</p>',
        expect.objectContaining({ section_order: ['experience', 'summary'] }),
      );
    });

    it('gives the template the language of the CV when the thumbnail renders', async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
        ...cv,
        language: 'es',
      });
      mockTemplatesService.composeTemplate.mockResolvedValue({
        html: '<p>CV</p>',
        css: '',
        variables: {},
      });
      mockHandlebarsService.compile.mockReturnValue('<p>CV</p>');
      mockThumbnailGenerationService.generateThumbnail.mockResolvedValue(
        Buffer.from('webp'),
      );
      mockStorageService.upload.mockResolvedValue({
        path: 'p',
        url: `${BUCKET}p`,
      });
      mockPrismaService.$executeRaw.mockResolvedValue(1);

      await service.generateCvThumbnail('user123', 'cv1');

      expect(mockHandlebarsService.compile).toHaveBeenCalledWith(
        '<p>CV</p>',
        expect.objectContaining({ cv_language: 'es' }),
      );
    });
  });

  describe('the user photo in exports and thumbnails', () => {
    const real = new RealHandlebarsService();
    const UPLOAD = 'data:image/jpeg;base64,/9j/4AAQ';
    const WITH_SPOT =
      '<img src="{{about_me.photo}}"><p>{{about_me.full_name}}</p>';
    const NO_SPOT = '<p>{{about_me.full_name}}</p>';

    const cvRow = {
      id: 'cv1',
      auth0_user_id: 'user123',
      cv_name: 'My CV',
      company_name: null,
      job_title: null,
      template_id: 't1',
      preview_content: { about_me: { full_name: 'Ann' } },
      section_visibility: null,
      section_order: null,
      section_metadata: null,
      style_overrides: null,
      thumbnail_storage_location_key: null,
      pdf_storage_location_key: null,
      photo_storage_key: null,
      photo_focus: null,
      updated_at: new Date('2026-01-02T03:04:05.000Z'),
      template: { id: 't1', style_variables: {} },
    };

    const useTemplate = (html: string, hasPhotoSpot?: boolean) => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cvRow);
      mockPrismaService.cvMetadata.updateMany.mockResolvedValue({ count: 1 });
      mockTemplatesService.composeTemplate.mockResolvedValue({
        html,
        css: '',
        variables: {},
        has_photo_spot: hasPhotoSpot,
      });
      (mockTemplatesService as Record<string, jest.Mock>).getBaseCss = jest
        .fn()
        .mockResolvedValue('');
      mockStyleGenerationService.isValidStyleVariables.mockReturnValue(true);
      mockHandlebarsService.compile.mockImplementation(
        (template: string, data: unknown) => real.compile(template, data),
      );
      mockPdfGenerationService.generatePdf.mockResolvedValue(
        Buffer.from('pdf'),
      );
      mockStorageService.upload.mockImplementation(
        (_buffer: Buffer, path: string) =>
          Promise.resolve({ path, url: `${BUCKET}${path}` }),
      );
      mockThumbnailGenerationService.generateThumbnail.mockResolvedValue(
        Buffer.from('webp'),
      );
    };

    it('refuses the export with PHOTO_REQUIRED when the placeholder would print', async () => {
      useTemplate(WITH_SPOT);

      const result = await service.generateAndStorePdf('user123', 'cv1');

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error).toBeInstanceOf(ConflictException);
      expect(result.error.getStatus()).toBe(409);
      expect(result.error.getResponse()).toEqual({
        message:
          'This template has a photo spot. Add a photo before exporting.',
        code: 'PHOTO_REQUIRED',
      });
      expect(mockPdfGenerationService.generatePdf).not.toHaveBeenCalled();
      expect(mockStorageService.upload).not.toHaveBeenCalled();
    });

    describe('the variables the scene pictures are drawn from', () => {
      const withOverrides = (overrides: unknown) => {
        useTemplate(NO_SPOT);
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
          ...cvRow,
          style_overrides: overrides,
        });
        mockTemplatesService.composeTemplate.mockResolvedValue({
          html: NO_SPOT,
          css: '',
          variables: { colors: { accent: '#000', text: '#111' } },
        });
      };

      it('exports with the template variables and the CV overrides merged', async () => {
        withOverrides({ colors: { accent: '#ff0000' } });

        const result = await service.generateAndStorePdf('user123', 'cv1');

        expect(result.success).toBe(true);
        expect(mockTemplatesService.composeTemplate).toHaveBeenLastCalledWith(
          't1',
          { variables: { colors: { accent: '#ff0000', text: '#111' } } },
        );
      });

      it('exports a CV without overrides with the plain composition', async () => {
        withOverrides(null);

        await service.generateAndStorePdf('user123', 'cv1');

        expect(mockTemplatesService.composeTemplate).toHaveBeenCalledTimes(1);
        expect(mockTemplatesService.composeTemplate).toHaveBeenCalledWith('t1');
      });

      it('draws the CV thumbnail from the merged variables too', async () => {
        withOverrides({ colors: { accent: '#00ff00' } });

        await service.generateCvThumbnail('user123', 'cv1');

        expect(mockTemplatesService.composeTemplate).toHaveBeenLastCalledWith(
          't1',
          { variables: { colors: { accent: '#00ff00', text: '#111' } } },
        );
      });
    });

    it("prints the user's photo when there is one", async () => {
      useTemplate(WITH_SPOT);
      mockUserPhotoService.dataUriFor.mockResolvedValue(UPLOAD);

      const result = await service.generateAndStorePdf('user123', 'cv1');

      expect(result.success).toBe(true);
      expect(mockUserPhotoService.dataUriFor).toHaveBeenCalledWith(
        'user123',
        'cv1',
      );
      const html = (
        mockPdfGenerationService.generatePdf.mock.calls[0] as [string]
      )[0];
      expect(html).toContain(`src="${UPLOAD}"`);
      expect(html).not.toContain(PLACEHOLDER_PHOTO);
    });

    describe('a template stored with a photo spot', () => {
      const columns = {
        photo_storage_key: 'users/user123/photos/p.jpg',
        photo_focus: null,
      };
      /** The spot sits in a section the CV hides, so the photo is never printed. */
      const HIDDEN_SPOT =
        '{{#if never}}<img src="{{about_me.photo}}">{{/if}}<p>{{about_me.full_name}}</p>';

      it('reads the photo first and compiles once, printing it, and pins the profile photo', async () => {
        useTemplate(WITH_SPOT, true);
        mockUserPhotoService.dataUriFor.mockResolvedValue(UPLOAD);
        mockUserPhotoService.profileColumns.mockResolvedValue(columns);

        const result = await service.generateAndStorePdf('user123', 'cv1');

        expect(result.success).toBe(true);
        expect(mockHandlebarsService.compile).toHaveBeenCalledTimes(1);
        const html = (
          mockPdfGenerationService.generatePdf.mock.calls[0] as [string]
        )[0];
        expect(html).toContain(`src="${UPLOAD}"`);
        // The pin, then the final write
        expect(mockPrismaService.cvMetadata.updateMany).toHaveBeenCalledTimes(
          2,
        );
      });

      it('compiles once with the placeholder and refuses the export when the user has no photo', async () => {
        useTemplate(WITH_SPOT, true);
        mockUserPhotoService.dataUriFor.mockResolvedValue(null);

        const result = await service.generateAndStorePdf('user123', 'cv1');

        expect(result.success).toBe(false);
        if (result.success) return;
        expect(result.error.getResponse()).toMatchObject({
          code: 'PHOTO_REQUIRED',
        });
        expect(mockHandlebarsService.compile).toHaveBeenCalledTimes(1);
      });

      it('pins no photo when the spot is hidden, because the page did not print it', async () => {
        useTemplate(HIDDEN_SPOT, true);
        mockUserPhotoService.dataUriFor.mockResolvedValue(UPLOAD);
        mockUserPhotoService.profileColumns.mockResolvedValue(columns);

        const result = await service.generateAndStorePdf('user123', 'cv1');

        expect(result.success).toBe(true);
        // Only the final write: no pin
        expect(mockPrismaService.cvMetadata.updateMany).toHaveBeenCalledTimes(
          1,
        );
      });
    });

    describe('pinning the profile photo to an exported CV', () => {
      const columns = {
        photo_storage_key: 'users/user123/photos/p.jpg',
        photo_focus: { x: 0.2, y: 0.4, zoom: 1.5 },
      };
      type Call = [{ where: Record<string, unknown>; data: object }];
      const calls = () =>
        mockPrismaService.cvMetadata.updateMany.mock.calls as unknown as Call[];

      it('copies the profile key and focus onto a CV that printed the profile photo, before the render, without touching updated_at', async () => {
        useTemplate(WITH_SPOT);
        mockUserPhotoService.dataUriFor.mockResolvedValue(UPLOAD);
        mockUserPhotoService.profileColumns.mockResolvedValue(columns);

        const result = await service.generateAndStorePdf('user123', 'cv1');

        expect(result.success).toBe(true);
        expect(calls()[0][0]).toEqual({
          where: {
            id: 'cv1',
            auth0_user_id: 'user123',
            updated_at: cvRow.updated_at,
            photo_storage_key: null,
            app_user: { photo_storage_key: columns.photo_storage_key },
          },
          data: { ...columns, updated_at: cvRow.updated_at },
        });
        expect(
          mockPrismaService.cvMetadata.updateMany.mock.invocationCallOrder[0],
        ).toBeLessThan(
          mockPdfGenerationService.generatePdf.mock.invocationCallOrder[0],
        );
      });

      it('finalizes only if the CV and the photo it printed are as they were', async () => {
        useTemplate(WITH_SPOT);
        mockUserPhotoService.dataUriFor.mockResolvedValue(UPLOAD);
        mockUserPhotoService.profileColumns.mockResolvedValue(columns);

        await service.generateAndStorePdf('user123', 'cv1');

        expect(calls()).toHaveLength(2);
        const [{ where, data }] = calls()[1];
        expect(where).toEqual({
          id: 'cv1',
          auth0_user_id: 'user123',
          updated_at: cvRow.updated_at,
          photo_storage_key: columns.photo_storage_key,
          photo_focus: { equals: columns.photo_focus },
        });
        expect(data).toEqual({
          pdf_storage_location_key: expect.stringContaining('users/user123/'),
          status: 'FINALIZED',
          updated_at: cvRow.updated_at,
        });
      });

      it('leaves a CV with its own photo as it is, and finalizes only while that photo stands', async () => {
        useTemplate(WITH_SPOT);
        const own = {
          photo_storage_key: 'users/user123/photos/own.jpg',
          photo_focus: { x: 0.5, y: 0.5, zoom: 1 },
        };
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
          ...cvRow,
          ...own,
        });
        mockUserPhotoService.dataUriFor.mockResolvedValue(UPLOAD);
        mockUserPhotoService.profileColumns.mockResolvedValue(columns);

        await service.generateAndStorePdf('user123', 'cv1');

        expect(mockUserPhotoService.profileColumns).not.toHaveBeenCalled();
        expect(calls()).toHaveLength(1);
        expect(calls()[0][0].where).toMatchObject({
          photo_storage_key: own.photo_storage_key,
          photo_focus: { equals: own.photo_focus },
        });
      });

      it('pins nothing on a template with no photo spot, and finalizes only while the CV has no photo', async () => {
        useTemplate(NO_SPOT);
        mockUserPhotoService.profileColumns.mockResolvedValue(columns);

        await service.generateAndStorePdf('user123', 'cv1');

        expect(calls()).toHaveLength(1);
        expect(calls()[0][0].where).toMatchObject({
          photo_storage_key: null,
          photo_focus: { equals: Prisma.DbNull },
        });
      });

      it('pins nothing when the export is refused for want of a photo', async () => {
        useTemplate(WITH_SPOT);

        const result = await service.generateAndStorePdf('user123', 'cv1');

        expect(result.success).toBe(false);
        expect(mockPrismaService.cvMetadata.updateMany).not.toHaveBeenCalled();
      });

      it('answers a retryable conflict, and renders nothing, when the pin finds the CV or the profile photo changed', async () => {
        useTemplate(WITH_SPOT);
        mockUserPhotoService.dataUriFor.mockResolvedValue(UPLOAD);
        mockUserPhotoService.profileColumns.mockResolvedValue(columns);
        mockPrismaService.cvMetadata.updateMany.mockResolvedValue({ count: 0 });

        const result = await service.generateAndStorePdf('user123', 'cv1');

        expect(result.success).toBe(false);
        if (result.success) return;
        expect(result.error).toBeInstanceOf(ConflictException);
        expect(result.error.getResponse()).toMatchObject({
          code: 'CV_CHANGED_DURING_EXPORT',
        });
        expect(mockPdfGenerationService.generatePdf).not.toHaveBeenCalled();
        expect(mockStorageService.upload).not.toHaveBeenCalled();
      });
    });

    describe('a CV that changed during the render', () => {
      const missOnFinalWrite = () => {
        // The pin (if any) and nothing else matches; the final write misses
        mockPrismaService.cvMetadata.updateMany.mockResolvedValue({ count: 0 });
      };

      it('is not finalized: the PDF just uploaded is removed and the user gets a retryable conflict', async () => {
        useTemplate(NO_SPOT);
        missOnFinalWrite();

        const result = await service.generateAndStorePdf('user123', 'cv1');

        expect(result.success).toBe(false);
        if (result.success) return;
        expect(result.error).toBeInstanceOf(ConflictException);
        expect(result.error.getResponse()).toMatchObject({
          code: 'CV_CHANGED_DURING_EXPORT',
        });
        const uploaded = (
          mockStorageService.upload.mock.calls[0] as [Buffer, string]
        )[1];
        expect(mockStorageService.delete).toHaveBeenCalledWith(uploaded);
      });

      it('keeps a file the row already points to when the new PDF has the same name', async () => {
        useTemplate(NO_SPOT);
        missOnFinalWrite();
        await service.generateAndStorePdf('user123', 'cv1');
        const uploaded = (
          mockStorageService.upload.mock.calls[0] as [Buffer, string]
        )[1];
        mockStorageService.delete.mockClear();
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
          ...cvRow,
          pdf_storage_location_key: uploaded,
        });

        const result = await service.generateAndStorePdf('user123', 'cv1');

        expect(result.success).toBe(false);
        expect(mockStorageService.delete).not.toHaveBeenCalled();
      });

      it('removes a same-name upload when the row no longer points to it, as after a photo removal', async () => {
        useTemplate(NO_SPOT);
        missOnFinalWrite();
        await service.generateAndStorePdf('user123', 'cv1');
        const uploaded = (
          mockStorageService.upload.mock.calls[0] as [Buffer, string]
        )[1];
        mockStorageService.delete.mockClear();
        // The export started from a row pointing at the file; the photo
        // removal then nulled the key and deleted the file
        mockPrismaService.cvMetadata.findUnique.mockImplementation(
          (args: { select?: unknown }) =>
            Promise.resolve({
              ...cvRow,
              pdf_storage_location_key: args.select ? null : uploaded,
            }),
        );

        await service.generateAndStorePdf('user123', 'cv1');

        expect(mockStorageService.delete).toHaveBeenCalledWith(uploaded);
      });

      it('does not delete the previous PDF', async () => {
        useTemplate(NO_SPOT);
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
          ...cvRow,
          pdf_storage_location_key: 'users/user123/cvs/cv_Apr_2020.pdf',
        });
        missOnFinalWrite();

        await service.generateAndStorePdf('user123', 'cv1');

        expect(mockStorageService.delete).not.toHaveBeenCalledWith(
          'users/user123/cvs/cv_Apr_2020.pdf',
        );
      });
    });

    it('exports a template with no photo spot normally, without a photo', async () => {
      useTemplate(NO_SPOT);

      const result = await service.generateAndStorePdf('user123', 'cv1');

      expect(result.success).toBe(true);
      expect(mockPdfGenerationService.generatePdf).toHaveBeenCalledTimes(1);
    });

    describe('the file a recruiter gets', () => {
      const exportWith = async (row: Record<string, unknown>) => {
        useTemplate(NO_SPOT);
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
          ...cvRow,
          ...row,
        });
        await service.generateAndStorePdf('user123', 'cv1');
        const [, path] = mockStorageService.upload.mock.calls[0] as [
          Buffer,
          string,
        ];
        const [, , , title] = mockPdfGenerationService.generatePdf.mock
          .calls[0] as [string, unknown, string, string];
        return { path, title };
      };

      it("is First_Last_Job_Title.pdf, in the CV's own folder, accents dropped, the company left out", async () => {
        const { path, title } = await exportWith({
          company_name: 'Acme',
          job_title: 'Senior Backend Engineer',
          preview_content: { about_me: { full_name: 'José Pérez' } },
        });

        expect(path).toBe(
          'users/user123/cvs/cv1/Jose_Perez_Senior_Backend_Engineer.pdf',
        );
        expect(title).toBe('José Pérez - Senior Backend Engineer');
      });

      it("takes the CV's target title when the CV is for no job", async () => {
        const { path, title } = await exportWith({
          preview_content: {
            about_me: {
              full_name: 'Ann Lee',
              target_job_title: 'Data Analyst',
            },
          },
        });

        expect(path).toBe('users/user123/cvs/cv1/Ann_Lee_Data_Analyst.pdf');
        expect(title).toBe('Ann Lee - Data Analyst');
      });

      it('is CV.pdf when the CV has neither a name nor a title', async () => {
        const { path, title } = await exportWith({ preview_content: {} });

        expect(path).toBe('users/user123/cvs/cv1/CV.pdf');
        expect(title).toBe('CV');
      });

      it('replaces a PDF stored under the old dated name', async () => {
        await exportWith({
          pdf_storage_location_key: 'users/user123/cvs/My_CV_Jan_2026_cv1.pdf',
        });

        expect(mockStorageService.delete).toHaveBeenCalledWith(
          'users/user123/cvs/My_CV_Jan_2026_cv1.pdf',
        );
      });
    });

    it('fails the export, and never prints the placeholder, when the photo cannot be read', async () => {
      useTemplate(WITH_SPOT);
      mockUserPhotoService.dataUriFor.mockRejectedValue(
        new Error('storage down'),
      );

      const result = await service.generateAndStorePdf('user123', 'cv1');

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(InternalServerErrorException);
      }
      expect(mockPdfGenerationService.generatePdf).not.toHaveBeenCalled();
    });

    it('never reads the photo for a template with no photo spot, in the export or the thumbnail, even when the read would fail', async () => {
      useTemplate(NO_SPOT);
      mockUserPhotoService.dataUriFor.mockRejectedValue(
        new Error('storage down'),
      );
      mockPrismaService.$executeRaw.mockResolvedValue(1);

      const pdf = await service.generateAndStorePdf('user123', 'cv1');
      const thumbnail = await service.generateCvThumbnail('user123', 'cv1');

      expect(pdf.success).toBe(true);
      expect(thumbnail.success).toBe(true);
      expect(mockUserPhotoService.dataUriFor).not.toHaveBeenCalled();
    });

    it("renders the thumbnail with the user's photo", async () => {
      useTemplate(WITH_SPOT);
      mockUserPhotoService.dataUriFor.mockResolvedValue(UPLOAD);
      mockPrismaService.$executeRaw.mockResolvedValue(1);

      const result = await service.generateCvThumbnail('user123', 'cv1');

      expect(result.success).toBe(true);
      const html = (
        mockThumbnailGenerationService.generateThumbnail.mock.calls[0] as [
          string,
        ]
      )[0];
      expect(html).toContain(`src="${UPLOAD}"`);
    });

    it('shows the placeholder in a thumbnail of a user without a photo', async () => {
      useTemplate(WITH_SPOT);
      mockPrismaService.$executeRaw.mockResolvedValue(1);

      await service.generateCvThumbnail('user123', 'cv1');

      const html = (
        mockThumbnailGenerationService.generateThumbnail.mock.calls[0] as [
          string,
        ]
      )[0];
      expect(html).toContain(`src="${PLACEHOLDER_PHOTO}"`);
    });

    it('fails the thumbnail when the photo cannot be read', async () => {
      useTemplate(WITH_SPOT);
      mockUserPhotoService.dataUriFor.mockRejectedValue(
        new Error('storage down'),
      );

      const result = await service.generateCvThumbnail('user123', 'cv1');

      expect(result.success).toBe(false);
      expect(
        mockThumbnailGenerationService.generateThumbnail,
      ).not.toHaveBeenCalled();
    });

    describe('an export that replaces the one before', () => {
      const OLD_PDF = 'users/user123/cvs/cv_Apr_2020.pdf';

      const exportWith = async (previous: string | null) => {
        useTemplate(NO_SPOT);
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
          ...cvRow,
          pdf_storage_location_key: previous,
        });
        return service.generateAndStorePdf('user123', 'cv1');
      };

      it('deletes the previous file when the new name differs', async () => {
        const result = await exportWith(OLD_PDF);

        expect(result.success).toBe(true);
        expect(mockStorageService.delete).toHaveBeenCalledTimes(1);
        expect(mockStorageService.delete).toHaveBeenCalledWith(OLD_PDF);
        expect(
          mockPrismaService.cvMetadata.updateMany.mock.invocationCallOrder[0],
        ).toBeLessThan(mockStorageService.delete.mock.invocationCallOrder[0]);
      });

      it('does not delete when the name is the same, or there was no previous file', async () => {
        await exportWith(null);
        const newPath = (
          mockStorageService.upload.mock.calls[0] as [Buffer, string]
        )[1];
        expect(mockStorageService.delete).not.toHaveBeenCalled();

        await exportWith(newPath);

        expect(mockStorageService.delete).not.toHaveBeenCalled();
      });

      it('only warns when the previous file cannot be deleted', async () => {
        mockStorageService.delete.mockRejectedValueOnce(new Error('gone'));

        const result = await exportWith(OLD_PDF);

        expect(result.success).toBe(true);
        expect(mockLoggerService.warn).toHaveBeenCalledWith(
          expect.stringContaining(OLD_PDF),
        );
      });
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

      const existingCv = { id: cvId, template_id: 'old-template-id' };

      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(existingCv);
      mockTemplatesService.assertCanUseTemplate.mockResolvedValue(undefined);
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
      expect(mockTemplatesService.assertCanUseTemplate).toHaveBeenCalledWith(
        'new-template-id',
        auth0UserId,
      );
    });

    it('should return failure if template not found', async () => {
      const updateDto = {
        template_id: 'invalid-template-id',
      };

      mockPrismaService.cvMetadata.findUnique.mockResolvedValue({ id: cvId });
      mockTemplatesService.assertCanUseTemplate.mockRejectedValue(
        new NotFoundException('Template not found'),
      );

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

    it("should refuse another user's private template", async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
        id: cvId,
        template_id: 'old-template-id',
      });
      mockTemplatesService.assertCanUseTemplate.mockRejectedValue(
        new ForbiddenException('Template not found or access denied'),
      );

      const result = await service.patchCvMetadata(auth0UserId, cvId, {
        template_id: 'private-of-someone-else',
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(ForbiddenException);
      }
      expect(mockPrismaService.cvMetadata.update).not.toHaveBeenCalled();
    });

    it('should not check the template the CV already has', async () => {
      const existingCv = { id: cvId, template_id: 'same-template-id' };
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(existingCv);
      mockPrismaService.cvMetadata.update.mockResolvedValue(existingCv);
      mockTemplatesService.assertCanUseTemplate.mockRejectedValue(
        new ForbiddenException('Template not found or access denied'),
      );

      const result = await service.patchCvMetadata(auth0UserId, cvId, {
        template_id: 'same-template-id',
        cv_name: 'Renamed',
      });

      expect(result.success).toBe(true);
      expect(mockTemplatesService.assertCanUseTemplate).not.toHaveBeenCalled();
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

    describe('language', () => {
      const patchedData = (): Record<string, unknown> =>
        (
          mockPrismaService.cvMetadata.update.mock.calls[0] as [
            { data: Record<string, unknown> },
          ]
        )[0].data;

      const stored = (
        language: string | null,
        section_metadata: Record<string, { title: string }>,
      ) => {
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
          id: cvId,
          language,
          section_metadata,
        });
        mockPrismaService.cvMetadata.update.mockResolvedValue({ id: cvId });
      };

      it('swaps the default titles for the new language, keeps a changed one and goes back to a draft', async () => {
        stored(null, {
          about_me: { title: 'About Me' },
          experience: { title: 'Career' },
          education: { title: 'Education' },
        });

        await service.patchCvMetadata(auth0UserId, cvId, { language: 'es' });

        expect(patchedData()).toEqual({
          language: 'es',
          status: 'DRAFT',
          section_metadata: {
            about_me: { title: 'Sobre mí' },
            experience: { title: 'Career' },
            education: { title: 'Formación' },
          },
        });
      });

      it('reads the defaults of the stored language as the old ones', async () => {
        stored('es', {
          experience: { title: 'Experiencia' },
          skills: { title: 'Mis herramientas' },
        });

        await service.patchCvMetadata(auth0UserId, cvId, { language: 'en' });

        expect(patchedData()).toEqual({
          language: 'en',
          status: 'DRAFT',
          section_metadata: {
            experience: { title: 'Experience' },
            skills: { title: 'Mis herramientas' },
          },
        });
      });

      it('changes nothing when the language is the stored one', async () => {
        stored('es', { experience: { title: 'Experiencia' } });

        await service.patchCvMetadata(auth0UserId, cvId, {
          language: 'es',
          cv_name: 'Renamed',
        });

        expect(patchedData()).toEqual({ cv_name: 'Renamed' });
      });

      it('treats English as the stored language of a CV with none', async () => {
        stored(null, { experience: { title: 'Experience' } });

        await service.patchCvMetadata(auth0UserId, cvId, { language: 'en' });

        expect(patchedData()).toEqual({});
      });
    });

    describe('facets', () => {
      const patchedData = (): Record<string, unknown> =>
        (
          mockPrismaService.cvMetadata.update.mock.calls[0] as [
            { data: Record<string, unknown> },
          ]
        )[0].data;

      beforeEach(() => {
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
          id: cvId,
        });
        mockPrismaService.cvMetadata.update.mockResolvedValue({ id: cvId });
      });

      it('sets seniority from a job_title in the update', async () => {
        await service.patchCvMetadata(auth0UserId, cvId, {
          job_title: 'Junior Developer',
        });

        expect(patchedData()).toEqual({
          job_title: 'Junior Developer',
          seniority: 'entry',
        });
      });

      it('sets no seniority for an empty job_title', async () => {
        await service.patchCvMetadata(auth0UserId, cvId, { job_title: '' });

        expect(patchedData()).toEqual({ job_title: '', seniority: null });
      });

      it('leaves seniority and role alone without a job_title', async () => {
        await service.patchCvMetadata(auth0UserId, cvId, {
          cv_name: 'Renamed',
        });

        expect(patchedData()).toEqual({ cv_name: 'Renamed' });
      });

      it('writes the role category Tailor CV passes, null included', async () => {
        await service.patchCvMetadata(auth0UserId, cvId, {
          job_title: 'Engineering Manager',
          role_category: null,
        });

        expect(patchedData()).toEqual({
          job_title: 'Engineering Manager',
          seniority: 'mid',
          role_category: null,
        });
      });
    });
  });

  describe('trackDownload', () => {
    const auth0UserId = 'user123';
    const cvId = 'cv123';

    it('records the download with one raw update and no Prisma update', async () => {
      mockPrismaService.$executeRaw.mockResolvedValue(1);

      const result = await service.trackDownload(auth0UserId, cvId);

      expect(result.success).toBe(true);
      expect(mockPrismaService.$executeRaw).toHaveBeenCalledTimes(1);
      expect(mockPrismaService.cvMetadata.update).not.toHaveBeenCalled();
    });

    it('returns NotFoundException when no row matches the CV and user', async () => {
      mockPrismaService.$executeRaw.mockResolvedValue(0);

      const result = await service.trackDownload(auth0UserId, cvId);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(NotFoundException);
      }
      expect(mockPrismaService.cvMetadata.update).not.toHaveBeenCalled();
    });
  });

  describe('deleteCv', () => {
    beforeEach(() => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
        id: 'cv1',
        pdf_storage_location_key: null,
        thumbnail_storage_location_key: null,
      });
    });

    it('lets go of its photo file after the row is gone', async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValueOnce({
        id: 'cv1',
        pdf_storage_location_key: null,
        thumbnail_storage_location_key: null,
        photo_storage_key: 'users/user123/photos/p.jpg',
      });

      const result = await service.deleteCv('user123', 'cv1');

      expect(result.success).toBe(true);
      expect(mockUserPhotoService.releaseFile).toHaveBeenCalledWith(
        'user123',
        'users/user123/photos/p.jpg',
      );
      expect(
        mockPrismaService.cvMetadata.delete.mock.invocationCallOrder[0],
      ).toBeLessThan(
        mockUserPhotoService.releaseFile.mock.invocationCallOrder[0],
      );
    });

    it('does not touch photo files when the CV is not found', async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValueOnce(null);

      const result = await service.deleteCv('user123', 'cv1');

      expect(result.success).toBe(false);
      expect(mockUserPhotoService.releaseFile).not.toHaveBeenCalled();
    });

    it('cancels its thumbnail generations and deletes only its own thumbnail file', async () => {
      mockStorageService.getPathFromUrl.mockImplementation(fromBucketUrl);
      mockPrismaService.cvMetadata.findUnique.mockResolvedValueOnce({
        id: 'cv1',
        pdf_storage_location_key: null,
        thumbnail_storage_location_key: `${BUCKET}thumbnails/user123/cvs/cv-cv1-abc.webp`,
      });
      await service.deleteCv('user123', 'cv1');
      expect(
        mockThumbnailDebounceService.cancelPendingGeneration,
      ).toHaveBeenCalledWith('cv1');
      expect(mockStorageService.delete).toHaveBeenCalledWith(
        'thumbnails/user123/cvs/cv-cv1-abc.webp',
      );

      mockStorageService.delete.mockClear();
      mockPrismaService.cvMetadata.findUnique.mockResolvedValueOnce({
        id: 'cv1',
        pdf_storage_location_key: null,
        thumbnail_storage_location_key: `${BUCKET}thumbnails/public/templates/template-1.jpg`,
      });
      await service.deleteCv('user123', 'cv1');
      expect(mockStorageService.delete).not.toHaveBeenCalled();
    });

    it('answers NotFoundException for a CV deleted between the read and the delete', async () => {
      mockPrismaService.cvMetadata.delete.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Record to delete not found', {
          code: 'P2025',
          clientVersion: 'test',
        }),
      );

      const result = await service.deleteCv('user123', 'cv1');

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(NotFoundException);
      }
    });

    it('answers InternalServerErrorException for any other delete failure', async () => {
      mockPrismaService.cvMetadata.delete.mockRejectedValueOnce(
        new Error('connection lost'),
      );

      const result = await service.deleteCv('user123', 'cv1');

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(InternalServerErrorException);
      }
    });
  });

  describe('updateCvStatus', () => {
    const auth0UserId = 'user123';
    const cvId = 'cv123';
    const revision = new Date('2026-11-01T10:00:00.000Z');

    const updateFrom = async (current: CvStatus, next: CvStatus) => {
      mockPrismaService.cvMetadata.findFirst.mockResolvedValue({
        id: cvId,
        status: current,
        updated_at: revision,
      });
      mockPrismaService.cvMetadata.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
        id: cvId,
        status: next,
      });
      return service.updateCvStatus(auth0UserId, cvId, next);
    };

    /** The write, conditional on the status that was read. */
    const writeOf = (current: CvStatus, data: Record<string, unknown>) => ({
      where: {
        id: cvId,
        auth0_user_id: auth0UserId,
        status: current,
        updated_at: revision,
      },
      // updated_at stays, so an archive does not lock an open editor
      data: { ...data, updated_at: revision },
    });

    it('keeps the status an archive replaces, and returns the fresh row', async () => {
      const result = await updateFrom(CvStatus.FINALIZED, CvStatus.ARCHIVED);

      expect(result).toEqual({
        success: true,
        data: { id: cvId, status: CvStatus.ARCHIVED },
      });
      expect(mockPrismaService.cvMetadata.updateMany).toHaveBeenCalledWith(
        writeOf(CvStatus.FINALIZED, {
          status: CvStatus.ARCHIVED,
          status_before_archive: CvStatus.FINALIZED,
        }),
      );
      expect(mockPrismaService.cvMetadata.findUnique).toHaveBeenCalledWith({
        where: { id: cvId },
      });
    });

    it('leaves the kept status alone when the CV is archived already', async () => {
      await updateFrom(CvStatus.ARCHIVED, CvStatus.ARCHIVED);

      expect(mockPrismaService.cvMetadata.updateMany).toHaveBeenCalledWith(
        writeOf(CvStatus.ARCHIVED, { status: CvStatus.ARCHIVED }),
      );
    });

    it('clears the kept status when the CV leaves ARCHIVED', async () => {
      await updateFrom(CvStatus.ARCHIVED, CvStatus.DRAFT);

      expect(mockPrismaService.cvMetadata.updateMany).toHaveBeenCalledWith(
        writeOf(CvStatus.ARCHIVED, {
          status: CvStatus.DRAFT,
          status_before_archive: null,
        }),
      );
    });

    it('writes only the status between other statuses', async () => {
      await updateFrom(CvStatus.DRAFT, CvStatus.FINALIZED);

      expect(mockPrismaService.cvMetadata.updateMany).toHaveBeenCalledWith(
        writeOf(CvStatus.DRAFT, { status: CvStatus.FINALIZED }),
      );
    });

    it('reads again when the status changed between the read and the write', async () => {
      mockPrismaService.cvMetadata.findFirst
        .mockResolvedValueOnce({
          id: cvId,
          status: CvStatus.DRAFT,
          updated_at: revision,
        })
        .mockResolvedValueOnce({
          id: cvId,
          status: CvStatus.FINALIZED,
          updated_at: revision,
        });
      mockPrismaService.cvMetadata.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 });
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue({
        id: cvId,
        status: CvStatus.ARCHIVED,
      });

      const result = await service.updateCvStatus(
        auth0UserId,
        cvId,
        CvStatus.ARCHIVED,
      );

      expect(result.success).toBe(true);
      expect(mockPrismaService.cvMetadata.updateMany).toHaveBeenCalledTimes(2);
      expect(mockPrismaService.cvMetadata.updateMany).toHaveBeenLastCalledWith(
        writeOf(CvStatus.FINALIZED, {
          status: CvStatus.ARCHIVED,
          status_before_archive: CvStatus.FINALIZED,
        }),
      );
    });

    it('answers 409 when the status keeps changing', async () => {
      mockPrismaService.cvMetadata.findFirst.mockResolvedValue({
        id: cvId,
        status: CvStatus.DRAFT,
      });
      mockPrismaService.cvMetadata.updateMany.mockResolvedValue({ count: 0 });

      const result = await service.updateCvStatus(
        auth0UserId,
        cvId,
        CvStatus.ARCHIVED,
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(ConflictException);
      }
      expect(mockPrismaService.cvMetadata.updateMany).toHaveBeenCalledTimes(3);
      expect(mockPrismaService.cvMetadata.findUnique).not.toHaveBeenCalled();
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
      expect(mockPrismaService.cvMetadata.updateMany).not.toHaveBeenCalled();
    });
  });
  describe('jobFieldsForPosting', () => {
    const posting = {
      title: 'Engineer',
      company: 'Globex',
      description: 'Build things.',
      url: 'https://jobs.example/1',
      source: 'adzuna',
    };

    it("returns a provider posting's fields", async () => {
      mockPrismaService.jobPosting.findUnique.mockResolvedValue(posting);
      mockPrismaService.userJobState.findUnique.mockResolvedValue(null);

      expect(await service.jobFieldsForPosting('user123', 'p1')).toEqual({
        job_title: 'Engineer',
        company_name: 'Globex',
        job_description: 'Build things.',
        job_post_url: 'https://jobs.example/1',
      });
    });

    it("answers null for a posting another user pasted, which has no state row of the caller's", async () => {
      mockPrismaService.jobPosting.findUnique.mockResolvedValue({
        ...posting,
        source: MANUAL_POSTING_SOURCE,
      });
      mockPrismaService.userJobState.findUnique.mockResolvedValue(null);

      expect(await service.jobFieldsForPosting('user123', 'p1')).toBeNull();
    });

    it('returns a pasted posting to the user who has a state row for it', async () => {
      mockPrismaService.jobPosting.findUnique.mockResolvedValue({
        ...posting,
        source: MANUAL_POSTING_SOURCE,
      });
      mockPrismaService.userJobState.findUnique.mockResolvedValue({
        custom_description: ' My edit ',
      });

      expect(
        (await service.jobFieldsForPosting('user123', 'p1'))?.job_description,
      ).toBe('My edit');
    });
  });

  describe('getCvWithTemplate', () => {
    const CV = { id: 'cv-1', cv_name: 'Frontend CV', template: { id: 't-1' } };

    beforeEach(() => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(CV);
    });

    it('names the posting a tailor wrote onto the CV', async () => {
      mockPrismaService.userJobState.findFirst.mockResolvedValue({
        posting_id: 'posting-1',
      });

      const result = await service.getCvWithTemplate('user-1', 'cv-1');

      expect(result).toEqual({
        success: true,
        data: { ...CV, posting_id: 'posting-1' },
      });
      expect(mockPrismaService.userJobState.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { auth0_user_id: 'user-1', tailored_cv_id: 'cv-1' },
        }),
      );
      expect(mockPrismaService.cvApplication.findMany).not.toHaveBeenCalled();
    });

    it('falls back to the posting of its applications when they name just one', async () => {
      mockPrismaService.userJobState.findFirst.mockResolvedValue(null);
      mockPrismaService.cvApplication.findMany.mockResolvedValue([
        { posting_id: 'posting-2' },
      ]);

      const result = await service.getCvWithTemplate('user-1', 'cv-1');

      expect(result).toEqual({
        success: true,
        data: { ...CV, posting_id: 'posting-2' },
      });
    });

    it('names no posting when its applications were made from several', async () => {
      mockPrismaService.userJobState.findFirst.mockResolvedValue(null);
      mockPrismaService.cvApplication.findMany.mockResolvedValue([
        { posting_id: 'a' },
        { posting_id: 'b' },
      ]);

      const result = await service.getCvWithTemplate('user-1', 'cv-1');

      expect(result).toEqual({
        success: true,
        data: { ...CV, posting_id: null },
      });
    });

    it('still returns the CV, with no posting, when resolving the posting throws', async () => {
      mockPrismaService.userJobState.findFirst.mockRejectedValue(
        new Error('db down'),
      );

      const result = await service.getCvWithTemplate('user-1', 'cv-1');

      expect(result).toEqual({
        success: true,
        data: { ...CV, posting_id: null },
      });
      expect(mockLoggerService.warn).toHaveBeenCalledWith({
        message: expect.stringContaining('db down') as unknown,
        stack: expect.stringContaining('db down') as unknown,
      });
    });
  });

  describe('expected_updated_at (a save from a stale editor)', () => {
    const REVISION = new Date('2026-10-29T10:00:00.000Z');
    const STALE = '2026-10-29T09:59:59.000Z';
    const SAVED = { id: 'cv-1', updated_at: new Date('2026-10-29T10:05:00Z') };

    beforeEach(() => {
      mockPrismaService.$transaction.mockImplementation(
        (run: (tx: unknown) => unknown) => run(mockPrismaService),
      );
      mockPrismaService.cvMetadata.findUnique.mockReset();
      mockPrismaService.cvMetadata.updateMany.mockReset();
      mockPrismaService.cvMetadata.update.mockReset();
    });

    describe('updateCvContent', () => {
      const payload = { preview_content: { summary: 'New' } };
      const readRow = () =>
        mockPrismaService.cvMetadata.findUnique
          .mockResolvedValueOnce({
            preview_content: {},
            section_metadata: {},
            updated_at: REVISION,
          })
          .mockResolvedValue(SAVED);

      it('writes when the revision matches', async () => {
        readRow();
        mockPrismaService.cvMetadata.updateMany.mockResolvedValue({ count: 1 });

        const result = await service.updateCvContent('user-1', 'cv-1', {
          ...payload,
          expected_updated_at: REVISION.toISOString(),
        });

        expect(result).toEqual({ success: true, data: SAVED });
        expect(mockPrismaService.cvMetadata.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              id: 'cv-1',
              auth0_user_id: 'user-1',
              updated_at: REVISION,
            },
          }),
        );
      });

      it('refuses with a 409 and writes nothing when the revision differs', async () => {
        readRow();

        const result = await service.updateCvContent('user-1', 'cv-1', {
          ...payload,
          expected_updated_at: STALE,
        });

        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error).toBeInstanceOf(ConflictException);
          expect(result.error.message).toBe('This CV changed elsewhere.');
        }
        expect(mockPrismaService.cvMetadata.updateMany).not.toHaveBeenCalled();
        // A stale editor is not retried: the CV was read once.
        expect(mockPrismaService.cvMetadata.findUnique).toHaveBeenCalledTimes(
          1,
        );
      });

      it('skips the check when no revision is sent', async () => {
        readRow();
        mockPrismaService.cvMetadata.updateMany.mockResolvedValue({ count: 1 });

        const result = await service.updateCvContent('user-1', 'cv-1', payload);

        expect(result.success).toBe(true);
        expect(mockPrismaService.cvMetadata.updateMany).toHaveBeenCalledTimes(
          1,
        );
      });

      it('replaces section_metadata instead of merging it', async () => {
        mockPrismaService.cvMetadata.findUnique
          .mockResolvedValueOnce({
            preview_content: {},
            section_metadata: {
              summary: { title: 'A' },
              skills: { title: 'B' },
            },
            updated_at: REVISION,
          })
          .mockResolvedValue(SAVED);
        mockPrismaService.cvMetadata.updateMany.mockResolvedValue({ count: 1 });

        await service.updateCvContent('user-1', 'cv-1', {
          section_metadata: { summary: { title: 'A' } },
        });

        const { data } = mockPrismaService.cvMetadata.updateMany.mock
          .calls[0][0] as { data: Record<string, unknown> };
        expect(data.section_metadata).toEqual({ summary: { title: 'A' } });
      });
    });

    describe('updateCvCustomization', () => {
      const cv = {
        id: 'cv-1',
        template_id: 't-1',
        style_overrides: {},
        updated_at: REVISION,
      };

      it('writes, conditional on the revision it read, when it matches', async () => {
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cv);
        mockPrismaService.cvMetadata.update.mockResolvedValue(SAVED);

        const result = await service.updateCvCustomization('user-1', 'cv-1', {
          section_order: ['summary'],
          expected_updated_at: REVISION.toISOString(),
        });

        expect(result).toEqual({ success: true, data: SAVED });
        expect(mockPrismaService.cvMetadata.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              id: 'cv-1',
              auth0_user_id: 'user-1',
              updated_at: REVISION,
            },
          }),
        );
      });

      it('refuses with a 409 and writes nothing when the revision differs', async () => {
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cv);

        const result = await service.updateCvCustomization('user-1', 'cv-1', {
          section_order: ['summary'],
          expected_updated_at: STALE,
        });

        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error).toBeInstanceOf(ConflictException);
        }
        expect(mockPrismaService.cvMetadata.update).not.toHaveBeenCalled();
      });

      it('refuses with a 409 when a save lands between the read and the write', async () => {
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cv);
        mockPrismaService.cvMetadata.update.mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError('not found', {
            code: 'P2025',
            clientVersion: 'test',
          }),
        );

        const result = await service.updateCvCustomization('user-1', 'cv-1', {
          section_order: ['summary'],
          expected_updated_at: REVISION.toISOString(),
        });

        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error).toBeInstanceOf(ConflictException);
        }
      });

      it('skips the check when no revision is sent', async () => {
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cv);
        mockPrismaService.cvMetadata.update.mockResolvedValue(SAVED);

        await service.updateCvCustomization('user-1', 'cv-1', {
          section_order: ['summary'],
        });

        expect(mockPrismaService.cvMetadata.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'cv-1', auth0_user_id: 'user-1' },
          }),
        );
      });

      describe('style_overrides', () => {
        const styled = {
          ...cv,
          style_overrides: { colors: { primary: '#111', accent: '#222' } },
        };
        const savedOverrides = async (
          customization: Parameters<typeof service.updateCvCustomization>[2],
        ) => {
          mockPrismaService.cvMetadata.findUnique.mockResolvedValue(styled);
          mockPrismaService.cvMetadata.update.mockResolvedValue(SAVED);
          await service.updateCvCustomization('user-1', 'cv-1', customization);
          const { data } = mockPrismaService.cvMetadata.update.mock
            .calls[0][0] as { data: Record<string, unknown> };
          return data.style_overrides;
        };

        it('clears the stored overrides when {} is sent', async () => {
          expect(await savedOverrides({ style_overrides: {} })).toEqual({});
        });

        it('keeps a removed key removed', async () => {
          expect(
            await savedOverrides({
              style_overrides: { colors: { primary: '#111' } },
            }),
          ).toEqual({ colors: { primary: '#111' } });
        });

        it('leaves the stored overrides alone when none are sent', async () => {
          expect(
            await savedOverrides({ section_order: ['summary'] }),
          ).toBeUndefined();
        });

        it('uses only the incoming overrides when the template changes', async () => {
          mockTemplatesService.assertCanUseTemplate.mockResolvedValue(
            undefined,
          );
          expect(
            await savedOverrides({
              template_id: 't-2',
              style_overrides: { font: { size: 10 } },
            }),
          ).toEqual({ font: { size: 10 } });
        });

        it('clears the overrides when the template changes without any', async () => {
          mockTemplatesService.assertCanUseTemplate.mockResolvedValue(
            undefined,
          );
          expect(await savedOverrides({ template_id: 't-2' })).toEqual({});
        });

        it("refuses another user's private template and writes nothing", async () => {
          mockPrismaService.cvMetadata.findUnique.mockResolvedValue(styled);
          mockTemplatesService.assertCanUseTemplate.mockRejectedValue(
            new ForbiddenException('Template not found or access denied'),
          );

          const result = await service.updateCvCustomization('user-1', 'cv-1', {
            template_id: 't-private',
          });

          expect(
            mockTemplatesService.assertCanUseTemplate,
          ).toHaveBeenCalledWith('t-private', 'user-1');
          expect(result.success).toBe(false);
          if (!result.success) {
            expect(result.error).toBeInstanceOf(ForbiddenException);
          }
          expect(mockPrismaService.cvMetadata.update).not.toHaveBeenCalled();
        });

        it('does not check the template the CV already has', async () => {
          mockPrismaService.cvMetadata.findUnique.mockResolvedValue(styled);
          mockPrismaService.cvMetadata.update.mockResolvedValue(SAVED);
          mockTemplatesService.assertCanUseTemplate.mockRejectedValue(
            new ForbiddenException('Template not found or access denied'),
          );

          const result = await service.updateCvCustomization('user-1', 'cv-1', {
            template_id: styled.template_id,
          });

          expect(result.success).toBe(true);
          expect(
            mockTemplatesService.assertCanUseTemplate,
          ).not.toHaveBeenCalled();
        });
      });
    });

    describe.each(['patchCvMetadata', 'updateCvMetadata'] as const)(
      '%s',
      (method) => {
        const cv = { id: 'cv-1', cv_name: 'Old', updated_at: REVISION };

        it('writes when the revision matches', async () => {
          mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cv);
          mockPrismaService.cvMetadata.update.mockResolvedValue(SAVED);

          const result = await service[method]('user-1', 'cv-1', {
            cv_name: 'New',
            expected_updated_at: REVISION.toISOString(),
          });

          expect(result).toEqual({ success: true, data: SAVED });
        });

        it('refuses with a 409 and writes nothing when the revision differs', async () => {
          mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cv);

          const result = await service[method]('user-1', 'cv-1', {
            cv_name: 'New',
            expected_updated_at: STALE,
          });

          expect(result.success).toBe(false);
          if (!result.success) {
            expect(result.error).toBeInstanceOf(ConflictException);
          }
          expect(mockPrismaService.cvMetadata.update).not.toHaveBeenCalled();
        });

        it('skips the check when no revision is sent', async () => {
          mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cv);
          mockPrismaService.cvMetadata.update.mockResolvedValue(SAVED);

          const result = await service[method]('user-1', 'cv-1', {
            cv_name: 'New',
          });

          expect(result.success).toBe(true);
        });
      },
    );

    describe('updateCvMetadata with a favorite toggle alone', () => {
      const cv = { id: 'cv-1', cv_name: 'Old', updated_at: REVISION };

      it('keeps updated_at, and writes only while the revision it read stands', async () => {
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cv);
        mockPrismaService.cvMetadata.update.mockResolvedValue(SAVED);

        await service.updateCvMetadata('user-1', 'cv-1', { is_favorite: true });

        expect(mockPrismaService.cvMetadata.update).toHaveBeenCalledWith({
          where: { id: 'cv-1', auth0_user_id: 'user-1', updated_at: REVISION },
          data: { is_favorite: true, updated_at: REVISION },
        });
      });

      it('bumps updated_at when the body also renames the CV', async () => {
        mockPrismaService.cvMetadata.findUnique.mockResolvedValue(cv);
        mockPrismaService.cvMetadata.update.mockResolvedValue(SAVED);

        await service.updateCvMetadata('user-1', 'cv-1', {
          is_favorite: true,
          cv_name: 'New',
        });

        const [{ data }] = mockPrismaService.cvMetadata.update.mock.calls[0];
        expect(data).not.toHaveProperty('updated_at');
      });
    });
  });
});
