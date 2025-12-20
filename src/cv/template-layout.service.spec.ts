import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, ForbiddenException } from '@nestjs/common';
import { TemplateLayoutService } from './template-layout.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { LayoutValidationService } from './layout-validation.service';
import * as fc from 'fast-check';

describe('TemplateLayoutService', () => {
  let service: TemplateLayoutService;
  let prismaService: PrismaService;
  let layoutValidationService: LayoutValidationService;
  let loggerService: LoggerService;

  const mockPrismaService = {
    template: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };

  const mockLayoutValidationService = {
    validateLayout: jest.fn(),
  };

  const mockLoggerService = {
    setPath: jest.fn(),
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplateLayoutService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: LayoutValidationService,
          useValue: mockLayoutValidationService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
      ],
    }).compile();

    service = module.get<TemplateLayoutService>(TemplateLayoutService);
    prismaService = module.get<PrismaService>(PrismaService);
    layoutValidationService = module.get<LayoutValidationService>(
      LayoutValidationService,
    );
    loggerService = module.get<LoggerService>(LoggerService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getLayout', () => {
    it('should return layout HTML for existing template', async () => {
      const templateId = 'test-template-id';
      const layoutHtml = '<div>Test Layout</div>';

      mockPrismaService.template.findUnique.mockResolvedValue({
        layout_html: layoutHtml,
      });

      const result = await service.getLayout(templateId);

      expect(result).toBe(layoutHtml);
      expect(mockPrismaService.template.findUnique).toHaveBeenCalledWith({
        where: { id: templateId },
        select: { layout_html: true },
      });
    });

    it('should throw NotFoundException if template does not exist', async () => {
      const templateId = 'non-existent-id';

      mockPrismaService.template.findUnique.mockResolvedValue(null);

      await expect(service.getLayout(templateId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('setLayout', () => {
    it('should set layout HTML when validation passes', async () => {
      const templateId = 'test-template-id';
      const userId = 'test-user-id';
      const layoutHtml = '<div>Valid Layout</div>';

      mockPrismaService.template.findUnique.mockResolvedValue({
        auth0_user_id: userId,
        is_public: false,
      });

      mockLayoutValidationService.validateLayout.mockReturnValue({
        isValid: true,
        errors: [],
      });

      mockPrismaService.template.update.mockResolvedValue({});

      const result = await service.setLayout(templateId, layoutHtml, userId);

      expect(result.isValid).toBe(true);
      expect(mockLayoutValidationService.validateLayout).toHaveBeenCalledWith(
        layoutHtml,
      );
      expect(mockPrismaService.template.update).toHaveBeenCalledWith({
        where: { id: templateId },
        data: { layout_html: layoutHtml },
      });
    });

    it('should throw NotFoundException if template does not exist', async () => {
      const templateId = 'non-existent-id';
      const userId = 'test-user-id';
      const layoutHtml = '<div>Layout</div>';

      mockPrismaService.template.findUnique.mockResolvedValue(null);

      await expect(
        service.setLayout(templateId, layoutHtml, userId),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException if user does not own template', async () => {
      const templateId = 'test-template-id';
      const userId = 'test-user-id';
      const ownerId = 'different-user-id';
      const layoutHtml = '<div>Layout</div>';

      mockPrismaService.template.findUnique.mockResolvedValue({
        auth0_user_id: ownerId,
        is_public: false,
      });

      await expect(
        service.setLayout(templateId, layoutHtml, userId),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw BadRequestException if validation fails', async () => {
      const templateId = 'test-template-id';
      const userId = 'test-user-id';
      const layoutHtml = '<div>Invalid Layout</div>';

      mockPrismaService.template.findUnique.mockResolvedValue({
        auth0_user_id: userId,
        is_public: false,
      });

      mockLayoutValidationService.validateLayout.mockReturnValue({
        isValid: false,
        errors: ['Missing placeholder for section: experience'],
      });

      await expect(
        service.setLayout(templateId, layoutHtml, userId),
      ).rejects.toThrow('Layout validation failed');
    });
  });

  describe('deleteLayout', () => {
    it('should reset layout to default', async () => {
      const templateId = 'test-template-id';
      const userId = 'test-user-id';

      mockPrismaService.template.findUnique.mockResolvedValue({
        auth0_user_id: userId,
      });

      mockPrismaService.template.update.mockResolvedValue({});

      await service.deleteLayout(templateId, userId);

      expect(mockPrismaService.template.update).toHaveBeenCalledWith({
        where: { id: templateId },
        data: { layout_html: service.getDefaultLayout() },
      });
    });

    it('should throw NotFoundException if template does not exist', async () => {
      const templateId = 'non-existent-id';
      const userId = 'test-user-id';

      mockPrismaService.template.findUnique.mockResolvedValue(null);

      await expect(service.deleteLayout(templateId, userId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ForbiddenException if user does not own template', async () => {
      const templateId = 'test-template-id';
      const userId = 'test-user-id';
      const ownerId = 'different-user-id';

      mockPrismaService.template.findUnique.mockResolvedValue({
        auth0_user_id: ownerId,
      });

      await expect(service.deleteLayout(templateId, userId)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('getDefaultLayout', () => {
    it('should return default layout with all section placeholders', () => {
      const defaultLayout = service.getDefaultLayout();

      // Check that all 10 required sections are present
      const requiredSections = [
        'about_me',
        'summary',
        'experience',
        'education',
        'projects',
        'skills',
        'certifications',
        'awards',
        'publications',
        'volunteer_experience',
        'languages',
      ];

      for (const section of requiredSections) {
        expect(defaultLayout).toContain(`{{#> section "${section}"}}`);
        expect(defaultLayout).toContain('{{/section}}');
      }
    });
  });

  // Property-Based Tests

  describe('Property 4: Layout round-trip consistency', () => {
    /**
     * Feature: template-layout-section-architecture, Property 4: Layout round-trip consistency
     * For any valid layout HTML, setting it and then retrieving it should return
     * the exact same HTML without any section content mixed in
     * Validates: Requirements 1.4
     */
    it('should maintain layout HTML through set/get cycle', async () => {
      const testConfig = { numRuns: 100 };

      await fc.assert(
        fc.asyncProperty(
          fc.string({ minLength: 10, maxLength: 500 }),
          async (baseHtml) => {
            // Generate valid layout by adding all required placeholders
            const requiredSections = [
              'about_me',
              'summary',
              'experience',
              'education',
              'projects',
              'skills',
              'certifications',
              'awards',
              'publications',
              'volunteer_experience',
              'languages',
            ];

            let validLayout = `<div class="cv-container">${baseHtml}`;
            for (const section of requiredSections) {
              validLayout += `\n{{#> section "${section}"}}{{/section}}`;
            }
            validLayout += '\n</div>';

            const templateId = `template-${Math.random().toString(36).substring(7)}`;
            const userId = `user-${Math.random().toString(36).substring(7)}`;

            // Mock template exists and user owns it
            mockPrismaService.template.findUnique.mockResolvedValue({
              auth0_user_id: userId,
              is_public: false,
              layout_html: '',
            });

            // Mock validation passes
            mockLayoutValidationService.validateLayout.mockReturnValue({
              isValid: true,
              errors: [],
            });

            // Mock update
            mockPrismaService.template.update.mockResolvedValue({
              layout_html: validLayout,
            });

            // Set layout
            await service.setLayout(templateId, validLayout, userId);

            // Mock get layout
            mockPrismaService.template.findUnique.mockResolvedValue({
              layout_html: validLayout,
            });

            // Get layout
            const retrieved = await service.getLayout(templateId);

            // Verify round-trip consistency
            expect(retrieved).toBe(validLayout);
          },
        ),
        testConfig,
      );
    });
  });

  describe('Property 30: Layout tool validation enforcement', () => {
    /**
     * Feature: template-layout-section-architecture, Property 30: Layout tool validation enforcement
     * For any layout HTML submitted via set_layout tool, validation should run
     * before storage and reject invalid layouts
     * Validates: Requirements 7.1
     */
    it('should enforce validation before storing layout', async () => {
      const testConfig = { numRuns: 100 };

      await fc.assert(
        fc.asyncProperty(
          fc.string({ minLength: 10, maxLength: 200 }),
          fc.boolean(),
          async (layoutHtml, shouldBeValid) => {
            // Clear all mocks before each property test iteration
            jest.clearAllMocks();

            const templateId = `template-${Math.random().toString(36).substring(7)}`;
            const userId = `user-${Math.random().toString(36).substring(7)}`;

            // Mock template exists and user owns it
            mockPrismaService.template.findUnique.mockResolvedValue({
              auth0_user_id: userId,
              is_public: false,
            });

            // Mock validation result based on shouldBeValid
            mockLayoutValidationService.validateLayout.mockReturnValue({
              isValid: shouldBeValid,
              errors: shouldBeValid
                ? []
                : ['Missing placeholder for section: experience'],
            });

            if (shouldBeValid) {
              mockPrismaService.template.update.mockResolvedValue({});

              // Should succeed
              const result = await service.setLayout(
                templateId,
                layoutHtml,
                userId,
              );
              expect(result.isValid).toBe(true);
              expect(mockPrismaService.template.update).toHaveBeenCalled();
            } else {
              // Should throw BadRequestException
              await expect(
                service.setLayout(templateId, layoutHtml, userId),
              ).rejects.toThrow('Layout validation failed');

              // Update should NOT have been called
              expect(mockPrismaService.template.update).not.toHaveBeenCalled();
            }
          },
        ),
        testConfig,
      );
    });
  });

  describe('Property 5: Layout deletion reset', () => {
    /**
     * Feature: template-layout-section-architecture, Property 5: Layout deletion reset
     * For any template, deleting the layout should result in the layout_html being
     * reset to a default empty structure with all 10 section placeholders
     * Validates: Requirements 1.5
     */
    it('should reset layout to default with all placeholders on deletion', async () => {
      const testConfig = { numRuns: 100 };

      await fc.assert(
        fc.asyncProperty(
          fc.string({ minLength: 10, maxLength: 500 }),
          async (currentLayout) => {
            const templateId = `template-${Math.random().toString(36).substring(7)}`;
            const userId = `user-${Math.random().toString(36).substring(7)}`;

            // Mock template exists with current layout
            mockPrismaService.template.findUnique.mockResolvedValue({
              auth0_user_id: userId,
              layout_html: currentLayout,
            });

            let updatedLayout: string | undefined;
            mockPrismaService.template.update.mockImplementation(
              async ({ data }: any) => {
                updatedLayout = data.layout_html;
                return { layout_html: data.layout_html };
              },
            );

            // Delete layout
            await service.deleteLayout(templateId, userId);

            // Verify it was reset to default
            expect(updatedLayout).toBe(service.getDefaultLayout());

            // Verify default has all 10 placeholders
            const requiredSections = [
              'about_me',
              'summary',
              'experience',
              'education',
              'projects',
              'skills',
              'certifications',
              'awards',
              'publications',
              'volunteer_experience',
              'languages',
            ];

            for (const section of requiredSections) {
              expect(updatedLayout).toContain(`{{#> section "${section}"}}`);
            }
          },
        ),
        testConfig,
      );
    });
  });
});
