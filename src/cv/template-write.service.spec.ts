import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { StyleGenerationService } from './style-generation.service';
import {
  MAX_TEMPLATE_BYTES,
  TemplateWriteService,
} from './template-write.service';

const USER = 'user-1';
const ID = 'tpl-1';

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    auth0_user_id: USER,
    is_public: false,
    layout_html: '<div class="cv-container"></div>',
    sections: { summary: '<p>{{summary}}</p>' } as Record<string, string>,
    global_css: '',
    section_css: { summary: '.s { margin: 0; }' } as Record<string, string>,
    style_variables: { typography: {}, colors: {}, layout: {} },
    ...overrides,
  };
}

function setup(row: Record<string, unknown> | null = makeRow()) {
  const prisma = {
    template: {
      findUnique: jest.fn().mockResolvedValue(row),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const layoutValidation = {
    validateLayout: jest.fn().mockReturnValue({ isValid: true, errors: [] }),
  };
  const autoFix = {
    autoFix: jest.fn((html: string) => ({
      html,
      appliedFixes: [] as string[],
    })),
  };
  const sectionValidation = {
    validateSection: jest
      .fn()
      .mockReturnValue({ isValid: true, errors: [], warnings: [] }),
  };
  const cssValidation = {
    validateCss: jest
      .fn()
      .mockReturnValue({ isValid: true, errors: [], warnings: [] }),
  };
  const thumbnails = { scheduleTemplateThumbnailGeneration: jest.fn() };
  const check = { checkAndStore: jest.fn().mockResolvedValue(undefined) };
  const logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
  const service = new TemplateWriteService(
    prisma as never,
    layoutValidation as never,
    autoFix as never,
    sectionValidation as never,
    cssValidation as never,
    new StyleGenerationService(),
    thumbnails as never,
    check as never,
    logger as never,
  );
  return {
    service,
    prisma,
    layoutValidation,
    autoFix,
    sectionValidation,
    cssValidation,
    thumbnails,
    check,
  };
}

const lastUpdate = (prisma: ReturnType<typeof setup>['prisma']) =>
  prisma.template.update.mock.calls.at(-1)?.[0].data;

describe('TemplateWriteService', () => {
  describe('who may write', () => {
    it('throws NotFoundException for a missing template', async () => {
      const { service, prisma } = setup(null);
      await expect(
        service.writeFile(ID, USER, 'styles.css', 'a{}'),
      ).rejects.toThrow(
        new NotFoundException(`Template with ID "${ID}" not found`),
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it.each([
      ['layout.hbs'],
      ['styles.css'],
      ['variables.json'],
      ['sections/summary.hbs'],
      ['sections/summary.css'],
    ])('refuses another user for %s', async (file) => {
      const { service, prisma, thumbnails } = setup(
        makeRow({ auth0_user_id: 'someone-else' }),
      );
      const result = service.writeFile(ID, USER, file, '{}');

      await expect(result).rejects.toThrow(ForbiddenException);
      await expect(result).rejects.toThrow(
        'You do not have permission to modify this template',
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
      expect(
        thumbnails.scheduleTemplateThumbnailGeneration,
      ).not.toHaveBeenCalled();
    });

    it.each([
      ['layout.hbs'],
      ['styles.css'],
      ['variables.json'],
      ['sections/summary.hbs'],
      ['sections/summary.css'],
    ])('refuses a public template for %s, even for its owner', async (file) => {
      const { service, prisma, thumbnails } = setup(
        makeRow({ is_public: true }),
      );
      const result = service.writeFile(ID, USER, file, '{}');

      await expect(result).rejects.toThrow(ForbiddenException);
      await expect(result).rejects.toThrow('Cannot modify public templates');
      expect(prisma.template.update).not.toHaveBeenCalled();
      expect(
        thumbnails.scheduleTemplateThumbnailGeneration,
      ).not.toHaveBeenCalled();
    });
  });

  describe('layout.hbs', () => {
    it('stores a valid layout', async () => {
      const { service, prisma, layoutValidation } = setup();
      await service.writeFile(ID, USER, 'layout.hbs', '<div>new</div>');

      expect(layoutValidation.validateLayout).toHaveBeenCalledWith(
        '<div>new</div>',
      );
      expect(prisma.template.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: { layout_html: '<div>new</div>' },
      });
    });

    it('throws the numbered errors and stores nothing when validation fails', async () => {
      const { service, prisma, layoutValidation, thumbnails } = setup();
      layoutValidation.validateLayout.mockReturnValue({
        isValid: false,
        errors: ['Missing section', 'No cv-container'],
      });
      const result = service.writeFile(ID, USER, 'layout.hbs', '<div/>');

      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow(
        'Layout validation failed:\n\n1. Missing section\n2. No cv-container\n\nFix these issues and try again.',
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
      expect(
        thumbnails.scheduleTemplateThumbnailGeneration,
      ).not.toHaveBeenCalled();
    });
  });

  describe('css files', () => {
    it('validates global css against the stored variables and returns the warnings', async () => {
      const { service, prisma, cssValidation } = setup();
      cssValidation.validateCss.mockReturnValue({
        isValid: true,
        errors: [],
        warnings: ['hardcoded size'],
      });
      const result = await service.writeFile(ID, USER, 'styles.css', 'a{}');

      expect(cssValidation.validateCss).toHaveBeenCalledWith('a{}', {
        typography: {},
        colors: {},
        layout: {},
      });
      expect(result.warnings).toEqual(['hardcoded size']);
      expect(lastUpdate(prisma)).toEqual({ global_css: 'a{}' });
    });

    it('throws the validator errors for global css and stores nothing', async () => {
      const { service, prisma, cssValidation } = setup();
      cssValidation.validateCss.mockReturnValue({
        isValid: false,
        errors: [{ code: 'HARDCODED_COLOR', message: 'hardcoded color #fff' }],
        warnings: [],
      });
      const result = service.writeFile(ID, USER, 'styles.css', 'a{color:#fff}');

      await expect(result).rejects.toThrow(
        'Global CSS validation failed.\n\nErrors:\n1. hardcoded color #fff',
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('stores section css next to the other sections css', async () => {
      const { service, prisma } = setup();
      await service.writeFile(ID, USER, 'sections/skills.css', '.k{}');

      expect(lastUpdate(prisma)).toEqual({
        section_css: { summary: '.s { margin: 0; }', skills: '.k{}' },
      });
    });

    it('throws the validator errors for section css and stores nothing', async () => {
      const { service, prisma, cssValidation } = setup();
      cssValidation.validateCss.mockReturnValue({
        isValid: false,
        errors: [{ code: 'X', message: 'undefined variable --nope' }],
        warnings: [],
      });
      const result = service.writeFile(ID, USER, 'sections/skills.css', '.k{}');

      await expect(result).rejects.toThrow(
        'Section CSS validation failed for "skills".\n\nErrors:\n1. undefined variable --nope',
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
    });
  });

  describe('sections/<key>.hbs', () => {
    it('stores the auto-fixed html and keeps the other sections', async () => {
      const { service, prisma, autoFix, sectionValidation } = setup();
      autoFix.autoFix.mockReturnValue({
        html: '<p data-path="skills">fixed</p>',
        appliedFixes: ['added data-path'],
      });
      sectionValidation.validateSection.mockReturnValue({
        isValid: true,
        errors: [],
        warnings: ['a warning'],
      });
      const result = await service.writeFile(
        ID,
        USER,
        'sections/skills.hbs',
        '<p/>',
      );

      expect(autoFix.autoFix).toHaveBeenCalledWith('<p/>', 'skills');
      expect(sectionValidation.validateSection).toHaveBeenCalledWith(
        'skills',
        '<p data-path="skills">fixed</p>',
      );
      expect(result).toEqual({
        appliedFixes: ['added data-path'],
        warnings: ['a warning'],
      });
      expect(lastUpdate(prisma)).toEqual({
        sections: {
          summary: '<p>{{summary}}</p>',
          skills: '<p data-path="skills">fixed</p>',
        },
      });
    });

    it('throws errors, fixes and warnings, and stores nothing when validation fails', async () => {
      const { service, prisma, autoFix, sectionValidation, thumbnails } =
        setup();
      autoFix.autoFix.mockReturnValue({
        html: '<p/>',
        appliedFixes: ['added data-deletable-item'],
      });
      sectionValidation.validateSection.mockReturnValue({
        isValid: false,
        errors: ['no data-path'],
        warnings: ['odd markup'],
      });
      const result = service.writeFile(ID, USER, 'sections/skills.hbs', '<p/>');

      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow(
        'Validation failed for sections/skills.hbs.\n\nErrors:\n1. no data-path' +
          '\n\nAuto-fixes applied:\n1. added data-deletable-item' +
          '\n\nWarnings:\n1. odd markup\n\nFix these issues and try again.',
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
      expect(
        thumbnails.scheduleTemplateThumbnailGeneration,
      ).not.toHaveBeenCalled();
    });
  });

  describe('variables.json', () => {
    const variables = {
      typography: { size: 11 },
      colors: { text: '#000' },
      layout: { gap: '4mm' },
    };

    it('fills in the page defaults', async () => {
      const { service, prisma } = setup();
      await service.writeFile(
        ID,
        USER,
        'variables.json',
        JSON.stringify(variables),
      );

      const stored = lastUpdate(prisma).style_variables;
      expect(stored.typography).toEqual({ size: 11 });
      expect(stored.layout.page).toEqual({
        margin_top: '15mm',
        margin_bottom: '15mm',
        margin_left: '15mm',
        margin_right: '15mm',
        allow_section_breaks: 'true',
        allow_item_breaks: 'false',
      });
    });

    it('keeps the page values it was given, in either spelling', async () => {
      const { service, prisma } = setup();
      await service.writeFile(
        ID,
        USER,
        'variables.json',
        JSON.stringify({
          ...variables,
          layout: { page: { marginTop: '5mm', margin_left: '8mm' } },
        }),
      );

      const page = lastUpdate(prisma).style_variables.layout.page;
      expect(page.margin_top).toBe('5mm');
      expect(page.margin_left).toBe('8mm');
      expect(page.margin_right).toBe('15mm');
    });

    it('turns dotted keys into nested objects', async () => {
      const { service, prisma } = setup();
      await service.writeFile(
        ID,
        USER,
        'variables.json',
        JSON.stringify({
          typography: { 'font_size.body': '11pt', 'font_size.title': '20pt' },
          colors: { 'brand.primary': '#112233' },
          layout: {},
        }),
      );

      const stored = lastUpdate(prisma).style_variables;
      expect(stored.typography).toEqual({
        font_size: { body: '11pt', title: '20pt' },
      });
      expect(stored.colors).toEqual({ brand: { primary: '#112233' } });
    });

    it('refuses text that is not JSON', async () => {
      const { service, prisma } = setup();
      const result = service.writeFile(ID, USER, 'variables.json', '{nope');

      await expect(result).rejects.toThrow('variables.json must be valid JSON');
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('refuses JSON that is not an object', async () => {
      const { service } = setup();
      await expect(
        service.writeFile(ID, USER, 'variables.json', '[1]'),
      ).rejects.toThrow('must be a JSON object');
    });

    it('names the structure problem when a section is missing', async () => {
      const { service, prisma } = setup();
      const result = service.writeFile(
        ID,
        USER,
        'variables.json',
        JSON.stringify({ typography: {} }),
      );

      await expect(result).rejects.toThrow(
        'Style variables validation failed.\n\nErrors:\n1. Invalid style variables structure',
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('names the unsafe value instead of the structure', async () => {
      const { service, prisma } = setup();
      const result = service.writeFile(
        ID,
        USER,
        'variables.json',
        JSON.stringify({
          typography: {},
          colors: { text: '</style><script>1</script>' },
          layout: {},
        }),
      );

      await expect(result).rejects.toThrow('colors.text');
      expect(prisma.template.update).not.toHaveBeenCalled();
    });
  });

  describe('files that cannot be written', () => {
    it.each([
      'notes.txt',
      'sections/header.hbs',
      'sections/summary.png',
      'preview.png',
    ])('refuses %s', async (file) => {
      const { service, prisma } = setup();
      const result = service.writeFile(ID, USER, file, 'x');

      await expect(result).rejects.toThrow('is not a template file');
      expect(prisma.template.update).not.toHaveBeenCalled();
    });
  });

  describe('size limit', () => {
    it('refuses a write that takes the whole template over the limit, naming the sizes', async () => {
      const { service, prisma, thumbnails } = setup(
        makeRow({ global_css: 'a'.repeat(150 * 1024) }),
      );
      const result = service.writeFile(
        ID,
        USER,
        'sections/skills.css',
        `.k{${'b'.repeat(60 * 1024)}}`,
      );

      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow(
        /would be \d+ KB with this write, over the 200 KB limit/,
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
      expect(
        thumbnails.scheduleTemplateThumbnailGeneration,
      ).not.toHaveBeenCalled();
    });

    it('counts the other files, not just the one written', async () => {
      const { service } = setup(
        makeRow({ global_css: 'a'.repeat(MAX_TEMPLATE_BYTES) }),
      );
      await expect(
        service.writeFile(ID, USER, 'layout.hbs', '<div>1</div>'),
      ).rejects.toThrow('limit for a whole template');
    });

    it('allows a template under the limit', async () => {
      const { service, prisma } = setup(
        makeRow({ global_css: 'a'.repeat(100 * 1024) }),
      );
      await service.writeFile(ID, USER, 'sections/skills.css', '.k{}');
      expect(prisma.template.update).toHaveBeenCalled();
    });
  });

  describe('after a write', () => {
    it('schedules the thumbnail with the check as the debounced extra step', async () => {
      const { service, thumbnails, check } = setup();
      await service.writeFile(ID, USER, 'styles.css', 'a{}');

      expect(
        thumbnails.scheduleTemplateThumbnailGeneration,
      ).toHaveBeenCalledTimes(1);
      const [id, alsoRun] =
        thumbnails.scheduleTemplateThumbnailGeneration.mock.calls[0];
      expect(id).toBe(ID);
      expect(check.checkAndStore).not.toHaveBeenCalled();
      await alsoRun();
      expect(check.checkAndStore).toHaveBeenCalledWith(ID);
    });

    it('still succeeds when scheduling throws', async () => {
      const { service, prisma, thumbnails } = setup();
      thumbnails.scheduleTemplateThumbnailGeneration.mockImplementation(() => {
        throw new Error('queue stopped');
      });

      await expect(
        service.writeFile(ID, USER, 'styles.css', 'a{}'),
      ).resolves.toEqual({ appliedFixes: [], warnings: [] });
      expect(prisma.template.update).toHaveBeenCalled();
    });
  });
});
