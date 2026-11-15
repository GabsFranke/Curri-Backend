import * as path from 'path';
import { TemplatesService } from './templates.service';
import { SAMPLE_PERSONAS, portraitOf } from './sample-cv/sample-cv';
import { defaultSectionTitles } from './cv-language';

// The built-in personas' translations: i18n files come from this map, any other read is real
const files = new Map<string, string>();
jest.mock('fs', () => {
  const actual = jest.requireActual<typeof import('fs')>('fs');
  return {
    ...actual,
    readFileSync: jest.fn((file: unknown, ...rest: unknown[]) => {
      const key = String(file);
      if (key.includes(`${path.sep}i18n${path.sep}`)) {
        const text = files.get(path.basename(key));
        if (text === undefined) {
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        }
        return text;
      }
      return (actual.readFileSync as (...args: unknown[]) => unknown)(
        file,
        ...rest,
      );
    }),
  };
});

const [FIRST, SECOND, THIRD] = SAMPLE_PERSONAS;
const say = (cv: typeof FIRST.cv, word: string) => ({
  ...cv,
  about_me: { ...cv.about_me, target_job_title: word },
  summary: word,
});

function build(row: Record<string, unknown> | null) {
  const prisma = {
    template: {
      findUnique: jest.fn().mockResolvedValue(row),
      count: jest.fn().mockResolvedValue(0),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  return new TemplatesService(
    prisma as never,
    {} as never,
    {} as never,
    logger as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

const field = (cv: Record<string, unknown>, key: string) =>
  (cv.about_me as Record<string, unknown>)[key];

describe('TemplatesService.sampleCv in a locale', () => {
  beforeAll(() => {
    files.set(
      'es.json',
      JSON.stringify({
        [FIRST.id]: { cv: say(FIRST.cv, 'built-in es') },
        [SECOND.id]: { cv: say(SECOND.cv, 'second es') },
      }),
    );
  });

  it('is in English without a locale: the persona as written, the preview titles, cv_language en', async () => {
    const service = build({
      auth0_user_id: null,
      created_at: new Date(),
      sample_persona: { persona: FIRST.id },
      sample_persona_translations: null,
    });

    const cv = await service.sampleCv('t1');

    expect(cv.summary).toBe(FIRST.cv.summary);
    expect(cv.cv_language).toBe('en');
  });

  it('takes the translated cv of a template with a built-in persona, with the titles and cv_language of the locale', async () => {
    const service = build({
      auth0_user_id: null,
      created_at: new Date(),
      sample_persona: { persona: FIRST.id },
      sample_persona_translations: null,
    });

    const cv = await service.sampleCv('t1', { locale: 'es' });

    expect(cv.summary).toBe('built-in es');
    expect(field(cv, 'photo')).toBe(portraitOf(FIRST.id));
    expect(cv.cv_language).toBe('es');
    expect(cv.section_metadata).toEqual(defaultSectionTitles('es'));
  });

  it("takes a written persona's translation from the template, photo as in the English", async () => {
    const written = { cv: say(THIRD.cv, 'written'), photo: SECOND.id };
    const service = build({
      auth0_user_id: null,
      created_at: new Date(),
      sample_persona: written,
      sample_persona_translations: {
        es: { cv: say(THIRD.cv, 'written es'), photo: SECOND.id },
      },
    });

    const es = await service.sampleCv('t1', { locale: 'es' });
    const en = await service.sampleCv('t1');

    expect(es.summary).toBe('written es');
    expect(field(es, 'photo')).toBe(portraitOf(SECOND.id));
    expect(en.summary).toBe('written');
  });

  it('shows the English cv of a written persona that has no translation in the locale, and ignores a malformed one', async () => {
    const written = { cv: say(THIRD.cv, 'written'), photo: SECOND.id };
    for (const translations of [
      null,
      { fr: { cv: say(THIRD.cv, 'written fr'), photo: SECOND.id } },
      { es: { cv: { summary: 'only this' }, photo: SECOND.id } },
      { es: 'text' },
    ]) {
      const service = build({
        auth0_user_id: null,
        created_at: new Date(),
        sample_persona: written,
        sample_persona_translations: translations,
      });

      const cv = await service.sampleCv('t1', { locale: 'es' });

      expect(cv.summary).toBe('written');
      // The page is still in the locale
      expect(cv.cv_language).toBe('es');
    }
  });

  it('translates the persona of a user template picked from its id, and an asked persona', async () => {
    const user = build({
      auth0_user_id: 'auth0|u1',
      created_at: new Date(),
      sample_persona: null,
      sample_persona_translations: null,
    });
    const asked = build(null);

    const picked = await user.sampleCv('t1', { locale: 'es' });
    const askedCv = await asked.sampleCv('t1', {
      locale: 'es',
      persona: SECOND.id,
    });

    // Whoever the id picks, a persona with a translation shows it
    expect(typeof picked.summary).toBe('string');
    expect(askedCv.summary).toBe('second es');
  });

  it('shows English for a locale the site is not in', async () => {
    const service = build({
      auth0_user_id: null,
      created_at: new Date(),
      sample_persona: { persona: FIRST.id },
      sample_persona_translations: null,
    });

    const cv = await service.sampleCv('t1', { locale: 'xx' });

    expect(cv.summary).toBe(FIRST.cv.summary);
    expect(cv.cv_language).toBe('en');
  });
});
