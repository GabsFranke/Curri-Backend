import { Test, TestingModule } from '@nestjs/testing';
import { TemplateCompositionService } from './template-composition.service';
import { PrismaService } from '../database/prisma.service';
import { HandlebarsService } from './handlebars.service';
import { StyleGenerationService } from './style-generation.service';
import { NotFoundException } from '@nestjs/common';

describe('TemplateCompositionService', () => {
  let service: TemplateCompositionService;
  let prismaService: PrismaService;
  let handlebarsService: HandlebarsService;
  let styleGenerationService: StyleGenerationService;

  const mockTemplate = {
    id: 'test-template-id',
    name: 'Test Template',
    layout_html: `
      <div class="about_me">{{#> section "about_me"}}{{/section}}</div>
      <div class="summary">{{#> section "summary"}}{{/section}}</div>
      <div class="experience">{{#> section "experience"}}{{/section}}</div>
      <div class="education">{{#> section "education"}}{{/section}}</div>
      <div class="projects">{{#> section "projects"}}{{/section}}</div>
      <div class="skills">{{#> section "skills"}}{{/section}}</div>
      <div class="certifications">{{#> section "certifications"}}{{/section}}</div>
      <div class="awards">{{#> section "awards"}}{{/section}}</div>
      <div class="publications">{{#> section "publications"}}{{/section}}</div>
      <div class="volunteer">{{#> section "volunteer_experience"}}{{/section}}</div>
      <div class="languages">{{#> section "languages"}}{{/section}}</div>
    `,
    sections: {
      about_me: '<h1 data-editable data-path="name">{{name}}</h1>',
      summary: '<p data-editable data-path="summary">{{summary}}</p>',
      experience:
        '{{#each experience}}<div data-deletable-item>{{job_title}}</div>{{/each}}',
    },
    global_css: '.header { font-size: var(--typography-font-size-heading); }',
    section_css: {
      header: '.header h1 { color: var(--colors-primary); }',
      summary: '.summary p { margin: var(--layout-section-gap); }',
    },
    style_variables: {
      typography: {
        font_size_heading: '24px',
        font_family_body: 'Inter',
      },
      colors: {
        primary: '#f59e0b',
        text: '#1f2937',
      },
      layout: {
        section_gap: '1rem',
      },
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplateCompositionService,
        {
          provide: PrismaService,
          useValue: {
            template: {
              findUnique: jest.fn(),
              count: jest.fn().mockResolvedValue(0),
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
            generateFontImports: jest.fn().mockReturnValue('@import url(...);'),
            generateCssFromVariables: jest
              .fn()
              .mockReturnValue(':root { --colors-primary: #f59e0b; }'),
            generateA4ConstraintCSS: jest
              .fn()
              .mockReturnValue('.a4-page { width: 210mm; }'),
            flattenStyleVariables: jest.fn().mockReturnValue({
              'typography-font-size-heading': '24px',
              'typography-font-family-body': 'Inter',
              'colors-primary': '#f59e0b',
              'colors-text': '#1f2937',
              'layout-section-gap': '1rem',
            }),
          },
        },
      ],
    }).compile();

    service = module.get<TemplateCompositionService>(
      TemplateCompositionService,
    );
    prismaService = module.get<PrismaService>(PrismaService);
    handlebarsService = module.get<HandlebarsService>(HandlebarsService);
    styleGenerationService = module.get<StyleGenerationService>(
      StyleGenerationService,
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('composeTemplate', () => {
    it('should throw NotFoundException if template does not exist', async () => {
      jest.spyOn(prismaService.template, 'findUnique').mockResolvedValue(null);

      await expect(service.composeTemplate('non-existent-id')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should compose a complete template with all sections', async () => {
      jest
        .spyOn(prismaService.template, 'findUnique')
        .mockResolvedValue(mockTemplate as any);

      const result = await service.composeTemplate('test-template-id');

      expect(result).toBeDefined();
      expect(result.html).toContain('{{#render_section "about_me"}}');
      expect(result.html).toContain('<h1 data-editable data-path="name">');
      expect(result.html).toContain('{{#render_section "summary"}}');
      expect(result.html).toContain('<p data-editable data-path="summary">');
      expect(result.css).toContain('@import url(...);');
      expect(result.css).toContain(':root { --colors-primary: #f59e0b; }');
      // A4 constraints are NOT included in composed CSS - they are preview-specific
      expect(result.css).toContain(
        '.header { font-size: var(--typography-font-size-heading); }',
      );
      expect(result.variables).toEqual(mockTemplate.style_variables);
    });

    it('should identify empty sections in metadata', async () => {
      jest
        .spyOn(prismaService.template, 'findUnique')
        .mockResolvedValue(mockTemplate as any);

      const result = await service.composeTemplate('test-template-id');

      // Sections not in mockTemplate.sections should be marked as empty
      expect(result.metadata.emptySections).toContain('education');
      expect(result.metadata.emptySections).toContain('projects');
      expect(result.metadata.emptySections).toContain('skills');
      expect(result.metadata.emptySections).not.toContain('about_me');
      expect(result.metadata.emptySections).not.toContain('summary');
    });

    it('should replace placeholders with wrapped section content', async () => {
      jest
        .spyOn(prismaService.template, 'findUnique')
        .mockResolvedValue(mockTemplate as any);

      const result = await service.composeTemplate('test-template-id');

      // Check that placeholders are replaced
      expect(result.html).not.toContain(
        '{{#> section "about_me"}}{{/section}}',
      );
      expect(result.html).toContain('{{#render_section "about_me"}}');
      expect(result.html).toContain('{{/render_section}}');
    });

    it('should combine all CSS layers in correct order', async () => {
      jest
        .spyOn(prismaService.template, 'findUnique')
        .mockResolvedValue(mockTemplate as any);

      const result = await service.composeTemplate('test-template-id');

      // Check that CSS layers are present
      const cssLines = result.css.split('\n');
      const fontImportIndex = cssLines.findIndex((line) =>
        line.includes('@import'),
      );
      const variablesIndex = cssLines.findIndex((line) =>
        line.includes(':root'),
      );
      const globalIndex = cssLines.findIndex((line) =>
        line.includes('.header { font-size'),
      );

      // Verify order: imports -> variables -> global -> section
      // Note: A4 constraints are NOT included in composed CSS
      expect(fontImportIndex).toBeLessThan(variablesIndex);
      expect(variablesIndex).toBeLessThan(globalIndex);
    });

    it('should handle templates with empty layout_html', async () => {
      const emptyLayoutTemplate = {
        ...mockTemplate,
        layout_html: '',
      };

      jest
        .spyOn(prismaService.template, 'findUnique')
        .mockResolvedValue(emptyLayoutTemplate as any);

      const result = await service.composeTemplate('test-template-id');

      expect(result.html).toBe('');
      expect(result.css).toBeDefined();
    });

    it('should handle templates with no sections', async () => {
      const noSectionsTemplate = {
        ...mockTemplate,
        sections: {},
      };

      jest
        .spyOn(prismaService.template, 'findUnique')
        .mockResolvedValue(noSectionsTemplate as any);

      const result = await service.composeTemplate('test-template-id');

      // All sections should be marked as empty
      expect(result.metadata.emptySections).toHaveLength(11);
    });

    it('should handle templates with no CSS', async () => {
      const noCssTemplate = {
        ...mockTemplate,
        global_css: '',
        section_css: {},
      };

      jest
        .spyOn(prismaService.template, 'findUnique')
        .mockResolvedValue(noCssTemplate as any);

      const result = await service.composeTemplate('test-template-id');

      // Should still have font imports and variables
      // Note: A4 constraints are NOT included in composed CSS
      expect(result.css).toContain('@import');
      expect(result.css).toContain(':root');
    });
  });

  describe('the cache', () => {
    const at = (time: number) => ({
      ...mockTemplate,
      updated_at: new Date(time),
    });
    /** Answers the revision read with only updated_at, the full read with the row. */
    const serve = (row: ReturnType<typeof at>) =>
      jest
        .spyOn(prismaService.template, 'findUnique')
        .mockImplementation(((args: { select?: { updated_at?: boolean } }) =>
          Promise.resolve(
            args.select?.updated_at ? { updated_at: row.updated_at } : row,
          )) as never);

    it('reads only updated_at on a hit, and the whole row on a miss', async () => {
      const find = serve(at(1000));
      await service.composeTemplate('cached-1');
      expect(find).toHaveBeenCalledTimes(2);
      find.mockClear();

      const again = await service.composeTemplate('cached-1');

      expect(find).toHaveBeenCalledTimes(1);
      expect(find).toHaveBeenCalledWith({
        where: { id: 'cached-1' },
        select: { updated_at: true },
      });
      expect(again.html).toContain('{{#render_section "about_me"}}');
    });

    it('composes again once the template was saved', async () => {
      serve(at(1000));
      const first = await service.composeTemplate('cached-2');
      serve({
        ...at(2000),
        layout_html: '<main>{{#> section "summary"}}{{/section}}</main>',
      });

      const second = await service.composeTemplate('cached-2');

      expect(second.html).not.toBe(first.html);
      expect(second.html).toContain('<main>');
    });

    it('answers 404 when the template is gone', async () => {
      jest.spyOn(prismaService.template, 'findUnique').mockResolvedValue(null);

      await expect(service.composeTemplate('cached-3')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('carries the stored has_photo_spot', async () => {
      serve({ ...at(1000), has_photo_spot: true } as never);

      expect((await service.composeTemplate('cached-4')).has_photo_spot).toBe(
        true,
      );
    });

    it('gives the same base CSS from the cache as from the row', async () => {
      const find = serve(at(1000));
      const fromRow = await service.getBaseCss('cached-5');
      await service.composeTemplate('cached-5');
      find.mockClear();

      const fromCache = await service.getBaseCss('cached-5');

      expect(fromCache).toBe(fromRow);
      expect(find).toHaveBeenCalledTimes(1);
      expect(find).toHaveBeenCalledWith({
        where: { id: 'cached-5' },
        select: { updated_at: true },
      });
    });
  });

  describe('scene trust', () => {
    const compose = (extra: Record<string, unknown>) => {
      jest
        .spyOn(prismaService.template, 'findUnique')
        .mockResolvedValue({ ...mockTemplate, ...extra } as any);
      return service.composeTemplate('test-template-id');
    };

    it('trusts the scene of a seed template', async () => {
      const result = await compose({ scene_js: 'x', seed_key: 'horizon' });
      expect(result.scene_trusted).toBe(true);
    });

    it("does not trust a user's scene", async () => {
      const result = await compose({ scene_js: 'x', seed_key: null });
      expect(result.scene_trusted).toBe(false);
      expect(prismaService.template.count).toHaveBeenCalledWith({
        where: { seed_key: { not: null }, scene_js: 'x' },
      });
    });

    it("trusts a user's copy whose scene is exactly a seed's", async () => {
      jest.spyOn(prismaService.template, 'count').mockResolvedValueOnce(1);
      const result = await compose({ scene_js: 'x', seed_key: null });
      expect(result.scene_trusted).toBe(true);
    });

    it('sets no trust when there is no scene', async () => {
      const result = await compose({ seed_key: 'horizon' });
      expect(result.scene_trusted).toBeUndefined();
    });
  });

  describe('validateComposition', () => {
    it('should return valid for well-formed composition', () => {
      const html =
        '{{#render_section "about_me"}}<h1>Test</h1>{{/render_section}}';
      const css = '.header { color: var(--colors-primary); }';
      const variables = mockTemplate.style_variables as any;

      jest
        .spyOn(styleGenerationService, 'flattenStyleVariables' as any)
        .mockReturnValue({
          'colors-primary': '#f59e0b',
        });

      const result = service.validateComposition(html, css, variables);

      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should warn about empty sections', () => {
      const html = '{{#render_section "about_me"}}{{/render_section}}';
      const css = '';
      const variables = mockTemplate.style_variables as any;

      const result = service.validateComposition(html, css, variables);

      expect(result.warnings).toContain('Section "about_me" is empty');
    });

    it('should error on undefined CSS variables', () => {
      const html = '<div>Test</div>';
      const css = '.header { color: var(--undefined-color); }';
      const variables = mockTemplate.style_variables as any;

      jest
        .spyOn(styleGenerationService, 'flattenStyleVariables' as any)
        .mockReturnValue({
          'colors-primary': '#f59e0b',
        });

      const result = service.validateComposition(html, css, variables);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContain(
        "CSS uses undefined variable '--undefined-color'. Define it in style_variables.",
      );
    });

    it('should error on invalid Handlebars syntax', () => {
      const html = '{{#if unclosed}}<div>Test</div>';
      const css = '';
      const variables = mockTemplate.style_variables as any;

      jest.spyOn(handlebarsService, 'compile').mockImplementation(() => {
        throw new Error('Parse error on line 1');
      });

      const result = service.validateComposition(html, css, variables);

      expect(result.isValid).toBe(false);
      expect(result.errors[0]).toContain('Handlebars compilation failed');
    });

    it('should handle multiple validation errors', () => {
      const html = '{{#if unclosed}}<div>Test</div>';
      const css = '.header { color: var(--undefined-color); }';
      const variables = mockTemplate.style_variables as any;

      jest
        .spyOn(styleGenerationService, 'flattenStyleVariables' as any)
        .mockReturnValue({
          'colors-primary': '#f59e0b',
        });

      jest.spyOn(handlebarsService, 'compile').mockImplementation(() => {
        throw new Error('Parse error');
      });

      const result = service.validateComposition(html, css, variables);

      expect(result.isValid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(1);
    });
  });
});
