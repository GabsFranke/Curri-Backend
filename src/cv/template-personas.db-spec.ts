/**
 * Real-database checks of which persona a template's previews show: a
 * template's own persona, the computed pick of a Curri template (its place
 * among the Curri templates without one, into the built-in personas no Curri
 * template was given), and a user's template's pick from its id. The pick
 * reads `sample_persona` with a raw query and a JSON null filter, which mocks
 * cannot check.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   TEMPLATE_GALLERY_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     node --experimental-vm-modules ./node_modules/jest/bin/jest.js \
 *     --testRegex='template-personas\.db-spec\.ts$' --coverage=false --runInBand src/cv/template-personas.db-spec.ts
 *
 * The Curri templates it writes are dated 1990, before any other a test
 * writes, so their places in the order are fixed; the throwaway database
 * holds no other Curri template with a persona. They are deleted at the end.
 */
import { randomUUID } from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import { TemplateRepository } from './repositories/template.repository';
import { TemplatesService } from './templates.service';
import { SAMPLE_PERSONAS, personaForId } from './sample-cv/sample-cv';
import { OWN_PERSONA_ID } from './sample-cv/template-persona';

jest.setTimeout(120_000);

const DB_URL = process.env.TEMPLATE_GALLERY_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set TEMPLATE_GALLERY_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
const USER = `auth0|personas-${RUN}`;

const [GIVEN, BORROWED, FIRST_FREE, SECOND_FREE] = SAMPLE_PERSONAS;

/** A written persona: a built-in persona's CV under another name, borrowing a portrait. */
const written = {
  cv: {
    ...GIVEN.cv,
    about_me: { ...GIVEN.cv.about_me, full_name: `Written Person ${RUN}` },
  },
  photo: BORROWED.id,
};

describe('Template personas on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const logger = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  } as unknown as LoggerService;
  const service = new TemplatesService(
    prisma as unknown as PrismaService,
    new TemplateRepository(prisma as unknown as PrismaService),
    {} as never,
    logger,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const ids: Record<string, string> = {};
  const create = async (
    key: string,
    day: number,
    owner: string | null,
    persona?: unknown,
  ) => {
    const row = await prisma.template.create({
      data: {
        name: `Persona ${key} ${RUN}`,
        auth0_user_id: owner,
        is_public: owner === null,
        created_at: new Date(Date.UTC(1990, 0, day)),
        sample_persona:
          persona === undefined
            ? Prisma.DbNull
            : (persona as Prisma.InputJsonValue),
      },
      select: { id: true },
    });
    ids[key] = row.id;
  };

  beforeAll(async () => {
    await prisma.appUser.create({
      data: { auth0_user_id: USER, email: `personas-${RUN}@example.com` },
    });
    await create('given', 1, null, { persona: GIVEN.id });
    await create('firstFree', 2, null);
    await create('secondFree', 3, null);
    await create('written', 4, null, written);
    await create('broken', 5, null, { persona: 'nobody-at-all' });
    await create('users', 6, USER);
  });

  afterAll(async () => {
    await prisma.template.deleteMany({
      where: { id: { in: Object.values(ids) } },
    });
    await prisma.appUser.deleteMany({ where: { auth0_user_id: USER } });
    await prisma.$disconnect();
  });

  it('shows the persona a template was given', async () => {
    const listed = await service.samplePersonas(ids.given);
    expect(listed.default_persona).toBe(GIVEN.id);
  });

  it('gives Curri templates without one the built-in personas no Curri template was given, in order', async () => {
    // GIVEN is given and BORROWED's portrait is borrowed, so neither is picked
    expect((await service.samplePersonas(ids.firstFree)).default_persona).toBe(
      FIRST_FREE.id,
    );
    expect((await service.samplePersonas(ids.secondFree)).default_persona).toBe(
      SECOND_FREE.id,
    );
    const sample = await service.sampleCv(ids.firstFree);
    expect((sample.about_me as { full_name: string }).full_name).toBe(
      FIRST_FREE.cv.about_me.full_name,
    );
  });

  it('lists a written persona first as own, with its photo, and shows it by default', async () => {
    const listed = await service.samplePersonas(ids.written);
    expect(listed.default_persona).toBe(OWN_PERSONA_ID);
    expect(listed.personas[0]).toMatchObject({
      id: OWN_PERSONA_ID,
      full_name: written.cv.about_me.full_name,
    });
    expect(listed.personas[0].avatar).toMatch(/^data:image\/webp;base64,/);
    const sample = await service.sampleCv(ids.written, {
      persona: OWN_PERSONA_ID,
    });
    expect((sample.about_me as { full_name: string }).full_name).toBe(
      written.cv.about_me.full_name,
    );
    // Another persona can still be asked for
    const other = await service.sampleCv(ids.written, { persona: GIVEN.id });
    expect((other.about_me as { full_name: string }).full_name).toBe(
      GIVEN.cv.about_me.full_name,
    );
  });

  it('falls back to the computed pick when the stored persona is not valid', async () => {
    const listed = await service.samplePersonas(ids.broken);
    expect(SAMPLE_PERSONAS.map((p) => p.id)).toContain(listed.default_persona);
    expect(listed.personas[0].id).not.toBe(OWN_PERSONA_ID);
  });

  it("gives a user's template the persona its id picks", async () => {
    const listed = await service.samplePersonas(ids.users);
    expect(listed.default_persona).toBe(personaForId(ids.users).id);
  });
});
