import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import Handlebars from 'handlebars';
import { CssValidationService } from './css-validation.service';
import { LayoutValidationService } from './layout-validation.service';
import { StyleGenerationService } from './style-generation.service';
import { TemplateCompositionService } from './template-composition.service';
import { Prisma } from '@prisma/client';
import {
  MAX_SCENE_BYTES,
  SCENE_CHECK_MAX_BYTES,
  SCENE_CHECKS_PER_HOUR,
  TEMPLATE_WRITE_LOCK_NAMESPACE,
  TemplateWriteService,
} from './template-write.service';
import { MAX_TEMPLATE_BYTES } from './template-safety';
import sharp from 'sharp';
import { SAMPLE_PERSONAS } from './sample-cv/sample-cv';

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

/** `real` swaps the layout and CSS validator mocks for the real services. */
function setup(
  row: Record<string, unknown> | null = makeRow(),
  real = false,
  sceneBake?: unknown,
) {
  const prisma = {
    template: {
      findUnique: jest.fn().mockResolvedValue(row),
      update: jest.fn().mockResolvedValue({}),
      count: jest.fn().mockResolvedValue(0),
    },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((run: (tx: unknown) => unknown) =>
    run(prisma),
  );
  const layoutValidation = {
    validateLayout: jest.fn().mockReturnValue({ isValid: true, errors: [] }),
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
    (real ? new LayoutValidationService() : layoutValidation) as never,
    (real
      ? new CssValidationService(new StyleGenerationService())
      : cssValidation) as never,
    new StyleGenerationService(),
    thumbnails as never,
    check as never,
    logger as never,
    new TemplateCompositionService(null as never, null as never, null as never),
    sceneBake as never,
  );
  return {
    service,
    prisma,
    layoutValidation,
    cssValidation,
    thumbnails,
    check,
  };
}

const lastUpdateRaw = (prisma: ReturnType<typeof setup>['prisma']) =>
  prisma.template.update.mock.calls.at(-1)?.[0].data;

/** The stored columns of the file, without the cleared check every write adds. */
const lastUpdate = (prisma: ReturnType<typeof setup>['prisma']) => {
  const {
    check_report: _report,
    checked_at: _at,
    ...rest
  } = lastUpdateRaw(prisma);
  return rest;
};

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
    it('refuses a Handlebars syntax error', async () => {
      const { service, prisma } = setup();
      await expect(
        service.writeFile(ID, USER, 'layout.hbs', '<div>{{#if a}}</div>'),
      ).rejects.toThrow('Handlebars syntax error');
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('stores a valid layout', async () => {
      const { service, prisma, layoutValidation } = setup();
      await service.writeFile(ID, USER, 'layout.hbs', '<div>new</div>');

      expect(layoutValidation.validateLayout).toHaveBeenCalledWith(
        '<div>new</div>',
      );
      expect(prisma.template.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: expect.objectContaining({
          layout_html: '<div>new</div>',
          has_photo_spot: false,
        }),
      });
    });

    it('throws the numbered errors and stores nothing when validation fails', async () => {
      const { service, prisma, layoutValidation, thumbnails } = setup();
      layoutValidation.validateLayout.mockReturnValue({
        isValid: false,
        errors: ['Unsafe thing', 'No cv-container'],
      });
      const result = service.writeFile(ID, USER, 'layout.hbs', '<div/>');

      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow(
        'Layout validation failed:\n\n1. Unsafe thing\n2. No cv-container\n\nFix these issues and try again.',
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
      expect(
        thumbnails.scheduleTemplateThumbnailGeneration,
      ).not.toHaveBeenCalled();
    });
  });

  describe('has_photo_spot', () => {
    const PHOTO = '<img src="{{about_me.photo}}">';

    it('is set when the layout gets a photo spot, and cleared when it goes', async () => {
      const { service, prisma } = setup();

      await service.writeFile(ID, USER, 'layout.hbs', `<div>${PHOTO}</div>`);
      expect(lastUpdate(prisma)).toEqual({
        layout_html: `<div>${PHOTO}</div>`,
        has_photo_spot: true,
      });

      await service.writeFile(ID, USER, 'layout.hbs', '<div>none</div>');
      expect(lastUpdate(prisma)).toEqual({
        layout_html: '<div>none</div>',
        has_photo_spot: false,
      });
    });

    it('is set from a section the layout places, and cleared when the section loses it', async () => {
      const layout_html = '<div>{{#> section "about_me"}}{{/section}}</div>';
      const { service, prisma } = setup(makeRow({ layout_html }));

      await service.writeFile(ID, USER, 'sections/about_me.hbs', PHOTO);
      expect(lastUpdate(prisma).has_photo_spot).toBe(true);

      const withSpot = setup(
        makeRow({
          layout_html,
          sections: { about_me: PHOTO, summary: '<p>x</p>' },
        }),
      );
      await withSpot.service.writeFile(
        ID,
        USER,
        'sections/about_me.hbs',
        '<h1>{{about_me.full_name}}</h1>',
      );
      expect(lastUpdate(withSpot.prisma).has_photo_spot).toBe(false);
    });

    it('stays false for a section with a photo that the layout does not place', async () => {
      const { service, prisma } = setup();

      await service.writeFile(ID, USER, 'sections/about_me.hbs', PHOTO);
      expect(lastUpdate(prisma).has_photo_spot).toBe(false);
    });

    it('stays true when another section is rewritten and the layout has the spot', async () => {
      const { service, prisma } = setup(
        makeRow({ layout_html: `<div>${PHOTO}</div>` }),
      );

      await service.writeFile(ID, USER, 'sections/summary.hbs', '<p>new</p>');

      expect(lastUpdate(prisma).has_photo_spot).toBe(true);
    });

    it('is not touched by a CSS write', async () => {
      const { service, prisma } = setup();

      await service.writeFile(ID, USER, 'styles.css', '.a { margin: 0; }');

      expect(lastUpdate(prisma)).not.toHaveProperty('has_photo_spot');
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

      expect(cssValidation.validateCss).toHaveBeenCalledWith(
        'a{}',
        { typography: {}, colors: {}, layout: {} },
        ['.s { margin: 0; }'],
      );
      expect(result.warnings).toEqual(['hardcoded size']);
      expect(lastUpdate(prisma)).toEqual({ global_css: 'a{}' });
    });

    it('throws the validator errors for global css and stores nothing', async () => {
      const { service, prisma, cssValidation } = setup();
      cssValidation.validateCss.mockReturnValue({
        isValid: false,
        errors: [{ code: 'UNSAFE_CSS', message: 'external url' }],
        warnings: [],
      });
      const result = service.writeFile(ID, USER, 'styles.css', 'a{color:#fff}');

      await expect(result).rejects.toThrow(
        'Global CSS validation failed.\n\nErrors:\n1. external url',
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
    it('stores the markup as written and keeps the other sections', async () => {
      const { service, prisma } = setup();
      const html = '<div class="mine"><b>{{skills.summary_text}}</b></div>';
      const result = await service.writeFile(
        ID,
        USER,
        'sections/skills.hbs',
        html,
      );

      expect(result).toEqual({ warnings: [] });
      expect(lastUpdate(prisma)).toEqual({
        sections: { summary: '<p>{{summary}}</p>', skills: html },
        has_photo_spot: false,
      });
    });

    it('does not ask for editing attributes, loops or valid data paths', async () => {
      const { service, prisma } = setup();
      const html =
        '<p data-path="made.up">{{a}} {{b}}</p><li style="width:{{n}}%">{{x}}</li>';
      await service.writeFile(ID, USER, 'sections/skills.hbs', html);

      expect(lastUpdate(prisma).sections.skills).toBe(html);
    });

    it('refuses a Handlebars syntax error and stores nothing', async () => {
      const { service, prisma, thumbnails } = setup();
      const result = service.writeFile(
        ID,
        USER,
        'sections/skills.hbs',
        '{{#each skills.categorized}}<p>x</p>',
      );

      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow(
        /Validation failed for sections\/skills\.hbs\.\n\nErrors:\n1\. Handlebars syntax error/,
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
      expect(
        thumbnails.scheduleTemplateThumbnailGeneration,
      ).not.toHaveBeenCalled();
    });

    it('explains the unsupported || operator', async () => {
      const { service } = setup();
      await expect(
        service.writeFile(
          ID,
          USER,
          'sections/skills.hbs',
          '{{#if a || b}}x{{/if}}',
        ),
      ).rejects.toThrow('Logical operators (|| or &&) are not supported');
    });
  });

  describe('unsafe content is still refused', () => {
    it.each([
      ['sections/skills.hbs', '<script>alert(1)</script>', '<script>'],
      ['sections/skills.hbs', '<img src="x" onerror="x()">', 'onerror'],
      [
        'sections/skills.hbs',
        '<div style="background:url(https://evil.test/a.png)">x</div>',
        'url(',
      ],
      [
        'layout.hbs',
        '<div class="cv-container"><script>1</script></div>',
        '<script>',
      ],
      [
        'layout.hbs',
        '<div class="cv-container"><a onclick="x()">a</a></div>',
        'onclick',
      ],
    ])('refuses %s with %s', async (file, content, mention) => {
      const { service, prisma } = setup(makeRow(), true);
      const result = service.writeFile(ID, USER, file, content);

      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow(mention);
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it.each([
      ['styles.css', 'a{background:url(https://evil.test/a.png)}'],
      ['styles.css', 'a{color:red}</style><script>1</script>'],
      ['sections/skills.css', 'a{background:url("http://evil.test/a.png")}'],
      ['sections/skills.css', '</style><script>1</script>'],
    ])('refuses %s containing %s', async (file, content) => {
      const { service, prisma } = setup(makeRow(), true);

      await expect(service.writeFile(ID, USER, file, content)).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('still refuses an undefined var() and a CSS syntax error', async () => {
      const { service } = setup(makeRow(), true);
      await expect(
        service.writeFile(ID, USER, 'styles.css', 'a{color:var(--nope)}'),
      ).rejects.toThrow("'--nope' is not defined");
      await expect(
        service.writeFile(ID, USER, 'styles.css', 'a{color:red'),
      ).rejects.toThrow('CSS syntax error');
    });

    it('still asks for a cv-container in the layout', async () => {
      const { service } = setup(makeRow(), true);
      await expect(
        service.writeFile(ID, USER, 'layout.hbs', '<div>{{summary}}</div>'),
      ).rejects.toThrow('cv-container');
    });
  });

  describe('plain CSS freedom', () => {
    it('saves hardcoded colors and sizes, with a warning for the style panel', async () => {
      const { service, prisma } = setup(makeRow(), true);
      const result = await service.writeFile(
        ID,
        USER,
        'styles.css',
        '.a{color:#123;padding:12px}',
      );

      expect(lastUpdate(prisma)).toEqual({
        global_css: '.a{color:#123;padding:12px}',
      });
      expect(result.warnings.join('\n')).toContain(
        'style panel cannot control',
      );
    });

    it('accepts a custom property the template defines in another file', async () => {
      const { service, prisma } = setup(
        makeRow({ global_css: ':root{--ink:#123}' }),
        true,
      );
      await service.writeFile(
        ID,
        USER,
        'sections/skills.css',
        'h2{color:var(--ink)}',
      );

      expect(lastUpdate(prisma).section_css.skills).toBe(
        'h2{color:var(--ink)}',
      );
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
        allow_section_breaks: true,
        allow_item_breaks: false,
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

  describe('variables.json scene group', () => {
    it('is stored with the other groups, dotted keys nested', async () => {
      const { service, prisma } = setup();
      await service.writeFile(
        ID,
        USER,
        'variables.json',
        JSON.stringify({
          typography: {},
          colors: {},
          layout: {},
          scene: { 'stars.count': 400, mode: 'night' },
        }),
      );

      expect(lastUpdate(prisma).style_variables.scene).toEqual({
        stars: { count: 400 },
        mode: 'night',
      });
    });
  });

  describe('scene.js', () => {
    const SCENE = 'export default { hero: {} }';
    const spot = (kb: number, extra: Record<string, unknown> = {}) => ({
      url: 'a'.repeat(kb * 1024),
      as: 'img' as const,
      width: 800,
      height: 600,
      ...extra,
    });
    const sceneSetup = (
      row: Record<string, unknown> | null = makeRow(),
      baked: unknown = { hero: spot(10) },
    ) => {
      const sceneBake = { bake: jest.fn().mockResolvedValue(baked) };
      return { ...setup(row, false, sceneBake), sceneBake };
    };
    let now: jest.SpyInstance;

    beforeEach(() => {
      now = jest.spyOn(Date, 'now');
    });
    afterEach(() => now.mockRestore());

    it('bakes it untrusted with the template variables and stores it', async () => {
      const row = makeRow({ style_variables: { colors: { a: '#fff' } } });
      const { service, prisma, sceneBake, thumbnails } = sceneSetup(row);

      await expect(
        service.writeFile(ID, USER, 'scene.js', SCENE),
      ).resolves.toEqual({ warnings: [] });

      expect(sceneBake.bake).toHaveBeenCalledWith(
        SCENE,
        { colors: { a: '#fff' } },
        { scale: 1, untrusted: true },
      );
      expect(lastUpdate(prisma)).toEqual({ scene_js: SCENE });
      expect(lastUpdateRaw(prisma).check_report).toBe(Prisma.DbNull);
      expect(
        thumbnails.scheduleTemplateThumbnailGeneration,
      ).toHaveBeenCalledTimes(1);
    });

    it("checks a seed's exact scene as trusted, like it renders", async () => {
      const { service, prisma, sceneBake } = sceneSetup(makeRow());
      prisma.template.count.mockResolvedValueOnce(1);

      await service.writeFile(ID, USER, 'scene.js', SCENE);

      expect(prisma.template.count).toHaveBeenCalledWith({
        where: { seed_key: { not: null }, scene_js: SCENE },
      });
      expect(sceneBake.bake).toHaveBeenCalledWith(SCENE, expect.anything(), {
        scale: 1,
        untrusted: false,
      });
    });

    it('does not count it in the template size', async () => {
      // The other files fill the template to within 10 KB of its limit
      const row = makeRow({
        global_css: 'a'.repeat(MAX_TEMPLATE_BYTES - 11_000),
      });
      const { service, prisma } = sceneSetup(row);
      const scene = `export default {}; // ${'x'.repeat(40 * 1024)}`;

      await service.writeFile(ID, USER, 'scene.js', scene);

      expect(lastUpdate(prisma).scene_js).toBe(scene);
    });

    it('removes the 3D with empty content, with no bake and no count', async () => {
      const { service, prisma, sceneBake } = sceneSetup();

      await service.writeFile(ID, USER, 'scene.js', '  \n ');

      expect(sceneBake.bake).not.toHaveBeenCalled();
      expect(lastUpdate(prisma)).toEqual({ scene_js: null });
    });

    it('does not count an empty write against the hourly limit', async () => {
      const { service, sceneBake } = sceneSetup();
      for (let i = 0; i < SCENE_CHECKS_PER_HOUR + 5; i++) {
        await service.writeFile(ID, USER, 'scene.js', '');
      }
      await service.writeFile(ID, USER, 'scene.js', SCENE);
      expect(sceneBake.bake).toHaveBeenCalledTimes(1);
    });

    it('removes the 3D even where no scene can be checked', async () => {
      const { service, prisma } = setup();
      await service.writeFile(ID, USER, 'scene.js', '');
      expect(lastUpdate(prisma)).toEqual({ scene_js: null });
    });

    it('refuses over 64 KB without a bake', async () => {
      const { service, prisma, sceneBake } = sceneSetup();
      const big = 'a'.repeat(MAX_SCENE_BYTES + 1);

      const result = service.writeFile(ID, USER, 'scene.js', big);

      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow('over the 64 KB limit');
      expect(sceneBake.bake).not.toHaveBeenCalled();
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('counts the size in bytes, not characters', async () => {
      const { service, sceneBake } = sceneSetup();
      // 3 bytes each: under the cap in characters, over it in bytes
      const text = String.fromCharCode(0x3042).repeat(MAX_SCENE_BYTES / 3 + 1);
      expect(text.length).toBeLessThan(MAX_SCENE_BYTES);

      await expect(
        service.writeFile(ID, USER, 'scene.js', text),
      ).rejects.toThrow('over the 64 KB limit');
      expect(sceneBake.bake).not.toHaveBeenCalled();
    });

    it('refuses it where no scene can be checked', async () => {
      const { service, prisma } = setup();

      const result = service.writeFile(ID, USER, 'scene.js', SCENE);

      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow(
        '3D scenes cannot be checked on this server, so scene.js was not saved.',
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('turns a failed bake into the numbered message, with the bake text', async () => {
      const { service, prisma, sceneBake } = sceneSetup();
      sceneBake.bake.mockRejectedValue(
        new Error('scene.js must export default an object of spots'),
      );

      const result = service.writeFile(ID, USER, 'scene.js', SCENE);

      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow(
        'Scene check failed.\n\nErrors:\n1. scene.js must export default an object of spots\n\nFix scene.js and write it again.',
      );
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('refuses pictures over 700 KB, listing each spot and the total', async () => {
      const { service, prisma } = sceneSetup(makeRow(), {
        hero: spot(500, { width: 1200, height: 800 }),
        card: spot(300, { as: 'background', width: 400, height: 300 }),
      });

      const result = service.writeFile(ID, USER, 'scene.js', SCENE);

      await expect(result).rejects.toThrow(BadRequestException);
      const message = await result.catch((e: Error) => e.message);
      expect(message).toContain('Scene check failed.');
      expect(message).toContain('800 KB, over the 700 KB limit');
      expect(message).toContain('hero: 1200x800, img, 500 KB');
      expect(message).toContain('card: 400x300, background, 300 KB');
      expect(message).toContain("format: 'jpeg'");
      expect(message).toContain('draw fewer or smaller spots');
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('allows pictures at the limit', async () => {
      const { service, prisma } = sceneSetup(makeRow(), {
        hero: spot(SCENE_CHECK_MAX_BYTES / 1024),
      });
      await service.writeFile(ID, USER, 'scene.js', SCENE);
      expect(lastUpdate(prisma).scene_js).toBe(SCENE);
    });

    it.each([
      ['a foreign', { auth0_user_id: 'someone-else' }, 'permission'],
      ['a public', { is_public: true }, 'Cannot modify public templates'],
    ])('refuses %s template before the bake', async (_name, over, text) => {
      const { service, prisma, sceneBake } = sceneSetup(makeRow(over));

      const result = service.writeFile(ID, USER, 'scene.js', SCENE);

      await expect(result).rejects.toThrow(ForbiddenException);
      await expect(result).rejects.toThrow(text);
      expect(sceneBake.bake).not.toHaveBeenCalled();
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('refuses a missing template before the bake', async () => {
      const { service, sceneBake } = sceneSetup(null);
      await expect(
        service.writeFile(ID, USER, 'scene.js', SCENE),
      ).rejects.toThrow(NotFoundException);
      expect(sceneBake.bake).not.toHaveBeenCalled();
    });

    it('does not count a refused write against the limit', async () => {
      const { service, sceneBake } = sceneSetup(
        makeRow({ auth0_user_id: 'someone-else' }),
      );
      for (let i = 0; i < SCENE_CHECKS_PER_HOUR + 1; i++) {
        await service.writeFile(ID, USER, 'scene.js', SCENE).catch(() => 0);
      }
      expect(sceneBake.bake).not.toHaveBeenCalled();
    });

    it('allows 30 checks an hour per user, then says when another is allowed', async () => {
      const { service, sceneBake } = sceneSetup();
      const start = 1_000_000_000_000;
      now.mockReturnValue(start);
      for (let i = 0; i < SCENE_CHECKS_PER_HOUR; i++) {
        await service.writeFile(ID, USER, 'scene.js', SCENE);
      }
      expect(sceneBake.bake).toHaveBeenCalledTimes(SCENE_CHECKS_PER_HOUR);

      now.mockReturnValue(start + 10 * 60_000);
      const result = service.writeFile(ID, USER, 'scene.js', SCENE);
      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow(
        '30 scene checks were made in the last hour, which is the limit. Another is allowed in about 50 minutes.',
      );
      expect(sceneBake.bake).toHaveBeenCalledTimes(SCENE_CHECKS_PER_HOUR);

      now.mockReturnValue(start + 60 * 60_000 + 1);
      await service.writeFile(ID, USER, 'scene.js', SCENE);
      expect(sceneBake.bake).toHaveBeenCalledTimes(SCENE_CHECKS_PER_HOUR + 1);
    });

    it('counts a check whose bake fails', async () => {
      const { service, sceneBake } = sceneSetup();
      sceneBake.bake.mockRejectedValue(new Error('boom'));
      now.mockReturnValue(1_000_000_000_000);
      for (let i = 0; i < SCENE_CHECKS_PER_HOUR; i++) {
        await service.writeFile(ID, USER, 'scene.js', SCENE).catch(() => 0);
      }
      await expect(
        service.writeFile(ID, USER, 'scene.js', SCENE),
      ).rejects.toThrow('scene checks were made in the last hour');
      expect(sceneBake.bake).toHaveBeenCalledTimes(SCENE_CHECKS_PER_HOUR);
    });

    it('keeps the count per user', async () => {
      const { service, prisma, sceneBake } = sceneSetup();
      let owner = USER;
      prisma.template.findUnique.mockImplementation(() =>
        Promise.resolve(makeRow({ auth0_user_id: owner })),
      );
      now.mockReturnValue(1_000_000_000_000);
      for (let i = 0; i < SCENE_CHECKS_PER_HOUR; i++) {
        await service.writeFile(ID, USER, 'scene.js', SCENE);
      }
      owner = 'user-2';

      await service.writeFile(ID, 'user-2', 'scene.js', SCENE);

      expect(sceneBake.bake).toHaveBeenCalledTimes(SCENE_CHECKS_PER_HOUR + 1);
    });

    it('bakes before the transaction starts, so the lock is not held', async () => {
      const { service, prisma, sceneBake } = sceneSetup();
      let transactionsAtBake = -1;
      sceneBake.bake.mockImplementation(() => {
        transactionsAtBake = prisma.$transaction.mock.calls.length;
        return Promise.resolve({ hero: spot(1) });
      });

      await service.writeFile(ID, USER, 'scene.js', SCENE);

      expect(transactionsAtBake).toBe(0);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('is still refused by the owner check inside the transaction', async () => {
      // The template changed hands between the check and the lock
      const { service, prisma } = sceneSetup();
      prisma.template.findUnique
        .mockResolvedValueOnce(makeRow())
        .mockResolvedValueOnce(makeRow({ auth0_user_id: 'someone-else' }));

      await expect(
        service.writeFile(ID, USER, 'scene.js', SCENE),
      ).rejects.toThrow(ForbiddenException);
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
      await expect(result).rejects.toThrow('variables.json, scene.js,');
      expect(prisma.template.update).not.toHaveBeenCalled();
    });
  });

  describe('persona.json', () => {
    const PERSONA = SAMPLE_PERSONAS[2];
    const SOURCE = {
      page: 'https://unsplash.com/photos/a-woman-smiling-Ab12_x',
      image: 'https://images.unsplash.com/photo-1234-abcd?w=600',
      photographer: 'Jane Doe',
    };
    const webp = (width = 480, height = 600) =>
      sharp({
        create: { width, height, channels: 3, background: '#c86432' },
      })
        .webp()
        .toBuffer();

    it('stores a built-in persona', async () => {
      const { service, prisma } = setup();

      await expect(
        service.writeFile(
          ID,
          USER,
          'persona.json',
          JSON.stringify({ persona: PERSONA.id }),
        ),
      ).resolves.toEqual({ warnings: [] });

      expect(prisma.template.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: { sample_persona: { persona: PERSONA.id } },
      });
    });

    it('stores a written persona that borrows a portrait', async () => {
      const { service, prisma } = setup();
      const stored = { cv: PERSONA.cv, photo: SAMPLE_PERSONAS[0].id };

      await service.writeFile(ID, USER, 'persona.json', JSON.stringify(stored));

      expect(lastUpdateRaw(prisma)).toEqual({ sample_persona: stored });
    });

    it.each([[''], ['  \n'], ['{}']])('clears it for %j', async (content) => {
      const { service, prisma } = setup();

      await service.writeFile(ID, USER, 'persona.json', content);

      expect(lastUpdateRaw(prisma)).toEqual({ sample_persona: Prisma.DbNull });
    });

    it('refuses a persona with its own photo and says to borrow a portrait', async () => {
      const { service, prisma } = setup();
      const result = service.writeFile(
        ID,
        USER,
        'persona.json',
        JSON.stringify({ cv: PERSONA.cv, photo_source: SOURCE }),
      );

      await expect(result).rejects.toThrow(BadRequestException);
      await expect(result).rejects.toThrow('"photo": "<id>"');
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('refuses what is not JSON, and names every problem of a bad persona', async () => {
      const { service, prisma } = setup();

      await expect(
        service.writeFile(ID, USER, 'persona.json', '{nope'),
      ).rejects.toThrow('persona.json must be valid JSON');
      const result = service.writeFile(
        ID,
        USER,
        'persona.json',
        JSON.stringify({ cv: {}, photo: 'nobody-here' }),
      );
      await expect(result).rejects.toThrow('Persona validation failed');
      await expect(result).rejects.toThrow('cv.summary is missing');
      await expect(result).rejects.toThrow('personas.md');
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('is checked for the owner, like every other file', async () => {
      const content = JSON.stringify({ persona: PERSONA.id });

      const stranger = setup(makeRow({ auth0_user_id: 'someone-else' }));
      await expect(
        stranger.service.writeFile(ID, USER, 'persona.json', content),
      ).rejects.toThrow(ForbiddenException);
      const published = setup(makeRow({ is_public: true }));
      await expect(
        published.service.writeFile(ID, USER, 'persona.json', content),
      ).rejects.toThrow('Cannot modify public templates');
      const missing = setup(null);
      await expect(
        missing.service.writeFile(ID, USER, 'persona.json', content),
      ).rejects.toThrow(NotFoundException);
      for (const { prisma } of [stranger, published, missing]) {
        expect(prisma.template.update).not.toHaveBeenCalled();
      }
    });

    it('takes the write lock, keeps the stored check and does not count toward the template size', async () => {
      const { service, prisma } = setup(
        makeRow({ global_css: 'a'.repeat(MAX_TEMPLATE_BYTES - 1000) }),
      );

      await service.writeFile(
        ID,
        USER,
        'persona.json',
        JSON.stringify({ cv: PERSONA.cv, photo: PERSONA.id }),
      );

      const data = lastUpdateRaw(prisma);
      expect(data).not.toHaveProperty('check_report');
      expect(data).not.toHaveProperty('checked_at');
      const [strings, namespace, id] = prisma.$executeRaw.mock.calls[0];
      expect(strings.join('?')).toContain('pg_advisory_xact_lock');
      expect([namespace, id]).toEqual([TEMPLATE_WRITE_LOCK_NAMESPACE, ID]);
    });

    it('regenerates the images, with the check as the extra step', async () => {
      const { service, thumbnails } = setup();

      await service.writeFile(
        ID,
        USER,
        'persona.json',
        JSON.stringify({ persona: PERSONA.id }),
      );

      expect(
        thumbnails.scheduleTemplateThumbnailGeneration,
      ).toHaveBeenCalledWith(ID, expect.any(Function));
    });

    describe('writePersona, the form with its own photo', () => {
      const content = () =>
        JSON.stringify({ cv: PERSONA.cv, photo_source: SOURCE });

      it('stores the persona with the photo as a data URI and regenerates the images', async () => {
        const { service, prisma, thumbnails } = setup();
        const photo = await webp();

        await service.writePersona(ID, USER, content(), photo);

        expect(lastUpdateRaw(prisma)).toEqual({
          sample_persona: {
            cv: PERSONA.cv,
            photo_data: `data:image/webp;base64,${photo.toString('base64')}`,
            photo_source: SOURCE,
          },
        });
        expect(
          thumbnails.scheduleTemplateThumbnailGeneration,
        ).toHaveBeenCalledTimes(1);
      });

      it('refuses a photo that is not 480 by 600 and stores nothing', async () => {
        const { service, prisma } = setup();

        await expect(
          service.writePersona(ID, USER, content(), await webp(100, 100)),
        ).rejects.toThrow('480 by 600 pixels (it is 100 by 100)');
        expect(prisma.template.update).not.toHaveBeenCalled();
      });

      it('refuses a persona without a photo_source', async () => {
        const { service, prisma } = setup();

        await expect(
          service.writePersona(
            ID,
            USER,
            JSON.stringify({ persona: PERSONA.id }),
            await webp(),
          ),
        ).rejects.toThrow('has none');
        await expect(
          service.writePersona(ID, USER, '{}', await webp()),
        ).rejects.toThrow('has none');
        expect(prisma.template.update).not.toHaveBeenCalled();
      });

      it("refuses another user's template", async () => {
        const { service, prisma } = setup(
          makeRow({ auth0_user_id: 'someone-else' }),
        );

        await expect(
          service.writePersona(ID, USER, content(), await webp()),
        ).rejects.toThrow(ForbiddenException);
        expect(prisma.template.update).not.toHaveBeenCalled();
      });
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

    it('refuses a file over the limit before any check reads it', async () => {
      const { service, layoutValidation, prisma } = setup(makeRow());
      await expect(
        service.writeFile(
          ID,
          USER,
          'layout.hbs',
          'a'.repeat(MAX_TEMPLATE_BYTES + 1),
        ),
      ).rejects.toThrow(
        /would be \d+ KB with this write, over the 200 KB limit/,
      );
      expect(layoutValidation.validateLayout).not.toHaveBeenCalled();
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    // Through the real checks. A parse of these is the slow part of a save.
    it.each([
      [
        'layout.hbs',
        'deep subexpressions',
        `<div class="cv-container">{{a ${'(b '.repeat(40)}c${')'.repeat(40)}}}</div>`,
        /levels deep/,
      ],
      [
        'layout.hbs',
        'a long else-if chain',
        `<div class="cv-container">{{#if a}}${'{{else if b}}'.repeat(40)}{{/if}}</div>`,
        /levels deep/,
      ],
      [
        'sections/summary.hbs',
        'deep blocks',
        `${'{{#if a}}'.repeat(40)}${'{{/if}}'.repeat(40)}`,
        /levels deep/,
      ],
      [
        'layout.hbs',
        'deep subexpressions after a raw block',
        `<div class="cv-container">{{{{raw}}}}x{{{{/raw}}}}{{a ${'(b '.repeat(40)}c${')'.repeat(40)}}}</div>`,
        /levels deep/,
      ],
      [
        'layout.hbs',
        'many dashed comments',
        `<div class="cv-container">${'{{!--}}'.repeat(2_000)}</div>`,
        /dashed comments/,
      ],
    ])(
      'refuses %s with %s, without parsing it',
      async (file, _name, content, message) => {
        const parse = jest.spyOn(Handlebars, 'parse');
        const { service, prisma } = setup(makeRow(), true);
        await expect(
          service.writeFile(ID, USER, file, content),
        ).rejects.toThrow(message);
        expect(parse).not.toHaveBeenCalled();
        expect(prisma.template.update).not.toHaveBeenCalled();
        parse.mockRestore();
      },
    );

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

    it('clears the stored check, which describes content that is gone', async () => {
      const { service, prisma } = setup();
      await service.writeFile(ID, USER, 'styles.css', 'a{}');

      const data = lastUpdateRaw(prisma);
      expect(data.check_report).toBe(Prisma.DbNull);
      expect(data.checked_at).toBeNull();
    });

    it('takes the template write lock before it reads the template', async () => {
      const { service, prisma } = setup();
      const order: string[] = [];
      prisma.$executeRaw.mockImplementation(() => {
        order.push('lock');
        return Promise.resolve(1);
      });
      prisma.template.findUnique.mockImplementation(() => {
        order.push('read');
        return Promise.resolve(makeRow());
      });

      await service.writeFile(ID, USER, 'styles.css', 'a{}');

      expect(order).toEqual(['lock', 'read']);
      const [strings, namespace, id] = prisma.$executeRaw.mock.calls[0];
      expect(strings.join('?')).toContain('pg_advisory_xact_lock');
      expect([namespace, id]).toEqual([TEMPLATE_WRITE_LOCK_NAMESPACE, ID]);
    });

    it('still succeeds when scheduling throws', async () => {
      const { service, prisma, thumbnails } = setup();
      thumbnails.scheduleTemplateThumbnailGeneration.mockImplementation(() => {
        throw new Error('queue stopped');
      });

      await expect(
        service.writeFile(ID, USER, 'styles.css', 'a{}'),
      ).resolves.toEqual({ warnings: [] });
      expect(prisma.template.update).toHaveBeenCalled();
    });
  });
});
