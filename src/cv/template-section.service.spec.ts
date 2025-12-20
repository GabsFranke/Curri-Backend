import { Test, TestingModule } from '@nestjs/testing';
import {
  TemplateSectionService,
  SectionResult,
  SectionStatus,
} from './template-section.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { AutoFixService } from './auto-fix.service';
import { SectionValidationService } from './section-validation.service';
import {
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import * as fc from 'fast-check';

describe('TemplateSectionService', () => {
  let service: TemplateSectionService;
  let prismaService: PrismaService;
  let autoFixService: AutoFixService;
  let sectionValidationService: SectionValidationService;

  const mockPrismaService = {
    template: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };

  const mockAutoFixService = {
    autoFix: jest.fn(),
  };

  const mockSectionValidationService = {
    validateSection: jest.fn(),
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
        TemplateSectionService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: AutoFixService, useValue: mockAutoFixService },
        {
          provide: SectionValidationService,
          useValue: mockSectionValidationService,
        },
        { provide: LoggerService, useValue: mockLoggerService },
      ],
    }).compile();

    service = module.get<TemplateSectionService>(TemplateSectionService);
    prismaService = module.get<PrismaService>(PrismaService);
    autoFixService = module.get<AutoFixService>(AutoFixService);
    sectionValidationService = module.get<SectionValidationService>(
      SectionValidationService,
    );

    // Reset mocks
    jest.clearAllMocks();
  });

  describe('getSection', () => {
    it('should return section HTML when section exists', async () => {
      const templateId = 'template-123';
      const sectionName = 'experience';
      const sectionHtml = '<div>Experience content</div>';

      mockPrismaService.template.findUnique.mockResolvedValue({
        sections: { experience: sectionHtml },
      });

      const result = await service.getSection(templateId, sectionName);

      expect(result).toBe(sectionHtml);
      expect(mockPrismaService.template.findUnique).toHaveBeenCalledWith({
        where: { id: templateId },
        select: { sections: true },
      });
    });

    it('should return empty string when section not set', async () => {
      const templateId = 'template-123';
      const sectionName = 'experience';

      mockPrismaService.template.findUnique.mockResolvedValue({
        sections: {},
      });

      const result = await service.getSection(templateId, sectionName);

      expect(result).toBe('');
    });

    it('should throw NotFoundException when template does not exist', async () => {
      mockPrismaService.template.findUnique.mockResolvedValue(null);

      await expect(
        service.getSection('nonexistent', 'experience'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException for invalid section name', async () => {
      await expect(
        service.getSection('template-123', 'invalid_section'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('setSection', () => {
    const templateId = 'template-123';
    const userId = 'user-123';
    const sectionName = 'experience';
    const html = '<div>New content</div>';

    beforeEach(() => {
      mockPrismaService.template.findUnique.mockResolvedValue({
        auth0_user_id: userId,
        sections: {},
      });

      mockAutoFixService.autoFix.mockReturnValue({
        html: html,
        appliedFixes: [],
      });

      mockSectionValidationService.validateSection.mockReturnValue({
        isValid: true,
        errors: [],
      });

      mockPrismaService.template.update.mockResolvedValue({});
    });

    it('should successfully set section with auto-fixes and validation', async () => {
      const appliedFixes = ['Added data-deletable-item'];
      mockAutoFixService.autoFix.mockReturnValue({
        html: html,
        appliedFixes,
      });

      const result = await service.setSection(
        templateId,
        sectionName,
        html,
        userId,
      );

      expect(result.success).toBe(true);
      expect(result.appliedFixes).toEqual(appliedFixes);
      expect(result.errors).toEqual([]);
      expect(mockAutoFixService.autoFix).toHaveBeenCalledWith(
        html,
        sectionName,
      );
      expect(mockSectionValidationService.validateSection).toHaveBeenCalledWith(
        sectionName,
        html,
      );
      expect(mockPrismaService.template.update).toHaveBeenCalled();
    });

    it('should throw NotFoundException when template does not exist', async () => {
      mockPrismaService.template.findUnique.mockResolvedValue(null);

      await expect(
        service.setSection(templateId, sectionName, html, userId),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException when user does not own template', async () => {
      mockPrismaService.template.findUnique.mockResolvedValue({
        auth0_user_id: 'different-user',
        sections: {},
      });

      await expect(
        service.setSection(templateId, sectionName, html, userId),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw BadRequestException when validation fails', async () => {
      mockSectionValidationService.validateSection.mockReturnValue({
        isValid: false,
        errors: ['Missing data-deletable-item'],
      });

      await expect(
        service.setSection(templateId, sectionName, html, userId),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for invalid section name', async () => {
      await expect(
        service.setSection(templateId, 'invalid_section', html, userId),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('deleteSection', () => {
    const templateId = 'template-123';
    const userId = 'user-123';
    const sectionName = 'experience';

    beforeEach(() => {
      mockPrismaService.template.findUnique.mockResolvedValue({
        auth0_user_id: userId,
        sections: {
          experience: '<div>Content</div>',
          skills: '<div>Skills</div>',
        },
      });

      mockPrismaService.template.update.mockResolvedValue({});
    });

    it('should successfully delete section', async () => {
      await service.deleteSection(templateId, sectionName, userId);

      expect(mockPrismaService.template.update).toHaveBeenCalledWith({
        where: { id: templateId },
        data: {
          sections: { skills: '<div>Skills</div>' }, // experience removed
        },
      });
    });

    it('should throw NotFoundException when template does not exist', async () => {
      mockPrismaService.template.findUnique.mockResolvedValue(null);

      await expect(
        service.deleteSection(templateId, sectionName, userId),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException when user does not own template', async () => {
      mockPrismaService.template.findUnique.mockResolvedValue({
        auth0_user_id: 'different-user',
        sections: {},
      });

      await expect(
        service.deleteSection(templateId, sectionName, userId),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw BadRequestException for invalid section name', async () => {
      await expect(
        service.deleteSection(templateId, 'invalid_section', userId),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('listSections', () => {
    it('should return status for all 10 sections', async () => {
      const templateId = 'template-123';

      mockPrismaService.template.findUnique.mockResolvedValue({
        sections: {
          experience: '<div>Experience</div>',
          skills: '<div>Skills</div>',
        },
        section_css: {
          experience: '.experience { color: red; }',
        },
      });

      const result = await service.listSections(templateId);

      expect(result).toHaveLength(11); // 11 sections total
      expect(result).toEqual(
        expect.arrayContaining([
          {
            name: 'experience',
            filled: true,
            hasCustomCss: true,
            type: 'array',
          },
          {
            name: 'skills',
            filled: true,
            hasCustomCss: false,
            type: 'singleton',
          },
          {
            name: 'education',
            filled: false,
            hasCustomCss: false,
            type: 'array',
          },
        ]),
      );
    });

    it('should throw NotFoundException when template does not exist', async () => {
      mockPrismaService.template.findUnique.mockResolvedValue(null);

      await expect(service.listSections('nonexistent')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ==================== PROPERTY-BASED TESTS ====================

  describe('Property 7: Section round-trip consistency', () => {
    /**
     * Feature: template-layout-section-architecture, Property 7: Section round-trip consistency
     *
     * For any section and any valid HTML content, setting the section and then
     * retrieving it should return the same HTML (after auto-fixes are applied)
     *
     * Validates: Requirements 2.2
     */
    it('should maintain section HTML through set/get cycle', async () => {
      const testConfig = { numRuns: 100 };

      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(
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
          ),
          fc.string({ minLength: 10, maxLength: 500 }),
          async (sectionName, htmlContent) => {
            const templateId = `test-template-${Date.now()}-${Math.random()}`;
            const userId = 'test-user';
            const fixedHtml = `<div data-editable data-path="test">${htmlContent}</div>`;

            // Setup mocks
            mockPrismaService.template.findUnique.mockResolvedValue({
              auth0_user_id: userId,
              sections: {},
            });

            mockAutoFixService.autoFix.mockReturnValue({
              html: fixedHtml,
              appliedFixes: [],
            });

            mockSectionValidationService.validateSection.mockReturnValue({
              isValid: true,
              errors: [],
            });

            let storedSections: Record<string, string> = {};
            mockPrismaService.template.update.mockImplementation(
              async ({ data }) => {
                storedSections = data.sections as Record<string, string>;
                return {};
              },
            );

            // Set section
            await service.setSection(
              templateId,
              sectionName,
              htmlContent,
              userId,
            );

            // Mock getSection to return stored value
            mockPrismaService.template.findUnique.mockResolvedValue({
              sections: storedSections,
            });

            // Get section
            const retrieved = await service.getSection(templateId, sectionName);

            // Should match the fixed HTML (after auto-fixes)
            expect(retrieved).toBe(fixedHtml);
          },
        ),
        testConfig,
      );
    });
  });

  describe('Property 6: Section storage isolation', () => {
    /**
     * Feature: template-layout-section-architecture, Property 6: Section storage isolation
     *
     * For any section and any HTML content, setting that section should not modify
     * the layout_html or any other section's content
     *
     * Validates: Requirements 2.1
     */
    it('should not affect other sections when setting one section', async () => {
      const testConfig = { numRuns: 100 };

      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(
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
          ),
          fc.string({ minLength: 10, maxLength: 200 }),
          fc.dictionary(
            fc.constantFrom(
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
            ),
            fc.string(),
          ),
          async (targetSection, newHtml, initialSections) => {
            const templateId = `test-template-${Date.now()}-${Math.random()}`;
            const userId = 'test-user';

            // Setup initial state
            const initialSectionsCopy: Record<string, string> = {
              ...initialSections,
            };
            let currentSections: Record<string, string> = {
              ...initialSections,
            };

            mockPrismaService.template.findUnique.mockResolvedValue({
              auth0_user_id: userId,
              sections: currentSections,
            });

            mockAutoFixService.autoFix.mockReturnValue({
              html: newHtml,
              appliedFixes: [],
            });

            mockSectionValidationService.validateSection.mockReturnValue({
              isValid: true,
              errors: [],
            });

            mockPrismaService.template.update.mockImplementation(
              async ({ data }) => {
                currentSections = data.sections as Record<string, string>;
                return {};
              },
            );

            // Set the target section
            await service.setSection(
              templateId,
              targetSection,
              newHtml,
              userId,
            );

            // Verify other sections unchanged
            for (const [sectionName, expectedHtml] of Object.entries(
              initialSectionsCopy,
            )) {
              if (sectionName !== targetSection) {
                expect(currentSections[sectionName]).toBe(expectedHtml);
              }
            }

            // Verify target section was updated
            expect(currentSections[targetSection]).toBe(newHtml);
          },
        ),
        testConfig,
      );
    });
  });

  describe('Property 10: Section validation enforcement', () => {
    /**
     * Feature: template-layout-section-architecture, Property 10: Section validation enforcement
     *
     * For any section HTML that violates section-specific contracts, the system
     * should reject it before storing and return specific validation errors
     *
     * Validates: Requirements 2.5
     */
    it('should reject invalid section HTML before storing', async () => {
      const testConfig = { numRuns: 100 };

      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(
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
          ),
          fc.string({ minLength: 10, maxLength: 200 }),
          async (sectionName, invalidHtml) => {
            const templateId = `test-template-${Date.now()}-${Math.random()}`;
            const userId = 'test-user';

            mockPrismaService.template.findUnique.mockResolvedValue({
              auth0_user_id: userId,
              sections: {},
            });

            mockAutoFixService.autoFix.mockReturnValue({
              html: invalidHtml,
              appliedFixes: [],
            });

            // Simulate validation failure
            mockSectionValidationService.validateSection.mockReturnValue({
              isValid: false,
              errors: ['Validation error: invalid structure'],
            });

            // Should throw BadRequestException
            await expect(
              service.setSection(templateId, sectionName, invalidHtml, userId),
            ).rejects.toThrow(BadRequestException);

            // Verify update was NOT called
            expect(mockPrismaService.template.update).not.toHaveBeenCalled();
          },
        ),
        testConfig,
      );
    });
  });

  describe('Property 8: Section deletion isolation', () => {
    /**
     * Feature: template-layout-section-architecture, Property 8: Section deletion isolation
     *
     * For any template with multiple filled sections, deleting one section should
     * clear only that section's content while preserving all other sections and the layout
     *
     * Validates: Requirements 2.3
     */
    it('should only delete target section without affecting others', async () => {
      const testConfig = { numRuns: 100 };

      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(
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
          ),
          fc.dictionary(
            fc.constantFrom(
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
            ),
            fc.string(),
          ),
          async (targetSection, initialSections) => {
            const templateId = `test-template-${Date.now()}-${Math.random()}`;
            const userId = 'test-user';

            const initialSectionsCopy: Record<string, string> = {
              ...initialSections,
            };
            let currentSections: Record<string, string> = {
              ...initialSections,
            };

            mockPrismaService.template.findUnique.mockResolvedValue({
              auth0_user_id: userId,
              sections: currentSections,
            });

            mockPrismaService.template.update.mockImplementation(
              async ({ data }) => {
                currentSections = data.sections as Record<string, string>;
                return {};
              },
            );

            // Delete the target section
            await service.deleteSection(templateId, targetSection, userId);

            // Verify target section was deleted
            expect(currentSections[targetSection]).toBeUndefined();

            // Verify other sections unchanged
            for (const [sectionName, expectedHtml] of Object.entries(
              initialSectionsCopy,
            )) {
              if (sectionName !== targetSection) {
                expect(currentSections[sectionName]).toBe(expectedHtml);
              }
            }
          },
        ),
        testConfig,
      );
    });
  });

  describe('Property 9: Section list accuracy', () => {
    /**
     * Feature: template-layout-section-architecture, Property 9: Section list accuracy
     *
     * For any template state, listing sections should return accurate filled/empty
     * status for all 10 sections that matches the actual stored data
     *
     * Validates: Requirements 2.4
     */
    it('should accurately report section status', async () => {
      const testConfig = { numRuns: 100 };

      await fc.assert(
        fc.asyncProperty(
          fc.dictionary(
            fc.constantFrom(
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
            ),
            fc.string({ minLength: 1 }),
          ),
          fc.dictionary(
            fc.constantFrom(
              'header',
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
            ),
            fc.string({ minLength: 1 }),
          ),
          async (sections, sectionCss) => {
            const templateId = `test-template-${Date.now()}-${Math.random()}`;

            // Filter out undefined values
            const filteredSections: Record<string, string> = {};
            for (const [key, value] of Object.entries(sections)) {
              if (value !== undefined) {
                filteredSections[key] = value;
              }
            }

            const filteredSectionCss: Record<string, string> = {};
            for (const [key, value] of Object.entries(sectionCss)) {
              if (value !== undefined) {
                filteredSectionCss[key] = value;
              }
            }

            mockPrismaService.template.findUnique.mockResolvedValue({
              sections: filteredSections,
              section_css: filteredSectionCss,
            });

            const result = await service.listSections(templateId);

            // Verify each section status matches actual data
            for (const status of result) {
              const actualHtml = filteredSections[status.name];
              const actualCss = filteredSectionCss[status.name];

              const expectedFilled =
                !!actualHtml && actualHtml.trim().length > 0;
              const expectedHasCss = !!actualCss && actualCss.trim().length > 0;

              expect(status.filled).toBe(expectedFilled);
              expect(status.hasCustomCss).toBe(expectedHasCss);
            }
          },
        ),
        testConfig,
      );
    });
  });
});
