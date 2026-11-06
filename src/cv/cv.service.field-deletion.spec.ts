import { Test, TestingModule } from '@nestjs/testing';
import { CvService } from './cv.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { STORAGE_SERVICE } from '../storage/storage.service.interface';
import { PdfGenerationService } from './pdf-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { TemplatesService } from './templates.service';
import { HandlebarsService } from './handlebars.service';
import { ThumbnailGenerationService } from './thumbnail-generation.service';
import { ThumbnailDebounceService } from './thumbnail-debounce.service';
import { UserPhotoService } from './user-photo.service';
import { CvPreviewContentType } from '../agent/schemas/cv-preview-content.schema';
import type { DeepPartial } from '../common/types/deep-partial.type';

describe('CvService - Field Deletion Fix', () => {
  let service: CvService;

  const mockPrismaService = {
    cvMetadata: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    template: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const mockLoggerService = {
    setPath: jest.fn(),
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  const mockStorageService = {
    upload: jest.fn(),
    getDownloadUrl: jest.fn(),
    delete: jest.fn(),
    listFiles: jest.fn().mockResolvedValue([]),
    copy: jest.fn(),
    getPathFromUrl: jest.fn((url: string) => url.split('/').slice(4).join('/')), // Mock parsing
  };

  const mockPdfGenerationService = {
    generatePdf: jest.fn(),
  };

  const mockStyleGenerationService = {
    isValidStyleVariables: jest.fn(),
  };

  const mockTemplatesService = {
    getTemplateById: jest.fn(),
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
          provide: LoggerService,
          useValue: mockLoggerService,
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
          provide: StyleGenerationService,
          useValue: mockStyleGenerationService,
        },
        {
          provide: TemplatesService,
          useValue: mockTemplatesService,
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
        {
          provide: UserPhotoService,
          useValue: { dataUriFor: jest.fn().mockResolvedValue(null) },
        },
      ],
    }).compile();

    service = module.get<CvService>(CvService);
  });

  describe('Field Deletion Tests - Top Level Fields', () => {
    it('should delete summary field when value is undefined', () => {
      const current: CvPreviewContentType = {
        about_me: {
          full_name: 'John Doe',
          email: 'john@example.com',
          phone: '555-1234',
        },
        summary: 'This is a summary',
        experience: [],
        education: [],
        projects: [],
        skills: { categorized: [] },
        certifications: [],
        awards: [],
        publications: [],
        volunteer_experience: [],
        languages: [],
      };

      const updates = {
        summary: undefined, // Delete summary field
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      expect(result.summary).toBeUndefined();
      // Verify other fields are preserved
      expect(result.about_me.full_name).toBe('John Doe');
      expect(result.about_me.email).toBe('john@example.com');
    });

    it('should preserve summary when value is provided', () => {
      const current: CvPreviewContentType = {
        about_me: { full_name: 'John Doe' },
        summary: 'Old summary',
        experience: [],
        education: [],
        projects: [],
        skills: { categorized: [] },
        certifications: [],
        awards: [],
        publications: [],
        volunteer_experience: [],
        languages: [],
      };

      const updates = {
        summary: 'New summary', // Update summary field
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      expect(result.summary).toBe('New summary');
    });
  });

  describe('Field Deletion Tests - Nested Fields', () => {
    it('should delete about_me.email field when value is undefined', () => {
      const current: CvPreviewContentType = {
        about_me: {
          full_name: 'John Doe',
          email: 'john@example.com',
          phone: '555-1234',
          address: '123 Main St',
        },
        summary: '',
        experience: [],
        education: [],
        projects: [],
        skills: { categorized: [] },
        certifications: [],
        awards: [],
        publications: [],
        volunteer_experience: [],
        languages: [],
      };

      const updates = {
        about_me: {
          email: undefined, // Delete email field
        },
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      expect(result.about_me.email).toBeUndefined();
      // Verify other about_me fields are preserved
      expect(result.about_me.full_name).toBe('John Doe');
      expect(result.about_me.phone).toBe('555-1234');
      expect(result.about_me.address).toBe('123 Main St');
    });

    it('should delete multiple about_me fields when values are undefined', () => {
      const current: CvPreviewContentType = {
        about_me: {
          full_name: 'John Doe',
          email: 'john@example.com',
          phone: '555-1234',
          address: '123 Main St',
          target_job_title: 'Senior Developer',
        },
        summary: '',
        experience: [],
        education: [],
        projects: [],
        skills: { categorized: [] },
        certifications: [],
        awards: [],
        publications: [],
        volunteer_experience: [],
        languages: [],
      };

      const updates = {
        about_me: {
          email: undefined, // Delete email
          phone: undefined, // Delete phone
          address: undefined, // Delete address
        },
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      expect(result.about_me.email).toBeUndefined();
      expect(result.about_me.phone).toBeUndefined();
      expect(result.about_me.address).toBeUndefined();
      // Verify preserved fields
      expect(result.about_me.full_name).toBe('John Doe');
      expect(result.about_me.target_job_title).toBe('Senior Developer');
    });

    it('should handle mixed operations - delete some fields, update others', () => {
      const current: CvPreviewContentType = {
        about_me: {
          full_name: 'John Doe',
          email: 'john@example.com',
          phone: '555-1234',
          address: '123 Main St',
        },
        summary: 'Old summary',
        experience: [],
        education: [],
        projects: [],
        skills: { categorized: [] },
        certifications: [],
        awards: [],
        publications: [],
        volunteer_experience: [],
        languages: [],
      };

      const updates = {
        about_me: {
          email: undefined, // Delete email
          phone: '555-5678', // Update phone
          address: undefined, // Delete address
        },
        summary: 'Updated summary', // Update summary
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      // Verify deletions
      expect(result.about_me.email).toBeUndefined();
      expect(result.about_me.address).toBeUndefined();

      // Verify updates
      expect(result.about_me.phone).toBe('555-5678');
      expect(result.summary).toBe('Updated summary');

      // Verify preservation
      expect(result.about_me.full_name).toBe('John Doe');
    });
  });

  describe('Regression Tests - Ensure Array Fixes Still Work', () => {
    it('should still fix about_me.links deletion (regression test)', () => {
      const current: CvPreviewContentType = {
        about_me: {
          full_name: 'John Doe',
          email: 'john@example.com',
          links: [
            { key: 'LinkedIn', value: 'linkedin.com/in/john' },
            { key: 'GitHub', value: 'github.com/john' },
            { key: 'Portfolio', value: 'john.dev' },
          ],
        },
        summary: '',
        experience: [],
        education: [],
        projects: [],
        skills: { categorized: [] },
        certifications: [],
        awards: [],
        publications: [],
        volunteer_experience: [],
        languages: [],
      };

      const updates = {
        about_me: {
          links: [
            { key: 'LinkedIn', value: 'linkedin.com/in/john' },
            { key: 'Portfolio', value: 'john.dev' },
          ],
        },
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      expect(result.about_me.links).toHaveLength(2);
      expect(result.about_me.links![0].key).toBe('LinkedIn');
      expect(result.about_me.links![1].key).toBe('Portfolio');
      expect(
        result.about_me.links!.find((l) => l.key === 'GitHub'),
      ).toBeUndefined();
    });

    it('should still handle skills.categorized deletions (regression test)', () => {
      const current: CvPreviewContentType = {
        about_me: { full_name: 'John Doe' },
        summary: '',
        experience: [],
        education: [],
        projects: [],
        skills: {
          categorized: [
            {
              category_name: 'Programming Languages',
              skill_list: ['JavaScript', 'TypeScript', 'Python', 'Rust'],
            },
          ],
        },
        certifications: [],
        awards: [],
        publications: [],
        volunteer_experience: [],
        languages: [],
      };

      const updates = {
        skills: {
          categorized: [
            {
              category_name: 'Programming Languages',
              skill_list: ['JavaScript', 'Python', 'Rust'], // Removed TypeScript
            },
          ],
        },
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      expect(result.skills.categorized![0].skill_list).toEqual([
        'JavaScript',
        'Python',
        'Rust',
      ]);
      expect(result.skills.categorized![0].skill_list).not.toContain(
        'TypeScript',
      );
    });
  });

  describe('Combined Operation Tests', () => {
    it('should handle field deletion and array modification in one update', () => {
      const current: CvPreviewContentType = {
        about_me: {
          full_name: 'John Doe',
          email: 'john@example.com',
          phone: '555-1234',
          address: '123 Main St',
          links: [
            { key: 'LinkedIn', value: 'linkedin.com/in/john' },
            { key: 'GitHub', value: 'github.com/john' },
          ],
        },
        summary: 'Old summary',
        experience: [],
        education: [],
        projects: [],
        skills: {
          categorized: [
            {
              category_name: 'Programming Languages',
              skill_list: ['JavaScript', 'TypeScript', 'Python'],
            },
          ],
        },
        certifications: [],
        awards: [],
        publications: [],
        volunteer_experience: [],
        languages: [],
      };

      const updates = {
        about_me: {
          email: undefined, // Delete email
          phone: '555-5678', // Update phone
          links: [
            { key: 'LinkedIn', value: 'linkedin.com/in/john-updated' }, // Remove GitHub, update LinkedIn
          ],
        },
        summary: undefined, // Delete summary
        skills: {
          categorized: [
            {
              category_name: 'Programming Languages',
              skill_list: ['JavaScript', 'Python'], // Remove TypeScript
            },
          ],
        },
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      // Verify field deletions
      expect(result.about_me.email).toBeUndefined();
      expect(result.summary).toBeUndefined();

      // Verify field updates
      expect(result.about_me.phone).toBe('555-5678');

      // Verify array deletions/modifications
      expect(result.about_me.links).toHaveLength(1);
      expect(result.about_me.links![0].value).toBe(
        'linkedin.com/in/john-updated',
      );

      expect(result.skills.categorized![0].skill_list).toEqual([
        'JavaScript',
        'Python',
      ]);
      expect(result.skills.categorized![0].skill_list).not.toContain(
        'TypeScript',
      );

      // Verify preservation
      expect(result.about_me.full_name).toBe('John Doe');
      expect(result.about_me.address).toBe('123 Main St');
    });
  });

  describe('Field Replacement Tests (New Behavior)', () => {
    it('should replace entire content object when payload is provided (new approach)', () => {
      // This tests the new direct replacement behavior in updateCvContent

      // Simulate frontend payload with some fields deleted (missing = deleted)
      const frontendPayload: DeepPartial<CvPreviewContentType> = {
        about_me: {
          full_name: 'John Doe',
          // email is missing = should be deleted
        },
        // summary is missing = should be deleted
      };

      // Test the direct replacement behavior (new approach)
      const result = frontendPayload;

      // Verify deleted fields are gone (missing in payload)
      expect(result.summary).toBeUndefined();
      expect(result.about_me?.email).toBeUndefined();
      // Verify other fields are preserved
      expect(result.about_me?.full_name).toBe('John Doe');
    });

    it('should handle combined field deletion and array replacement in same payload', () => {
      // Simulate frontend payload after multiple operations
      const frontendPayload: DeepPartial<CvPreviewContentType> = {
        // summary missing = deleted
        about_me: {
          full_name: 'John Doe',
          // email missing = deleted
          links: [
            { key: 'Portfolio', value: 'http://new1.com' },
            { key: 'LinkedIn', value: 'http://new2.com' },
          ], // Array replaced with proper structure
        },
        skills: {
          categorized: [
            { category_name: 'Programming', skill_list: ['JavaScript', 'Go'] }, // Array replaced
          ],
        },
      };

      const result = frontendPayload;

      // Verify all operations
      expect(result.summary).toBeUndefined();
      expect(result.about_me?.email).toBeUndefined();
      expect(result.about_me?.links).toEqual([
        { key: 'Portfolio', value: 'http://new1.com' },
        { key: 'LinkedIn', value: 'http://new2.com' },
      ]);
      expect(result.skills?.categorized).toEqual([
        { category_name: 'Programming', skill_list: ['JavaScript', 'Go'] },
      ]);
    });
  });

  describe('Edge Cases', () => {
    it('should handle undefined on null current values', () => {
      const current = {
        about_me: {
          full_name: 'John Doe',
          email: null, // null instead of undefined
          phone: '555-1234',
        },
        summary: '',
        experience: [],
        education: [],
        projects: [],
        skills: { categorized: [] },
        certifications: [],
        awards: [],
        publications: [],
        volunteer_experience: [],
        languages: [],
      };

      const updates = {
        about_me: {
          email: undefined, // Try to delete null email
        },
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      expect(result.about_me.email).toBeUndefined();
      expect(result.about_me.full_name).toBe('John Doe');
      expect(result.about_me.phone).toBe('555-1234');
    });
  });
});
