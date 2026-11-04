import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, ForbiddenException } from '@nestjs/common';
import { TemplateCssService } from './template-css.service';
import { PrismaService } from '../database/prisma.service';
import { CssValidationService } from './css-validation.service';
import type { StyleVariables } from './style-generation.service';
import { StyleGenerationService } from './style-generation.service';
import * as fc from 'fast-check';

describe('TemplateCssService', () => {
  let service: TemplateCssService;
  let prisma: PrismaService;
  let cssValidationService: CssValidationService;
  let styleGenerationService: StyleGenerationService;

  const mockUserId = 'user-123';
  const mockTemplateId = 'template-123';
  const mockStyleVariables: StyleVariables = {
    typography: {
      font_family_body: 'Inter',
      font_size_base: '14px',
    },
    colors: {
      primary: '#f59e0b',
      text: '#1f2937',
    },
    layout: {
      gap: '1rem',
      page_width: '210mm',
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplateCssService,
        {
          provide: PrismaService,
          useValue: {
            template: {
              findUnique: jest.fn(),
              update: jest.fn(),
            },
          },
        },
        {
          provide: CssValidationService,
          useValue: {
            validateCss: jest.fn(),
          },
        },
        {
          provide: StyleGenerationService,
          useValue: {
            isValidStyleVariables: jest.fn(),
            normalizeStyleVariables: jest.fn((vars) => vars),
          },
        },
      ],
    }).compile();

    service = module.get<TemplateCssService>(TemplateCssService);
    prisma = module.get<PrismaService>(PrismaService);
    cssValidationService =
      module.get<CssValidationService>(CssValidationService);
    styleGenerationService = module.get<StyleGenerationService>(
      StyleGenerationService,
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('Global CSS Methods', () => {
    describe('getGlobalCss', () => {
      it('should return global CSS for a template', async () => {
        const mockGlobalCss = '.header { color: var(--colors-primary); }';
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          global_css: mockGlobalCss,
          auth0_user_id: mockUserId,
        } as any);

        const result = await service.getGlobalCss(mockTemplateId, mockUserId);

        expect(result).toBe(mockGlobalCss);
        expect(prisma.template.findUnique).toHaveBeenCalledWith({
          where: { id: mockTemplateId },
          select: { global_css: true, auth0_user_id: true },
        });
      });

      it('should throw NotFoundException if template does not exist', async () => {
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue(null);

        await expect(
          service.getGlobalCss(mockTemplateId, mockUserId),
        ).rejects.toThrow(NotFoundException);
      });

      it('should throw ForbiddenException if user does not own template', async () => {
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          global_css: '',
          auth0_user_id: 'other-user',
        } as any);

        await expect(
          service.getGlobalCss(mockTemplateId, mockUserId),
        ).rejects.toThrow(ForbiddenException);
      });
    });

    describe('setGlobalCss', () => {
      it('should set global CSS when validation passes', async () => {
        const mockCss = '.header { color: var(--colors-primary); }';
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          auth0_user_id: mockUserId,
          style_variables: mockStyleVariables,
        } as any);
        jest.spyOn(cssValidationService, 'validateCss').mockReturnValue({
          isValid: true,
          errors: [],
        });
        jest.spyOn(prisma.template, 'update').mockResolvedValue({} as any);

        const result = await service.setGlobalCss(
          mockTemplateId,
          mockCss,
          mockUserId,
        );

        expect(result.success).toBe(true);
        expect(prisma.template.update).toHaveBeenCalledWith({
          where: { id: mockTemplateId },
          data: { global_css: mockCss },
        });
      });

      it('should return errors when validation fails', async () => {
        const mockCss = '.header { color: #ff0000; }'; // Hardcoded color
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          auth0_user_id: mockUserId,
          style_variables: mockStyleVariables,
        } as any);
        jest.spyOn(cssValidationService, 'validateCss').mockReturnValue({
          isValid: false,
          errors: [
            {
              code: 'HARDCODED_COLOR',
              message: 'Hardcoded color value',
            },
          ],
        });

        const result = await service.setGlobalCss(
          mockTemplateId,
          mockCss,
          mockUserId,
        );

        expect(result.success).toBe(false);
        expect(result.errors).toHaveLength(1);
        expect(prisma.template.update).not.toHaveBeenCalled();
      });

      it('should return the unsafe values instead of the structure message', async () => {
        const unsafe = {
          typography: {},
          colors: { text: '</style><script>1</script>' },
          layout: {},
        } as any;
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          auth0_user_id: mockUserId,
        } as any);
        jest
          .spyOn(styleGenerationService, 'isValidStyleVariables')
          .mockReturnValue(false);

        const result = await service.setStyleVariables(
          mockTemplateId,
          unsafe,
          mockUserId,
        );

        expect(result.success).toBe(false);
        expect(result.errors?.[0]).toContain('colors.text');
        expect(prisma.template.update).not.toHaveBeenCalled();
      });

      it('should throw ForbiddenException if user does not own template', async () => {
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          auth0_user_id: 'other-user',
          style_variables: mockStyleVariables,
        } as any);

        await expect(
          service.setGlobalCss(mockTemplateId, '', mockUserId),
        ).rejects.toThrow(ForbiddenException);
      });
    });

    describe('deleteGlobalCss', () => {
      it('should reset global CSS to empty string', async () => {
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          auth0_user_id: mockUserId,
        } as any);
        jest.spyOn(prisma.template, 'update').mockResolvedValue({} as any);

        await service.deleteGlobalCss(mockTemplateId, mockUserId);

        expect(prisma.template.update).toHaveBeenCalledWith({
          where: { id: mockTemplateId },
          data: { global_css: '' },
        });
      });

      it('should throw ForbiddenException if user does not own template', async () => {
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          auth0_user_id: 'other-user',
        } as any);

        await expect(
          service.deleteGlobalCss(mockTemplateId, mockUserId),
        ).rejects.toThrow(ForbiddenException);
      });
    });
  });

  describe('Section CSS Methods', () => {
    describe('getSectionCss', () => {
      it('should return section CSS if it exists', async () => {
        const mockSectionCss = '.experience { padding: var(--layout-gap); }';
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          section_css: { experience: mockSectionCss },
          auth0_user_id: mockUserId,
        } as any);

        const result = await service.getSectionCss(
          mockTemplateId,
          'experience',
          mockUserId,
        );

        expect(result).toBe(mockSectionCss);
      });

      it('should return empty string if section CSS does not exist', async () => {
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          section_css: {},
          auth0_user_id: mockUserId,
        } as any);

        const result = await service.getSectionCss(
          mockTemplateId,
          'experience',
          mockUserId,
        );

        expect(result).toBe('');
      });

      it('should throw ForbiddenException if user does not own template', async () => {
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          section_css: {},
          auth0_user_id: 'other-user',
        } as any);

        await expect(
          service.getSectionCss(mockTemplateId, 'experience', mockUserId),
        ).rejects.toThrow(ForbiddenException);
      });
    });

    describe('setSectionCss', () => {
      it('should set section CSS when validation passes', async () => {
        const mockCss = '.experience { padding: var(--layout-gap); }';
        const existingSectionCss = { skills: '.skills { margin: 1rem; }' };
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          auth0_user_id: mockUserId,
          style_variables: mockStyleVariables,
          section_css: existingSectionCss,
        } as any);
        jest.spyOn(cssValidationService, 'validateCss').mockReturnValue({
          isValid: true,
          errors: [],
        });
        jest.spyOn(prisma.template, 'update').mockResolvedValue({} as any);

        const result = await service.setSectionCss(
          mockTemplateId,
          'experience',
          mockCss,
          mockUserId,
        );

        expect(result.success).toBe(true);
        expect(prisma.template.update).toHaveBeenCalledWith({
          where: { id: mockTemplateId },
          data: {
            section_css: {
              skills: '.skills { margin: 1rem; }',
              experience: mockCss,
            },
          },
        });
      });

      it('should return errors when validation fails', async () => {
        const mockCss = '.experience { color: #ff0000; }'; // Hardcoded color
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          auth0_user_id: mockUserId,
          style_variables: mockStyleVariables,
          section_css: {},
        } as any);
        jest.spyOn(cssValidationService, 'validateCss').mockReturnValue({
          isValid: false,
          errors: [
            {
              code: 'HARDCODED_COLOR',
              message: 'Hardcoded color value',
            },
          ],
        });

        const result = await service.setSectionCss(
          mockTemplateId,
          'experience',
          mockCss,
          mockUserId,
        );

        expect(result.success).toBe(false);
        expect(result.errors).toHaveLength(1);
        expect(prisma.template.update).not.toHaveBeenCalled();
      });
    });

    describe('deleteSectionCss', () => {
      it('should remove section from section_css JSON', async () => {
        const existingSectionCss = {
          experience: '.experience { padding: 1rem; }',
          skills: '.skills { margin: 1rem; }',
        };
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          auth0_user_id: mockUserId,
          section_css: existingSectionCss,
        } as any);
        jest.spyOn(prisma.template, 'update').mockResolvedValue({} as any);

        await service.deleteSectionCss(
          mockTemplateId,
          'experience',
          mockUserId,
        );

        expect(prisma.template.update).toHaveBeenCalledWith({
          where: { id: mockTemplateId },
          data: {
            section_css: {
              skills: '.skills { margin: 1rem; }',
            },
          },
        });
      });
    });

    describe('listSectionCss', () => {
      it('should return list of sections with custom CSS', async () => {
        const sectionCss = {
          experience: '.experience { padding: 1rem; }',
          skills: '.skills { margin: 1rem; }',
          education: '', // Empty should be filtered out
        };
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          section_css: sectionCss,
          auth0_user_id: mockUserId,
        } as any);

        const result = await service.listSectionCss(mockTemplateId, mockUserId);

        expect(result).toEqual(['experience', 'skills']);
      });

      it('should return empty array if no sections have CSS', async () => {
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          section_css: {},
          auth0_user_id: mockUserId,
        } as any);

        const result = await service.listSectionCss(mockTemplateId, mockUserId);

        expect(result).toEqual([]);
      });
    });
  });

  describe('Style Variable Methods', () => {
    describe('getStyleVariables', () => {
      it('should return style variables for a template', async () => {
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          style_variables: mockStyleVariables,
          auth0_user_id: mockUserId,
        } as any);

        const result = await service.getStyleVariables(
          mockTemplateId,
          mockUserId,
        );

        expect(result).toEqual(mockStyleVariables);
      });

      it('should throw ForbiddenException if user does not own template', async () => {
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          style_variables: mockStyleVariables,
          auth0_user_id: 'other-user',
        } as any);

        await expect(
          service.getStyleVariables(mockTemplateId, mockUserId),
        ).rejects.toThrow(ForbiddenException);
      });
    });

    describe('setStyleVariables', () => {
      it('should set style variables when validation passes', async () => {
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          auth0_user_id: mockUserId,
        } as any);
        jest
          .spyOn(styleGenerationService, 'isValidStyleVariables')
          .mockReturnValue(true);
        jest.spyOn(prisma.template, 'update').mockResolvedValue({} as any);

        const result = await service.setStyleVariables(
          mockTemplateId,
          mockStyleVariables,
          mockUserId,
        );

        expect(result.success).toBe(true);
        expect(prisma.template.update).toHaveBeenCalledWith({
          where: { id: mockTemplateId },
          data: { style_variables: mockStyleVariables },
        });
      });

      it('should return errors when validation fails', async () => {
        const invalidVariables = { colors: {} } as any;
        jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
          auth0_user_id: mockUserId,
        } as any);
        jest
          .spyOn(styleGenerationService, 'isValidStyleVariables')
          .mockReturnValue(false);

        const result = await service.setStyleVariables(
          mockTemplateId,
          invalidVariables,
          mockUserId,
        );

        expect(result.success).toBe(false);
        expect(result.errors).toHaveLength(1);
        expect(prisma.template.update).not.toHaveBeenCalled();
      });
    });
  });

  // ==================== PROPERTY-BASED TESTS ====================

  describe('Property 22: Section CSS isolation', () => {
    /**
     * **Feature: template-layout-section-architecture, Property 22: Section CSS isolation**
     *
     * For any section CSS, it should be stored separately in the section_css JSON
     * and correctly scoped to that section during composition.
     *
     * **Validates: Requirements 5.2**
     */
    it('should isolate section CSS without affecting other sections', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            targetSection: fc.constantFrom(
              'experience',
              'skills',
              'education',
              'projects',
            ),
            targetCss: fc.string().filter((s) => s.trim().length > 0),
            otherSections: fc.dictionary(
              fc.constantFrom(
                'experience',
                'skills',
                'education',
                'projects',
                'summary',
              ),
              fc.string().filter((s) => s.trim().length > 0),
              { minKeys: 1, maxKeys: 3 },
            ),
          }),
          async ({ targetSection, targetCss, otherSections }) => {
            // Ensure target section is not in other sections
            delete otherSections[targetSection];

            // Skip if no other sections
            if (Object.keys(otherSections).length === 0) {
              return true;
            }

            // Setup: Create initial state with other sections
            jest.spyOn(prisma.template, 'findUnique').mockResolvedValue({
              auth0_user_id: mockUserId,
              style_variables: mockStyleVariables,
              section_css: { ...otherSections },
            } as any);

            jest.spyOn(cssValidationService, 'validateCss').mockReturnValue({
              isValid: true,
              errors: [],
            });

            let capturedSectionCss: Record<string, string> = {};
            jest.spyOn(prisma.template, 'update').mockResolvedValue({
              id: mockTemplateId,
              section_css: {},
            } as any);

            // Capture the section_css from the update call
            (prisma.template.update as jest.Mock).mockImplementation(
              async (args: any) => {
                capturedSectionCss = args.data.section_css;
                return {
                  id: mockTemplateId,
                  section_css: capturedSectionCss,
                } as any;
              },
            );

            // Action: Set target section CSS
            await service.setSectionCss(
              mockTemplateId,
              targetSection,
              targetCss,
              mockUserId,
            );

            // Verification: Target section should be updated
            expect(capturedSectionCss[targetSection]).toBe(targetCss);

            // Verification: Other sections should remain unchanged
            for (const [sectionName, expectedCss] of Object.entries(
              otherSections,
            )) {
              expect(capturedSectionCss[sectionName]).toBe(expectedCss);
            }

            return true;
          },
        ),
        { numRuns: 100 },
      );
    });
  });
});
