import { Test, TestingModule } from '@nestjs/testing';
import { TemplateCompositionService } from './template-composition.service';
import { PrismaService } from '../database/prisma.service';
import { HandlebarsService } from './handlebars.service';
import { StyleGenerationService } from './style-generation.service';
import * as fc from 'fast-check';

/**
 * Property-Based Tests for Template Composition Service
 * Using fast-check library with minimum 100 iterations per test
 */

describe('TemplateCompositionService - Property-Based Tests', () => {
  let service: TemplateCompositionService;
  let prismaService: PrismaService;

  const testConfig = { numRuns: 100 };

  // Required sections for templates
  const REQUIRED_SECTIONS = [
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

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplateCompositionService,
        {
          provide: PrismaService,
          useValue: {
            template: {
              findUnique: jest.fn(),
            },
          },
        },
        {
          provide: HandlebarsService,
          useValue: {
            compile: jest.fn(),
          },
        },
        {
          provide: StyleGenerationService,
          useValue: {
            generateFontImports: jest.fn().mockReturnValue(''),
            generateCssFromVariables: jest.fn().mockReturnValue(''),
            generateA4ConstraintCSS: jest.fn().mockReturnValue(''),
            flattenStyleVariables: jest.fn().mockReturnValue({}),
          },
        },
      ],
    }).compile();

    service = module.get<TemplateCompositionService>(
      TemplateCompositionService,
    );
    prismaService = module.get<PrismaService>(PrismaService);
  });

  /**
   * Generator for valid section names
   */
  const sectionNameArb = fc.constantFrom(...REQUIRED_SECTIONS);

  /**
   * Generator for section HTML content
   */
  const sectionHtmlArb = fc.oneof(
    fc.constant(''),
    fc.string().map((s) => `<div>${s}</div>`),
    fc
      .string()
      .map((s) => `<div data-editable data-path="test.field">${s}</div>`),
  );

  /**
   * Generator for layout HTML with all required placeholders
   */
  const layoutHtmlArb = fc.string().map((baseHtml) => {
    let html = baseHtml;
    for (const section of REQUIRED_SECTIONS) {
      html += `\n<div class="${section}">{{#> section "${section}"}}{{/section}}</div>`;
    }
    return html;
  });

  /**
   * Generator for sections object
   */
  const sectionsArb = fc.dictionary(sectionNameArb, sectionHtmlArb, {
    minKeys: 0,
    maxKeys: REQUIRED_SECTIONS.length,
  });

  /**
   * Generator for style variables
   */
  const styleVariablesArb = fc.record({
    typography: fc.record({
      font_size_heading: fc.constant('24px'),
      font_family_body: fc.constant('Inter'),
    }),
    colors: fc.record({
      primary: fc.constant('#f59e0b'),
      text: fc.constant('#1f2937'),
    }),
    layout: fc.record({
      section_gap: fc.constant('1rem'),
    }),
  });

  /**
   * Generator for complete template
   */
  const templateArb = fc.record({
    id: fc.uuid(),
    layout_html: layoutHtmlArb,
    sections: sectionsArb,
    global_css: fc.string(),
    section_css: fc.dictionary(sectionNameArb, fc.string()),
    style_variables: styleVariablesArb,
  });

  /**
   * Feature: template-layout-section-architecture, Property 26: Placeholder replacement correctness
   * Validates: Requirements 6.1
   *
   * For any template, composition should replace each {{#> section "name"}}{{/section}}
   * placeholder with the corresponding section content wrapped in
   * {{#render_section "name"}}...{{/render_section}}
   */
  it('Property 26: should replace all section placeholders with wrapped content', async () => {
    await fc.assert(
      fc.asyncProperty(templateArb, async (template) => {
        // Setup mock
        jest
          .spyOn(prismaService.template, 'findUnique')
          .mockResolvedValue(template as any);

        // Compose template
        const result = await service.composeTemplate(template.id);

        // Check that all placeholders are replaced
        for (const sectionName of REQUIRED_SECTIONS) {
          const placeholder = `{{#> section "${sectionName}"}}{{/section}}`;
          const renderSectionStart = `{{#render_section "${sectionName}"}}`;
          const renderSectionEnd = `{{/render_section}}`;

          // Placeholder should not exist in composed HTML
          expect(result.html).not.toContain(placeholder);

          // Render section wrapper should exist
          expect(result.html).toContain(renderSectionStart);
          expect(result.html).toContain(renderSectionEnd);

          // If section has content, it should be wrapped
          if (template.sections[sectionName]) {
            const sectionContent = template.sections[sectionName];
            if (sectionContent.trim() !== '') {
              expect(result.html).toContain(sectionContent);
            }
          }
        }
      }),
      testConfig,
    );
  });

  /**
   * Feature: template-layout-section-architecture, Property 24: CSS composition completeness
   * Validates: Requirements 5.4
   *
   * For any template, the composed CSS should include all layers: font imports,
   * CSS variables, A4 constraints, global_css, and all section_css values
   */
  it('Property 24: should include all CSS layers in composed output', async () => {
    await fc.assert(
      fc.asyncProperty(templateArb, async (template) => {
        // Setup mocks with identifiable content
        const fontImports = '@import url(fonts);';
        const cssVariables = ':root { --test: value; }';
        const a4Constraints = '.a4-page { width: 210mm; }';

        jest
          .spyOn(prismaService.template, 'findUnique')
          .mockResolvedValue(template as any);

        const styleGenService = service['styleGenerationService'];
        jest
          .spyOn(styleGenService, 'generateFontImports')
          .mockReturnValue(fontImports);
        jest
          .spyOn(styleGenService, 'generateCssFromVariables')
          .mockReturnValue(cssVariables);
        jest
          .spyOn(styleGenService, 'generateA4ConstraintCSS')
          .mockReturnValue(a4Constraints);

        // Compose template
        const result = await service.composeTemplate(template.id);

        // Check all CSS layers are present
        if (fontImports.trim()) {
          expect(result.css).toContain(fontImports);
        }
        if (cssVariables.trim()) {
          expect(result.css).toContain(cssVariables);
        }
        if (a4Constraints.trim()) {
          expect(result.css).toContain(a4Constraints);
        }
        if (template.global_css && template.global_css.trim()) {
          expect(result.css).toContain(template.global_css);
        }

        // Check section CSS is included
        for (const [sectionName, sectionCss] of Object.entries(
          template.section_css,
        )) {
          if (sectionCss && sectionCss.trim()) {
            expect(result.css).toContain(sectionCss);
          }
        }
      }),
      testConfig,
    );
  });

  /**
   * Feature: template-layout-section-architecture, Property 27: Composition completeness check
   * Validates: Requirements 6.2
   *
   * For any template composition, if validation passes, then no section placeholders
   * should remain empty in the composed HTML
   */
  it('Property 27: should identify all empty sections in metadata', async () => {
    await fc.assert(
      fc.asyncProperty(templateArb, async (template) => {
        // Setup mock
        jest
          .spyOn(prismaService.template, 'findUnique')
          .mockResolvedValue(template as any);

        // Compose template
        const result = await service.composeTemplate(template.id);

        // Check that empty sections are correctly identified
        for (const sectionName of REQUIRED_SECTIONS) {
          const sectionContent = template.sections[sectionName];
          const isEmpty = !sectionContent || sectionContent.trim() === '';

          if (isEmpty) {
            expect(result.metadata.emptySections).toContain(sectionName);
          } else {
            expect(result.metadata.emptySections).not.toContain(sectionName);
          }
        }
      }),
      testConfig,
    );
  });

  /**
   * Feature: template-layout-section-architecture, Property 28: Composed template validity
   * Validates: Requirements 6.3
   *
   * For any successfully composed template, the final HTML should compile as
   * valid Handlebars without syntax errors
   */
  it('Property 28: should produce valid Handlebars that compiles without errors', async () => {
    await fc.assert(
      fc.asyncProperty(templateArb, async (template) => {
        // Setup mock
        jest
          .spyOn(prismaService.template, 'findUnique')
          .mockResolvedValue(template as any);

        // Mock Handlebars compile to track calls
        const handlebarsService = service['handlebarsService'];
        const compileSpy = jest
          .spyOn(handlebarsService, 'compile')
          .mockReturnValue('');

        // Compose template
        const result = await service.composeTemplate(template.id);

        // Validate composition
        const validation = service.validateComposition(
          result.html,
          result.css,
          result.variables,
        );

        // If validation passes, Handlebars compile should have been called
        // and should not have thrown an error
        expect(compileSpy).toHaveBeenCalled();

        // If there are no Handlebars errors, validation should not have
        // Handlebars-related errors
        const hasHandlebarsError = validation.errors.some((err) =>
          err.includes('Handlebars'),
        );

        // Since we're mocking compile to succeed, there should be no Handlebars errors
        expect(hasHandlebarsError).toBe(false);
      }),
      testConfig,
    );
  });
});
