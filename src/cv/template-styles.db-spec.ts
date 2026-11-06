/**
 * Real-database checks of template tags and of template writes: another user
 * cannot clear the style tags of a public or private template of someone else
 * (an empty list used to skip the owner check), the owner can clear her own,
 * a file write clears the stored check, and writes to one template from two
 * instances (two Prisma clients) lose no section.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   TEMPLATE_STYLES_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/cv --testRegex='template-styles\.db-spec\.ts$' --coverage=false --runInBand
 *
 * The checks write templates, a style and a user made for the run, deleted
 * at the end.
 */
import { randomUUID } from 'crypto';
import { ForbiddenException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import { CssValidationService } from './css-validation.service';
import { LayoutValidationService } from './layout-validation.service';
import { StyleGenerationService } from './style-generation.service';
import { TemplateCompositionService } from './template-composition.service';
import { TemplateWriteService } from './template-write.service';
import { TemplatesService } from './templates.service';

jest.setTimeout(120_000);

const DB_URL = process.env.TEMPLATE_STYLES_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set TEMPLATE_STYLES_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
const OWNER = `auth0|template-styles-owner-${RUN}`;
const OTHER = `auth0|template-styles-other-${RUN}`;

describe('Template tags and writes on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  // A second process of the app: its own connections, so its writes race for real
  const prismaB = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const logger = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  } as unknown as LoggerService;
  const templates = new TemplatesService(
    prisma as unknown as PrismaService,
    {} as never,
    {} as never,
    logger,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const writerOn = (client: PrismaClient) => {
    const styles = new StyleGenerationService();
    return new TemplateWriteService(
      client as unknown as PrismaService,
      new LayoutValidationService(),
      new CssValidationService(styles),
      styles,
      { scheduleTemplateThumbnailGeneration: jest.fn() } as never,
      { checkAndStore: jest.fn() } as never,
      logger,
      new TemplateCompositionService(
        null as never,
        null as never,
        null as never,
      ),
    );
  };

  let styleId = '';
  const created: string[] = [];

  const makeTemplate = async (
    data: Partial<Prisma.TemplateUncheckedCreateInput>,
  ): Promise<string> => {
    const row = await prisma.template.create({
      data: { name: `template-styles-${RUN}-${created.length}`, ...data },
    });
    created.push(row.id);
    await prisma.templateStyleRelation.create({
      data: { template_id: row.id, style_id: styleId },
    });
    return row.id;
  };

  const tagCount = (templateId: string) =>
    prisma.templateStyleRelation.count({ where: { template_id: templateId } });

  beforeAll(async () => {
    await prisma.appUser.createMany({
      data: [
        { auth0_user_id: OWNER, email: `ts-owner-${RUN}@example.test` },
        { auth0_user_id: OTHER, email: `ts-other-${RUN}@example.test` },
      ],
    });
    styleId = (
      await prisma.templateStyle.create({ data: { name: `ts-style-${RUN}` } })
    ).id;
  });

  afterAll(async () => {
    await prisma.template.deleteMany({ where: { id: { in: created } } });
    await prisma.templateStyle.deleteMany({ where: { id: styleId } });
    await prisma.appUser.deleteMany({
      where: { auth0_user_id: { in: [OWNER, OTHER] } },
    });
    await prisma.$disconnect();
    await prismaB.$disconnect();
  });

  describe('set_template_styles with an empty list', () => {
    it("does not let another user clear a public template's tags", async () => {
      const seed = await makeTemplate({ is_public: true });
      const ownedPublic = await makeTemplate({
        is_public: true,
        auth0_user_id: OWNER,
      });

      await expect(
        templates.setTemplateStyles(seed, OTHER, []),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        templates.setTemplateStyles(ownedPublic, OTHER, []),
      ).rejects.toThrow(ForbiddenException);

      expect(await tagCount(seed)).toBe(1);
      expect(await tagCount(ownedPublic)).toBe(1);
    });

    it("does not let another user clear a private template's tags", async () => {
      const mine = await makeTemplate({ auth0_user_id: OWNER });

      await expect(
        templates.setTemplateStyles(mine, OTHER, []),
      ).rejects.toThrow(ForbiddenException);

      expect(await tagCount(mine)).toBe(1);
    });

    it('does not let the owner clear the tags of her own public template', async () => {
      const ownedPublic = await makeTemplate({
        is_public: true,
        auth0_user_id: OWNER,
      });

      await expect(
        templates.setTemplateStyles(ownedPublic, OWNER, []),
      ).rejects.toThrow(ForbiddenException);

      expect(await tagCount(ownedPublic)).toBe(1);
    });

    it('lets the owner clear her own private template', async () => {
      const mine = await makeTemplate({ auth0_user_id: OWNER });

      await expect(
        templates.setTemplateStyles(mine, OWNER, []),
      ).resolves.toEqual([]);

      expect(await tagCount(mine)).toBe(0);
    });
  });

  describe('a file write', () => {
    it('clears the stored check, which described the old content', async () => {
      const id = await makeTemplate({ auth0_user_id: OWNER });
      await prisma.$executeRaw`
        UPDATE "user_content"."templates"
        SET "check_report" = '{"passed":true}'::jsonb, "checked_at" = now()
        WHERE "id" = ${id}`;

      await writerOn(prisma).writeFile(
        id,
        OWNER,
        'sections/summary.hbs',
        '<p>{{summary}}</p>',
      );

      const row = await prisma.template.findUniqueOrThrow({ where: { id } });
      expect(row.check_report).toBeNull();
      expect(row.checked_at).toBeNull();
      expect(row.sections).toEqual({ summary: '<p>{{summary}}</p>' });
    });

    it('loses no section when two instances write one template at once', async () => {
      const id = await makeTemplate({ auth0_user_id: OWNER });
      const keys = [
        'about_me',
        'summary',
        'experience',
        'education',
        'projects',
        'skills',
        'certifications',
        'awards',
      ];
      const writers = [writerOn(prisma), writerOn(prismaB)];

      await Promise.all(
        keys.map((key, i) =>
          writers[i % 2].writeFile(
            id,
            OWNER,
            `sections/${key}.hbs`,
            `<p>${key}</p>`,
          ),
        ),
      );

      const row = await prisma.template.findUniqueOrThrow({ where: { id } });
      expect(Object.keys(row.sections as object).sort()).toEqual(
        [...keys].sort(),
      );
    });
  });
});
