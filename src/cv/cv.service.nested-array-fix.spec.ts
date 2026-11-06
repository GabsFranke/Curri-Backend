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

describe('CvService - Nested Array Deletion Fix', () => {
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

  describe('smartDeepMerge - Comprehensive Nested Array Fix', () => {
    it('should fix about_me.links deletion bug', () => {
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
        summary: 'Experienced developer',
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

      // Verify other about_me fields are preserved
      expect(result.about_me.full_name).toBe('John Doe');
      expect(result.about_me.email).toBe('john@example.com');
    });

    it('should handle skills.categorized.skill_list deletion (regression test)', () => {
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
            {
              category_name: 'Frameworks',
              skill_list: ['React', 'Vue', 'Angular'],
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
            {
              category_name: 'Frameworks',
              skill_list: ['React', 'Angular'], // Removed Vue
            },
          ],
        },
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      expect(result.skills.categorized).toHaveLength(2);
      expect(result.skills.categorized![0].skill_list).toEqual([
        'JavaScript',
        'Python',
        'Rust',
      ]);
      expect(result.skills.categorized![0].skill_list).not.toContain(
        'TypeScript',
      );
      expect(result.skills.categorized![1].skill_list).toEqual([
        'React',
        'Angular',
      ]);
      expect(result.skills.categorized![1].skill_list).not.toContain('Vue');
    });

    it('should handle experience.highlights deletion', () => {
      const current: CvPreviewContentType = {
        about_me: { full_name: 'John Doe' },
        summary: '',
        experience: [
          {
            job_title: 'Senior Developer',
            company_name: 'Tech Corp',
            start_date: '2020-01',
            end_date: '2023-12',
            description: 'Led development team',
            highlights: [
              'Built scalable microservices',
              'Mentored junior developers',
              'Improved system performance by 40%',
            ],
          },
        ],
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
        experience: [
          {
            job_title: 'Senior Developer',
            company_name: 'Tech Corp',
            start_date: '2020-01',
            end_date: '2023-12',
            description: 'Led development team',
            highlights: [
              'Built scalable microservices',
              'Improved system performance by 40%', // Removed middle highlight
            ],
          },
        ],
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      expect(result.experience[0].highlights).toHaveLength(2);
      expect(result.experience[0].highlights![0]).toBe(
        'Built scalable microservices',
      );
      expect(result.experience[0].highlights![1]).toBe(
        'Improved system performance by 40%',
      );
      expect(result.experience[0].highlights).not.toContain(
        'Mentored junior developers',
      );
    });

    it('should handle projects.technologies_used deletion', () => {
      const current: CvPreviewContentType = {
        about_me: { full_name: 'John Doe' },
        summary: '',
        experience: [],
        education: [],
        projects: [
          {
            project_name: 'E-commerce Platform',
            role: 'Lead Developer',
            start_date: '2021-01',
            end_date: '2021-06',
            description: 'Built full-stack e-commerce solution',
            technologies_used: ['React', 'Node.js', 'MongoDB', 'Docker', 'AWS'],
          },
        ],
        skills: { categorized: [] },
        certifications: [],
        awards: [],
        publications: [],
        volunteer_experience: [],
        languages: [],
      };

      const updates = {
        projects: [
          {
            project_name: 'E-commerce Platform',
            role: 'Lead Developer',
            start_date: '2021-01',
            end_date: '2021-06',
            description: 'Built full-stack e-commerce solution',
            technologies_used: ['React', 'Node.js', 'MongoDB', 'AWS'], // Removed Docker
          },
        ],
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      expect(result.projects![0].technologies_used).toHaveLength(4);
      expect(result.projects![0].technologies_used).toEqual([
        'React',
        'Node.js',
        'MongoDB',
        'AWS',
      ]);
      expect(result.projects![0].technologies_used).not.toContain('Docker');
    });

    it('should handle multiple nested array deletions in one update', () => {
      const current: CvPreviewContentType = {
        about_me: {
          full_name: 'John Doe',
          links: [
            { key: 'LinkedIn', value: 'linkedin.com/in/john' },
            { key: 'GitHub', value: 'github.com/john' },
          ],
        },
        summary: '',
        experience: [
          {
            job_title: 'Developer',
            company_name: 'Tech Co',
            start_date: '2020-01',
            end_date: '2023-12',
            description: 'Developer role',
            highlights: ['Built features', 'Fixed bugs', 'Wrote tests'],
          },
        ],
        education: [],
        projects: [],
        skills: {
          categorized: [
            {
              category_name: 'Languages',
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
          links: [{ key: 'LinkedIn', value: 'linkedin.com/in/john' }], // Removed GitHub
        },
        experience: [
          {
            job_title: 'Developer',
            company_name: 'Tech Co',
            start_date: '2020-01',
            end_date: '2023-12',
            description: 'Developer role',
            highlights: ['Built features', 'Wrote tests'], // Removed middle item
          },
        ],
        skills: {
          categorized: [
            {
              category_name: 'Languages',
              skill_list: ['JavaScript', 'Python'], // Removed TypeScript
            },
          ],
        },
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      // Check about_me.links
      expect(result.about_me.links).toHaveLength(1);
      expect(result.about_me.links![0].key).toBe('LinkedIn');

      // Check experience.highlights
      expect(result.experience[0].highlights).toHaveLength(2);
      expect(result.experience[0].highlights).not.toContain('Fixed bugs');

      // Check skills.categorized.skill_list
      expect(result.skills.categorized![0].skill_list).toHaveLength(2);
      expect(result.skills.categorized![0].skill_list).not.toContain(
        'TypeScript',
      );
    });

    it('should handle edge cases - empty arrays and null values', () => {
      const current: CvPreviewContentType = {
        about_me: {
          full_name: 'John Doe',
          links: [
            { key: 'LinkedIn', value: 'linkedin.com/in/john' },
            { key: 'GitHub', value: 'github.com/john' },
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
          links: [], // Clear all links
        },
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      expect(result.about_me.links).toHaveLength(0);
      expect(result.about_me.links).toEqual([]);
    });

    it('should preserve non-array fields during object updates', () => {
      const current: CvPreviewContentType = {
        about_me: {
          full_name: 'John Doe',
          email: 'john@example.com',
          phone: '555-1234',
          links: [
            { key: 'LinkedIn', value: 'linkedin.com/in/john' },
            { key: 'GitHub', value: 'github.com/john' },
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
          email: 'john.doe@newemail.com', // Update email
          links: [{ key: 'LinkedIn', value: 'linkedin.com/in/john-updated' }], // Update link and remove GitHub
        },
      } as DeepPartial<CvPreviewContentType>;

      const result = service['deepMergeContent'](current, updates);

      // Check that email was updated
      expect(result.about_me.email).toBe('john.doe@newemail.com');

      // Check that phone was preserved
      expect(result.about_me.phone).toBe('555-1234');

      // Check that links array was handled correctly
      expect(result.about_me.links).toHaveLength(1);
      expect(result.about_me.links![0].value).toBe(
        'linkedin.com/in/john-updated',
      );

      // Check that full_name was preserved
      expect(result.about_me.full_name).toBe('John Doe');
    });
  });
});
