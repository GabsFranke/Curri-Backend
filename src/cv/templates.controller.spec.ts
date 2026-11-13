import {
  BadRequestException,
  InternalServerErrorException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { TemplatesController } from './templates.controller';
import { TemplatesService, VIEW_SCENE_SCALE } from './templates.service';
import { sceneRuntimeVersion } from './scene-runtime/scene-runtime';
import { TemplateRepository } from './repositories/template.repository';
import { HandlebarsService } from './handlebars.service';
import { RenderTemplateDto } from './dto/template.dto';
import { CvService } from './cv.service';
import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import {
  SAMPLE_PERSONAS,
  personaForId,
  portraitFile,
  portraitOf,
  type SamplePersona,
} from './sample-cv/sample-cv';
import Handlebars from 'handlebars';
import { Prisma } from '@prisma/client';

const OWNER = 'auth0|owner';
const OTHER = 'auth0|other';
const TEMPLATE = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';

const requestOf = (userId: string) =>
  ({ user: { auth0_user_id: userId } }) as AuthenticatedRequest;

describe('TemplatesController access', () => {
  /** The real controller over the real service, with Prisma and the rest mocked. */
  const build = (row: Record<string, unknown> | null) => {
    const prisma = {
      template: {
        findUnique: jest.fn(() =>
          Promise.resolve(row ? { ...fullRow, ...row } : null),
        ),
      },
      cvMetadata: { findFirst: jest.fn(() => Promise.resolve(null)) },
    };
    const composition = {
      composeTemplate: jest.fn(() =>
        Promise.resolve({
          html: '<div></div>',
          css: '',
          variables: {},
          metadata: { emptySections: [], undefinedVariables: [] },
        }),
      ),
    };
    const storage = {
      getPathFromUrl: jest.fn((url: string) => url),
      getPublicUrl: jest.fn((key: string) => Promise.resolve(`signed ${key}`)),
      getCacheableUrl: jest.fn((key: string) =>
        Promise.resolve(`signed ${key}`),
      ),
    };
    const logger = {
      log: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };
    const generate = jest.fn();
    const service = new TemplatesService(
      prisma as never,
      {} as never,
      {} as never,
      logger as never,
      {} as never,
      {} as never,
      storage as never,
      composition as never,
      {} as never,
      { queueTemplateImages: generate },
    );
    const controller = new TemplatesController(service, logger as never);
    return { controller, prisma, composition, storage, generate };
  };

  const fullRow = {
    id: TEMPLATE,
    name: 'Private',
    description: null,
    style_variables: {},
    preview_image_url: `thumbnails/auth0_owner/templates/template-${TEMPLATE}.jpg`,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    styleRelations: [],
  };
  const privateOfOwner = { auth0_user_id: OWNER, is_public: false };
  const publicOfOwner = { auth0_user_id: OWNER, is_public: true };

  describe('GET :templateId', () => {
    it('refuses a second user a private template', async () => {
      const { controller } = build(privateOfOwner);

      await expect(
        controller.getTemplateById(TEMPLATE, requestOf(OTHER)),
      ).rejects.toThrow(ForbiddenException);
    });

    it('gives the owner a private template', async () => {
      const { controller } = build(privateOfOwner);

      await expect(
        controller.getTemplateById(TEMPLATE, requestOf(OWNER)),
      ).resolves.toMatchObject({ id: TEMPLATE });
    });

    it('gives any user a public template', async () => {
      const { controller } = build(publicOfOwner);

      await expect(
        controller.getTemplateById(TEMPLATE, requestOf(OTHER)),
      ).resolves.toMatchObject({ id: TEMPLATE });
    });

    it('gives a user a private template one of their CVs uses', async () => {
      const { controller, prisma } = build(privateOfOwner);
      (prisma.cvMetadata.findFirst as jest.Mock).mockResolvedValue({
        id: 'cv-1',
      });

      await expect(
        controller.getTemplateById(TEMPLATE, requestOf(OTHER)),
      ).resolves.toMatchObject({ id: TEMPLATE });
    });

    it('is a not found for a template that does not exist', async () => {
      const { controller } = build(null);

      await expect(
        controller.getTemplateById(TEMPLATE, requestOf(OTHER)),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('GET :templateId/compose', () => {
    it('refuses a second user a private template and composes nothing', async () => {
      const { controller, composition } = build(privateOfOwner);

      await expect(
        controller.composeTemplate(TEMPLATE, requestOf(OTHER)),
      ).rejects.toThrow(ForbiddenException);
      expect(composition.composeTemplate).not.toHaveBeenCalled();
    });

    it.each([
      ['the owner of a private template', privateOfOwner, OWNER],
      ['any user of a public template', publicOfOwner, OTHER],
    ])('composes for %s', async (_name, row, userId) => {
      const { controller } = build(row);

      await expect(
        controller.composeTemplate(TEMPLATE, requestOf(userId)),
      ).resolves.toMatchObject({ html: '<div></div>' });
    });

    it('composes for a user whose CV uses the private template', async () => {
      const { controller, prisma } = build(privateOfOwner);
      (prisma.cvMetadata.findFirst as jest.Mock).mockResolvedValue({
        id: 'cv-1',
      });

      await expect(
        controller.composeTemplate(TEMPLATE, requestOf(OTHER)),
      ).resolves.toMatchObject({ html: '<div></div>' });
    });
  });

  describe('GET :templateId/thumbnail-url', () => {
    it('refuses a second user a private template and signs nothing', async () => {
      const { controller, storage } = build(privateOfOwner);

      await expect(
        controller.getThumbnailUrl(TEMPLATE, requestOf(OTHER)),
      ).rejects.toThrow(ForbiddenException);
      expect(storage.getPublicUrl).not.toHaveBeenCalled();
    });

    it.each([
      ['the owner of a private template', privateOfOwner, OWNER],
      ['any user of a public template', publicOfOwner, OTHER],
    ])('signs the thumbnail for %s', async (_name, row, userId) => {
      const { controller } = build(row);

      await expect(
        controller.getThumbnailUrl(TEMPLATE, requestOf(userId)),
      ).resolves.toEqual({ url: expect.stringContaining('signed') });
    });

    it('signs the thumbnail for a user whose CV uses the private template', async () => {
      const { controller, prisma } = build(privateOfOwner);
      (prisma.cvMetadata.findFirst as jest.Mock).mockResolvedValue({
        id: 'cv-1',
      });

      await expect(
        controller.getThumbnailUrl(TEMPLATE, requestOf(OTHER)),
      ).resolves.toEqual({ url: expect.stringContaining('signed') });
    });
  });

  describe('POST :templateId/generate-thumbnail', () => {
    it.each([
      ['private', privateOfOwner],
      ['public', publicOfOwner],
    ])('refuses a non-owner of a %s template', async (_name, row) => {
      const { controller, generate } = build(row);

      await expect(
        controller.generateThumbnail(TEMPLATE, requestOf(OTHER)),
      ).rejects.toThrow(ForbiddenException);
      expect(generate).not.toHaveBeenCalled();
    });

    it('queues the card and the page images for the owner, without rendering', async () => {
      const { controller, generate } = build(privateOfOwner);

      await expect(
        controller.generateThumbnail(TEMPLATE, requestOf(OWNER)),
      ).resolves.toEqual({
        message: 'Thumbnail generation queued',
        templateId: TEMPLATE,
      });
      expect(generate).toHaveBeenCalledWith(TEMPLATE);
    });
  });

  describe('PATCH, DELETE and duplicate by a second user', () => {
    /**
     * The real controller, service and repository over a Prisma fake that
     * answers findFirst by the `where` it is given, so a query that forgets
     * the owner returns the row and the test fails.
     */
    const buildOwned = (row: Record<string, unknown>) => {
      const stored = { ...fullRow, ...row, layout_html: '', sections: {} };
      const matches = (where: Record<string, unknown>): boolean => {
        const record = stored as Record<string, unknown>;
        const ors = (where.OR as Record<string, unknown>[] | undefined) ?? [{}];
        const not = where.NOT as { id: string } | undefined;
        return (
          (where.id === undefined || where.id === record.id) &&
          (where.auth0_user_id === undefined ||
            where.auth0_user_id === record.auth0_user_id) &&
          (where.name === undefined || where.name === record.name) &&
          (not === undefined || not.id !== record.id) &&
          ors.some((or) =>
            Object.entries(or).every(([key, value]) => record[key] === value),
          )
        );
      };
      const prisma = {
        template: {
          findUnique: jest.fn(() => Promise.resolve(stored)),
          findFirst: jest.fn(({ where }: { where: Record<string, unknown> }) =>
            Promise.resolve(matches(where) ? stored : null),
          ),
          update: jest.fn(),
          delete: jest.fn(),
          create: jest.fn(),
        },
        cvMetadata: { count: jest.fn(() => Promise.resolve(0)) },
      };
      const storage = { delete: jest.fn(), copy: jest.fn() };
      const logger = {
        log: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      };
      const service = new TemplatesService(
        prisma as never,
        new TemplateRepository(prisma as never),
        {
          isValidStyleVariables: jest.fn().mockReturnValue(true),
        } as never,
        logger as never,
        {} as never,
        {} as never,
        storage as never,
        {} as never,
        {} as never,
        {} as never,
      );
      const controller = new TemplatesController(service, logger as never);
      return { controller, prisma, storage };
    };

    it('refuses PATCH of a private template and changes nothing', async () => {
      const { controller, prisma } = buildOwned(privateOfOwner);

      await expect(
        controller.updateTemplate(
          TEMPLATE,
          { name: 'Mine now' },
          requestOf(OTHER),
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it('refuses PATCH of a public template and changes nothing', async () => {
      const { controller, prisma } = buildOwned(publicOfOwner);

      await expect(
        controller.updateTemplate(
          TEMPLATE,
          { name: 'Mine now' },
          requestOf(OTHER),
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.template.update).not.toHaveBeenCalled();
    });

    it.each([
      ['private', privateOfOwner],
      ['public', publicOfOwner],
    ])(
      'refuses DELETE of a %s template and deletes nothing',
      async (_n, row) => {
        const { controller, prisma, storage } = buildOwned(row);

        await expect(
          controller.deleteTemplate(TEMPLATE, requestOf(OTHER)),
        ).rejects.toThrow(ForbiddenException);
        expect(prisma.template.delete).not.toHaveBeenCalled();
        expect(storage.delete).not.toHaveBeenCalled();
      },
    );

    it('refuses to duplicate a private template and creates nothing', async () => {
      const { controller, prisma } = buildOwned(privateOfOwner);

      await expect(
        controller.duplicateTemplate(TEMPLATE, {}, requestOf(OTHER)),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.template.create).not.toHaveBeenCalled();
    });

    it('lets the owner PATCH, which is what the refusals are measured against', async () => {
      const { controller, prisma } = buildOwned(privateOfOwner);
      prisma.template.update.mockResolvedValue({
        ...fullRow,
        ...privateOfOwner,
        name: 'Renamed',
      });

      await expect(
        controller.updateTemplate(
          TEMPLATE,
          { name: 'Renamed' },
          requestOf(OWNER),
        ),
      ).resolves.toMatchObject({ name: 'Renamed' });
      expect(prisma.template.update).toHaveBeenCalledTimes(1);
    });
  });
});

describe('TemplatesController POST :templateId/render', () => {
  const row = {
    id: TEMPLATE,
    name: 'Private',
    description: null,
    style_variables: {},
    preview_image_url: null,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    styleRelations: [],
    auth0_user_id: OWNER,
    is_public: false,
  };

  /** The real controller and service over the real HandlebarsService, composing `html`. */
  const build = (
    html: string,
    template: Record<string, unknown> | null = row,
    composeError?: Error,
  ) => {
    const prisma = {
      template: {
        findUnique: jest.fn(() => Promise.resolve(template)),
        // The template's place among its owner's: the first, so the first persona
        count: jest.fn(() => Promise.resolve(0)),
      },
      // The built-in personas Curri's templates were given: none
      $queryRaw: jest.fn(() => Promise.resolve([])),
      cvMetadata: { findFirst: jest.fn(() => Promise.resolve(null)) },
    };
    const composition = {
      composeTemplate: jest.fn(() =>
        composeError
          ? Promise.reject(composeError)
          : Promise.resolve({
              html,
              css: '',
              variables: {},
              metadata: { emptySections: [], undefinedVariables: [] },
            }),
      ),
    };
    const logger = {
      log: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };
    const handlebars = new HandlebarsService();
    const service = new TemplatesService(
      prisma as never,
      {} as never,
      {} as never,
      logger as never,
      {} as never,
      handlebars,
      {} as never,
      composition as never,
      { dataUriFor: jest.fn().mockResolvedValue(null) } as never,
      {} as never,
    );
    const controller = new TemplatesController(service, logger as never);
    return { controller, prisma, composition, logger, handlebars };
  };

  // The global pipe of main.ts
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: true },
  });
  const validated = (body: unknown) =>
    pipe.transform(body, {
      type: 'body',
      metatype: RenderTemplateDto,
    }) as Promise<RenderTemplateDto>;

  it('accepts scenes as a boolean and keeps false', async () => {
    await expect(validated({ scenes: false })).resolves.toMatchObject({
      scenes: false,
    });
    await expect(validated({ scenes: true })).resolves.toMatchObject({
      scenes: true,
    });
    await expect(validated({})).resolves.toMatchObject({
      scenes: undefined,
    });
  });

  const NAME_HTML = '<h1>{{about_me.full_name}}</h1>';
  /** The page NAME_HTML makes for a persona. */
  const pageOf = (persona: SamplePersona) =>
    `<h1>${Handlebars.escapeExpression(persona.cv.about_me.full_name)}</h1>`;
  const nameOf = (index: number) => pageOf(SAMPLE_PERSONAS[index]);
  /** The page of the user's template (row): its persona comes from its id. */
  const OWN = pageOf(personaForId(TEMPLATE));

  describe('access', () => {
    it('renders for the owner of a private template', async () => {
      const { controller } = build(NAME_HTML);

      await expect(
        controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
      ).resolves.toEqual({ html: OWN });
    });

    it('renders for any user of a public template', async () => {
      const { controller } = build(NAME_HTML, { ...row, is_public: true });

      await expect(
        controller.renderTemplate(TEMPLATE, {}, requestOf(OTHER)),
      ).resolves.toEqual({ html: OWN });
    });

    it('renders for a user whose CV uses the private template', async () => {
      const { controller, prisma } = build(NAME_HTML);
      (prisma.cvMetadata.findFirst as jest.Mock).mockResolvedValue({
        id: 'cv-1',
      });

      await expect(
        controller.renderTemplate(TEMPLATE, {}, requestOf(OTHER)),
      ).resolves.toEqual({ html: OWN });
    });

    it('refuses a stranger a private template and composes nothing', async () => {
      const { controller, composition } = build(NAME_HTML);

      await expect(
        controller.renderTemplate(TEMPLATE, {}, requestOf(OTHER)),
      ).rejects.toThrow(ForbiddenException);
      expect(composition.composeTemplate).not.toHaveBeenCalled();
    });

    it('is a not found for a template that does not exist', async () => {
      const { controller } = build(NAME_HTML, null);

      await expect(
        controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
      ).rejects.toThrow(NotFoundException);
    });

    it('keeps a composition not found as a 404', async () => {
      const { controller } = build(
        NAME_HTML,
        row,
        new NotFoundException('gone'),
      );

      await expect(
        controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
      ).rejects.toThrow(NotFoundException);
    });

    it('answers a composition failure as a 500', async () => {
      const { controller } = build(NAME_HTML, row, new Error('bad layout'));

      await expect(
        controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
      ).rejects.toThrow(InternalServerErrorException);
    });
  });

  describe('data', () => {
    it('uses the sample data without a body', async () => {
      const { controller } = build(NAME_HTML);
      const dto = await validated({});

      await expect(
        controller.renderTemplate(TEMPLATE, dto, requestOf(OWNER)),
      ).resolves.toEqual({ html: OWN });
    });

    it("shows a Curri template the persona at its place among Curri's templates", async () => {
      const { controller, prisma } = build(NAME_HTML, {
        ...row,
        auth0_user_id: null,
        is_public: true,
      });
      (prisma.template.count as jest.Mock).mockResolvedValue(
        SAMPLE_PERSONAS.length + 3,
      );

      await expect(
        controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
      ).resolves.toEqual({ html: nameOf(3) });
      // Only the Curri templates without a persona of their own count
      expect(prisma.template.count).toHaveBeenCalledWith({
        where: {
          auth0_user_id: null,
          sample_persona: { equals: Prisma.DbNull },
          OR: [
            { created_at: { lt: row.created_at } },
            { created_at: row.created_at, id: { lt: TEMPLATE } },
          ],
        },
      });
    });

    describe("a Curri template's persona and the ones other Curri templates were given", () => {
      const curri = { ...row, auth0_user_id: null, is_public: true };
      const given = [
        { persona: SAMPLE_PERSONAS[0].id, photo: null },
        { persona: null, photo: SAMPLE_PERSONAS[1].id },
      ];

      it('skips the built-in personas given as `persona` or borrowed as `photo`', async () => {
        const { controller, prisma } = build(NAME_HTML, curri);
        (prisma.$queryRaw as jest.Mock).mockResolvedValue(given);

        await expect(
          controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
        ).resolves.toEqual({ html: nameOf(2) });

        (prisma.template.count as jest.Mock).mockResolvedValue(3);
        await expect(
          controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
        ).resolves.toEqual({ html: nameOf(5) });
      });

      it('wraps around the personas that are left', async () => {
        const { controller, prisma } = build(NAME_HTML, curri);
        (prisma.$queryRaw as jest.Mock).mockResolvedValue(given);
        (prisma.template.count as jest.Mock).mockResolvedValue(
          SAMPLE_PERSONAS.length - 2,
        );

        await expect(
          controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
        ).resolves.toEqual({ html: nameOf(2) });
      });

      it('takes all the personas when the others were given every one', async () => {
        const { controller, prisma } = build(NAME_HTML, curri);
        (prisma.$queryRaw as jest.Mock).mockResolvedValue(
          SAMPLE_PERSONAS.map((persona) => ({
            persona: persona.id,
            photo: null,
          })),
        );
        (prisma.template.count as jest.Mock).mockResolvedValue(4);

        await expect(
          controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
        ).resolves.toEqual({ html: nameOf(4) });
      });

      it('asks for no photo data, and not at all for a template with a persona or a user template', async () => {
        const { controller, prisma } = build(NAME_HTML, curri);
        await controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER));
        const [strings] = (prisma.$queryRaw as jest.Mock).mock.calls[0] as [
          string[],
        ];
        expect(strings.join('?')).not.toContain('photo_data');

        const withPersona = build(NAME_HTML, {
          ...curri,
          sample_persona: { persona: SAMPLE_PERSONAS[9].id },
        });
        await expect(
          withPersona.controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
        ).resolves.toEqual({ html: nameOf(9) });
        expect(withPersona.prisma.$queryRaw).not.toHaveBeenCalled();
        expect(withPersona.prisma.template.count).not.toHaveBeenCalled();

        const user = build(NAME_HTML);
        await user.controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER));
        expect(user.prisma.$queryRaw).not.toHaveBeenCalled();
      });
    });

    describe("a template's own persona", () => {
      const written = {
        cv: { ...SAMPLE_PERSONAS[4].cv },
        photo: SAMPLE_PERSONAS[5].id,
      };
      const WRITTEN = pageOf(SAMPLE_PERSONAS[4]);

      it('is a built-in persona assigned by id, for a user template too', async () => {
        const { controller } = build(NAME_HTML, {
          ...row,
          sample_persona: { persona: SAMPLE_PERSONAS[11].id },
        });

        await expect(
          controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
        ).resolves.toEqual({ html: nameOf(11) });
        const listed = await controller.getSamplePersonas(
          TEMPLATE,
          requestOf(OWNER),
        );
        expect(listed.default_persona).toBe(SAMPLE_PERSONAS[11].id);
        expect(listed.personas.map((persona) => persona.id)).toEqual(
          SAMPLE_PERSONAS.map((persona) => persona.id),
        );
      });

      it('is shown by default, listed first as `own`, and by asking for `own`', async () => {
        const { controller } = build(NAME_HTML, {
          ...row,
          sample_persona: written,
        });

        await expect(
          controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
        ).resolves.toEqual({ html: WRITTEN });
        const body = await validated({ sample: { persona: 'own' } });
        await expect(
          controller.renderTemplate(TEMPLATE, body, requestOf(OWNER)),
        ).resolves.toEqual({ html: WRITTEN });
        const listed = await controller.getSamplePersonas(
          TEMPLATE,
          requestOf(OWNER),
        );
        expect(listed.default_persona).toBe('own');
        expect(listed.personas.map((persona) => persona.id)).toEqual([
          'own',
          ...SAMPLE_PERSONAS.map((persona) => persona.id),
        ]);
        expect(listed.personas[0]).toMatchObject({
          full_name: SAMPLE_PERSONAS[4].cv.about_me.full_name,
          target_job_title: SAMPLE_PERSONAS[4].cv.about_me.target_job_title,
        });
      });

      it('still lets a built-in persona be asked for', async () => {
        const { controller } = build(NAME_HTML, {
          ...row,
          sample_persona: written,
        });
        const body = await validated({
          sample: { persona: SAMPLE_PERSONAS[1].id },
        });

        await expect(
          controller.renderTemplate(TEMPLATE, body, requestOf(OWNER)),
        ).resolves.toEqual({ html: nameOf(1) });
      });

      it('shows the borrowed portrait, or its own photo, in the photo spot', async () => {
        const photoPage = '<img src="{{about_me.photo}}">';
        const own = 'data:image/webp;base64,AAAA';

        const own3 = build(photoPage, {
          ...row,
          sample_persona: {
            cv: written.cv,
            photo_data: own,
            photo_source: {
              page: 'https://unsplash.com/photos/a-b-Ab12',
              image: 'https://images.unsplash.com/photo-1-a',
              photographer: 'Jane Doe',
            },
          },
        });
        await expect(
          own3.controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
        ).resolves.toEqual({ html: `<img src="${own}" />` });

        // The borrowed portrait is the built-in's, whatever it is made of
        const borrowed = build(photoPage, { ...row, sample_persona: written });
        const { html } = await borrowed.controller.renderTemplate(
          TEMPLATE,
          {},
          requestOf(OWNER),
        );
        expect(html).toContain(`src="${portraitOf(written.photo)}"`);
      });

      it('lists the avatar made from its own photo', async () => {
        const bytes = await sharp({
          create: { width: 480, height: 600, channels: 3, background: '#a33' },
        })
          .webp()
          .toBuffer();
        const { controller } = build(NAME_HTML, {
          ...row,
          sample_persona: {
            cv: written.cv,
            photo_data: `data:image/webp;base64,${bytes.toString('base64')}`,
            photo_source: {
              page: 'https://unsplash.com/photos/a-b-Ab12',
              image: 'https://images.unsplash.com/photo-1-a',
              photographer: 'Jane Doe',
            },
          },
        });

        const listed = await controller.getSamplePersonas(
          TEMPLATE,
          requestOf(OWNER),
        );

        expect(listed.personas[0].avatar).toMatch(/^data:image\/webp;base64,/);
      });

      it('falls back to the computed pick when `own` is asked for and there is none', async () => {
        const { controller } = build(NAME_HTML);
        const body = await validated({ sample: { persona: 'own' } });

        await expect(
          controller.renderTemplate(TEMPLATE, body, requestOf(OWNER)),
        ).resolves.toEqual({ html: OWN });
      });

      it.each([
        ['an id that is no longer a built-in', { persona: 'removed-persona' }],
        ['a CV that is not valid', { cv: {}, photo: SAMPLE_PERSONAS[5].id }],
        ['a value that is not an object', 'broken'],
      ])('falls back to the computed pick for %s', async (_name, stored) => {
        const { controller } = build(NAME_HTML, {
          ...row,
          sample_persona: stored,
        });

        await expect(
          controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
        ).resolves.toEqual({ html: OWN });
        const listed = await controller.getSamplePersonas(
          TEMPLATE,
          requestOf(OWNER),
        );
        expect(listed.default_persona).toBe(personaForId(TEMPLATE).id);
        expect(listed.personas[0].id).not.toBe('own');
      });
    });

    it("shows a user's template the persona of its id, whatever their other templates", async () => {
      const { controller, prisma } = build(NAME_HTML);

      await expect(
        controller.renderTemplate(TEMPLATE, {}, requestOf(OWNER)),
      ).resolves.toEqual({ html: OWN });
      expect(prisma.template.count).not.toHaveBeenCalled();
    });

    it('takes a null sample as no sample', async () => {
      const { controller } = build(NAME_HTML);
      const body = await validated({ sample: null });

      await expect(
        controller.renderTemplate(TEMPLATE, body, requestOf(OWNER)),
      ).resolves.toEqual({ html: OWN });
    });

    it('refuses a sample that is a list', async () => {
      await expect(
        validated({ sample: [{ persona: 'maya-chen' }] }),
      ).rejects.toThrow(BadRequestException);
    });

    it("prints the persona's portrait, as a WebP, in the photo spot", async () => {
      const persona = SAMPLE_PERSONAS[7];
      const file = portraitFile(persona.id);
      // A real portrait is used as it is; otherwise a small one for this test only
      const made = !fs.existsSync(file);
      if (made) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(
          file,
          await sharp({
            create: { width: 4, height: 5, channels: 3, background: '#888' },
          })
            .webp()
            .toBuffer(),
        );
      }
      try {
        const { controller } = build('<img src="{{about_me.photo}}">');
        const body = await validated({ sample: { persona: persona.id } });

        const { html } = await controller.renderTemplate(
          TEMPLATE,
          body,
          requestOf(OWNER),
        );

        // Through the sanitizer whole: a data:image/webp source is kept
        expect(html).toContain(
          `src="data:image/webp;base64,${fs.readFileSync(file).toString('base64')}"`,
        );
      } finally {
        if (made) fs.rmSync(file);
      }
    });

    it('uses the asked persona and sections, and keeps the default sections for the rest', async () => {
      const html =
        NAME_HTML +
        '{{#render_section "languages"}}<p>languages</p>{{/render_section}}' +
        '{{#render_section "projects"}}<p>projects</p>{{/render_section}}' +
        '{{#render_section "skills"}}<p>skills</p>{{/render_section}}' +
        '{{#render_section "summary"}}<p>summary</p>{{/render_section}}';
      const { controller } = build(html);
      const body = await validated({
        sample: {
          persona: SAMPLE_PERSONAS[5].id,
          section_visibility: { languages: true, skills: false },
        },
      });

      // Projects is off by default in a sample, summary on
      await expect(
        controller.renderTemplate(TEMPLATE, body, requestOf(OWNER)),
      ).resolves.toEqual({
        html: `${nameOf(5)}<p>languages</p><p>summary</p>`,
      });
    });

    it("lists the personas with the template's default persona and sections", async () => {
      const { controller } = build(NAME_HTML);

      const listed = await controller.getSamplePersonas(
        TEMPLATE,
        requestOf(OWNER),
      );

      expect(listed.default_persona).toBe(personaForId(TEMPLATE).id);
      expect(listed.default_section_visibility).toMatchObject({
        experience: true,
        projects: false,
      });
      expect(listed.personas.map((persona) => persona.id)).toEqual(
        SAMPLE_PERSONAS.map((persona) => persona.id),
      );
    });

    it('refuses a stranger the personas of a private template', async () => {
      const { controller } = build(NAME_HTML);

      await expect(
        controller.getSamplePersonas(TEMPLATE, requestOf(OTHER)),
      ).rejects.toThrow(ForbiddenException);
    });

    it("shows the template's own persona for an unknown one", async () => {
      const { controller } = build(NAME_HTML);
      const body = await validated({ sample: { persona: 'nobody' } });

      await expect(
        controller.renderTemplate(TEMPLATE, body, requestOf(OWNER)),
      ).resolves.toEqual({ html: OWN });
    });

    it('refuses a sample with a field it does not know', async () => {
      await expect(
        validated({ sample: { persona: 'maya-chen', photo: 'x' } }),
      ).rejects.toThrow(BadRequestException);
    });

    it("uses the body's data instead of the sample data", async () => {
      const { controller } = build(NAME_HTML);
      const body = await validated({
        data: { about_me: { full_name: 'Maya Chen' } },
      });

      await expect(
        controller.renderTemplate(TEMPLATE, body, requestOf(OWNER)),
      ).resolves.toEqual({ html: '<h1>Maya Chen</h1>' });
    });

    it('gives the helpers the sections, order and visibility the browser sends', async () => {
      const html =
        '{{#*inline "cv_section_summary"}}[summary {{summary}}]{{/inline}}' +
        '{{#*inline "cv_section_skills"}}[skills]{{/inline}}' +
        '{{#each (ordered_sections "summary,skills")}}{{> (lookup . "partial") ..}}{{/each}}' +
        '{{#render_section "summary"}}<p>shown</p>{{else}}<p>hidden</p>{{/render_section}}';
      const { controller } = build(html);
      const body = await validated({
        data: {
          summary: 'Hello',
          section_order: ['skills', 'summary'],
          section_visibility: { summary: true },
          section_metadata: {},
        },
      });

      await expect(
        controller.renderTemplate(TEMPLATE, body, requestOf(OWNER)),
      ).resolves.toEqual({ html: '[skills][summary Hello]<p>shown</p>' });
    });

    it('leaves the nested content of data untouched through the ValidationPipe', async () => {
      const data = {
        about_me: { full_name: 'Maya', links: [{ key: 'Web', value: '1' }] },
        experience: [
          { company: 'A', bullets: ['x', 'y'], start: '2020-01', end: null },
        ],
        section_visibility: { experience: true, summary: false },
        section_order: ['experience'],
        section_metadata: { experience: { title: 'Work', count: 3 } },
        numeric_text: '123',
        flag: 'true',
        empty: '',
        nothing: null,
        count: 7,
        nested: { deeper: { deepest: [1, [2, 3], { a: 'b' }] } },
      };

      const dto = await validated({ data });

      expect(dto.data).toEqual(data);
      expect(JSON.stringify(dto.data)).toBe(JSON.stringify(data));
    });

    it('rejects a body with a field other than data, or a data that is not an object', async () => {
      await expect(validated({ data: {}, extra: 1 })).rejects.toThrow(
        BadRequestException,
      );
      await expect(validated({ data: 'text' })).rejects.toThrow(
        BadRequestException,
      );
      await expect(validated({ data: [1] })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('accepts an empty body', async () => {
      const dto = await validated({});

      expect(dto.data).toBeUndefined();
    });

    it('accepts a cvId that is a UUID, and rejects anything else', async () => {
      const cvId = '6f1c2a3e-8b1d-4f55-9a53-1d2b3c4d5e6f';

      expect((await validated({ data: {}, cvId })).cvId).toBe(cvId);
      await expect(validated({ data: {}, cvId: 'cv-1' })).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('sanitizing', () => {
    it('returns a hostile value in data sanitized', async () => {
      const { controller } = build('<div>{{{bio}}}</div>');
      const body = await validated({
        data: {
          bio: '<img src=x onerror=alert(1)><script>alert(2)</script>ok',
        },
      });

      const { html } = await controller.renderTemplate(
        TEMPLATE,
        body,
        requestOf(OWNER),
      );

      expect(html).not.toContain('onerror');
      expect(html).not.toContain('<script');
      expect(html).toContain('ok');
    });
  });

  describe('a template that does not render', () => {
    it('is a 422 with the code for an unknown helper', async () => {
      const { controller, logger } = build(
        '<p>{{nope about_me.full_name}}</p>',
      );

      const error = await controller
        .renderTemplate(TEMPLATE, {}, requestOf(OWNER))
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect((error as UnprocessableEntityException).getStatus()).toBe(422);
      expect((error as UnprocessableEntityException).getResponse()).toEqual({
        message: 'Template rendering error: Missing helper: "nope"',
        code: 'TEMPLATE_RENDER_FAILED',
      });
      expect(logger.warn).toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('is a 422 with only the first line of a parse error', async () => {
      const { controller } = build('<p>{{#if}}</p>\n<p>{{/each}}</p>');

      const error = (await controller
        .renderTemplate(TEMPLATE, {}, requestOf(OWNER))
        .catch((e: unknown) => e)) as UnprocessableEntityException;

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      const { message, code } = error.getResponse() as {
        message: string;
        code: string;
      };
      expect(code).toBe('TEMPLATE_RENDER_FAILED');
      expect(message).toMatch(/^Template rendering error: /);
      expect(message).not.toContain('\n');
    });
  });

  describe('against the PDF path', () => {
    it('returns the HTML compileHtmlWithData produces for the same template and data', async () => {
      const html =
        '<h1>{{about_me.full_name}}</h1>' +
        '{{#each experience}}<p>{{company}} {{formatDate start end}}</p>{{/each}}' +
        '{{#render_section "summary"}}<div>{{{summary}}}</div>{{/render_section}}' +
        '<img src=x onerror=alert(1)>';
      const data = {
        about_me: { full_name: 'Maya <b>Chen</b>' },
        experience: [
          { company: 'A', start: '2020-01', end: 'present' },
          { company: 'B', start: '2018', end: '2019-06' },
        ],
        summary: 'About <i>me</i><script>x()</script>',
        section_visibility: { summary: true },
        section_order: ['summary'],
        section_metadata: {},
      };
      const { controller, handlebars, logger } = build(html);
      const body = await validated({ data });

      const route = await controller.renderTemplate(
        TEMPLATE,
        body,
        requestOf(OWNER),
      );
      const pdf = (
        CvService.prototype.compileHtmlWithData as (
          this: unknown,
          html: string,
          data: Record<string, unknown>,
        ) => { success: boolean; data: string }
      ).call({ handlebarsService: handlebars, logger }, html, data);

      expect(pdf.success).toBe(true);
      expect(route.html).toBe(pdf.data);
      expect(route.html).toContain('January 2020 - Present');
    });

    it('renders the sample data as the thumbnail path does', async () => {
      const html =
        '<h1>{{about_me.full_name}}</h1>' +
        '{{#each skills.categorized}}<span>{{category_name}}</span>{{/each}}' +
        '{{#each experience}}<p>{{company_name}} {{formatDate start_date end_date}}</p>{{/each}}' +
        '<footer>a template long enough for the thumbnail to be made</footer>';
      const { controller, prisma, composition, handlebars, logger } =
        build(html);
      // The thumbnail path itself, not a second call of the same compile
      const thumbnailHtml: string[] = [];
      (prisma.template as Record<string, unknown>).update = jest.fn();
      (prisma as Record<string, unknown>).$executeRaw = jest.fn(() =>
        Promise.resolve(1),
      );
      const thumbnails = new TemplatesService(
        prisma as never,
        {} as never,
        {} as never,
        logger as never,
        {
          generateThumbnail: jest.fn((compiled: string) => {
            thumbnailHtml.push(compiled);
            return Promise.resolve(Buffer.from('jpeg'));
          }),
        } as never,
        handlebars,
        {
          upload: jest.fn(() => Promise.resolve({ path: 'p', url: 'u' })),
        } as never,
        composition as never,
        {} as never,
        {} as never,
      );

      await thumbnails.generateAndUploadThumbnail(TEMPLATE);
      const route = await controller.renderTemplate(
        TEMPLATE,
        {},
        requestOf(OWNER),
      );

      expect(thumbnailHtml).toHaveLength(1);
      expect(route.html).toBe(thumbnailHtml[0]);
      // and it is the template's sample CV, not an empty render
      const persona = personaForId(TEMPLATE).cv;
      const escape = (text: string) => Handlebars.escapeExpression(text);
      expect(route.html).toContain(
        `<h1>${escape(persona.about_me.full_name)}</h1>`,
      );
      expect(route.html).toContain(
        `<span>${escape(persona.skills.categorized![0].category_name)}</span>`,
      );
      expect(route.html).toContain(escape(persona.experience[0].company_name));
    });
  });
});

describe('TemplatesController list options', () => {
  const build = () => {
    const service = {
      getTemplatesForUser: jest.fn(() => Promise.resolve({ data: [] })),
      getStylesInUse: jest.fn(() => Promise.resolve([])),
      getTemplateRows: jest.fn(() => Promise.resolve({ rows: [] })),
    };
    const logger = { log: jest.fn() };
    const controller = new TemplatesController(
      service as never,
      logger as never,
    );
    return { controller, service };
  };

  it('passes sort, photo=true and the repeated styleId on', async () => {
    const { controller, service } = build();

    await controller.getTemplates(
      requestOf(OWNER),
      2,
      24,
      ['modern', 'ats'],
      undefined,
      'everything',
      'cv',
      'name_asc',
      'true',
    );

    expect(service.getTemplatesForUser).toHaveBeenCalledWith(
      OWNER,
      2,
      24,
      undefined,
      ['modern', 'ats'],
      'everything',
      'cv',
      { sort: 'name_asc', photo: true },
    );
  });

  it('leaves the sort and the photo filter off when not asked for', async () => {
    const { controller, service } = build();

    await controller.getTemplates(requestOf(OWNER), 1, 10);

    expect(service.getTemplatesForUser).toHaveBeenCalledWith(
      OWNER,
      1,
      10,
      undefined,
      undefined,
      undefined,
      undefined,
      { sort: undefined, photo: false },
    );
  });

  it('passes the rows request on, with a single styleId as a list of one', async () => {
    const { controller, service } = build();

    await controller.getTemplateRows('style', 6, 4, 8, 'oldest', 'true', 'ats');

    expect(service.getTemplateRows).toHaveBeenCalledWith('style', {
      offset: 6,
      rows: 4,
      cards: 8,
      sort: 'oldest',
      photo: true,
      styleIds: ['ats'],
    });
  });

  it('leaves the rows sort, photo and styles off when not asked for', async () => {
    const { controller, service } = build();

    await controller.getTemplateRows('photo', 0, 6, 6);

    expect(service.getTemplateRows).toHaveBeenCalledWith('photo', {
      offset: 0,
      rows: 6,
      cards: 6,
      sort: undefined,
      photo: false,
      styleIds: undefined,
    });
  });

  it('lists the styles in use for the caller', async () => {
    const { controller, service } = build();

    await controller.getStylesInUse(requestOf(OTHER));

    expect(service.getStylesInUse).toHaveBeenCalledWith(OTHER);
  });
});

describe('GET :templateId/compose and the 3D scenes', () => {
  const build = (sceneJs: string | null) => {
    const bake = jest.fn();
    const prisma = {
      template: {
        findUnique: jest.fn(() =>
          Promise.resolve({
            id: TEMPLATE,
            auth0_user_id: OWNER,
            is_public: true,
          }),
        ),
      },
      cvMetadata: { findFirst: jest.fn(() => Promise.resolve(null)) },
    };
    const composition = {
      composeTemplate: jest.fn(() =>
        Promise.resolve({
          html: '<div data-scene="hero"></div>',
          css: '',
          variables: {},
          scene_js: sceneJs,
          metadata: { emptySections: [], undefinedVariables: [] },
        }),
      ),
    };
    const logger = {
      log: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };
    const service = new TemplatesService(
      prisma as never,
      {} as never,
      {} as never,
      logger as never,
      {} as never,
      {} as never,
      {} as never,
      composition as never,
      {} as never,
      {} as never,
      { bake } as never,
    );
    return {
      controller: new TemplatesController(service, logger as never),
      service,
      bake,
    };
  };

  it('says a template has scenes, draws none, and sends the scene file, scale and runtime version', async () => {
    const { controller, bake } = build('export default {}');

    const result = await controller.composeTemplate(TEMPLATE, requestOf(OTHER));

    expect(result.has_scenes).toBe(true);
    expect(bake).not.toHaveBeenCalled();
    expect(result.html).toBe('<div data-scene="hero"></div>');
    expect(result.scene_js).toBe('export default {}');
    expect(result.scene_scale).toBe(VIEW_SCENE_SCALE);
    expect(result.scene_runtime_version).toBe(sceneRuntimeVersion());
    expect(result.scene_runtime_version).toMatch(/^[0-9a-f]{16}$/);
  });

  it('says a template without a scene file has no scenes', async () => {
    const { controller } = build(null);

    const result = await controller.composeTemplate(TEMPLATE, requestOf(OTHER));

    expect(result.has_scenes).toBe(false);
    expect(result).not.toHaveProperty('scene_js');
    expect(result).not.toHaveProperty('scene_scale');
    expect(result).not.toHaveProperty('scene_runtime_version');
  });

  it.each([
    [{ scenes: false }, false],
    [{ scenes: true }, true],
    [{}, undefined],
  ])(
    'passes scenes from the render body %j to the service',
    async (body, scenes) => {
      const { controller, service } = build('export default {}');
      const render = jest
        .spyOn(service, 'renderTemplate')
        .mockResolvedValue({ html: '' });

      await controller.renderTemplate(TEMPLATE, body, requestOf(OTHER));

      expect(render).toHaveBeenCalledWith(
        TEMPLATE,
        OTHER,
        undefined,
        undefined,
        undefined,
        undefined,
        scenes,
      );
    },
  );
});
