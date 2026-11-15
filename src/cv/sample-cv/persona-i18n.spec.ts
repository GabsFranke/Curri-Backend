import * as path from 'path';
import { SITE_LANGUAGES } from '../../users/site-languages';
import { SAMPLE_PERSONAS } from './sample-cv';
import {
  PERSONA_I18N_DIR,
  builtInPersonaCv,
  localizedPerson,
} from './persona-i18n';
import { OWN_PERSONA_ID, parseCv } from './template-persona';

// Files of the i18n folder are read from this map; any other read is real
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

const persona = SAMPLE_PERSONAS[0];
const other = SAMPLE_PERSONAS[1];
const translated = (suffix: string) => ({
  ...persona.cv,
  summary: `${persona.cv.summary} ${suffix}`,
});

describe('built-in persona translations', () => {
  // Locales are read once, so each test uses its own
  it('reads the translated cv of a persona from <locale>.json', () => {
    files.set(
      'es.json',
      JSON.stringify({ [persona.id]: { cv: translated('es') } }),
    );

    expect(builtInPersonaCv(persona.id, 'es')?.summary).toBe(
      `${persona.cv.summary} es`,
    );
    // A persona the file does not have is not translated
    expect(builtInPersonaCv(other.id, 'es')).toBeUndefined();
  });

  it('is not translated for a locale without a file, for English and for a name that is no site language', () => {
    expect(builtInPersonaCv(persona.id, 'pt')).toBeUndefined();
    expect(builtInPersonaCv(persona.id, 'en')).toBeUndefined();
    files.set('xx.json', JSON.stringify({ [persona.id]: { cv: persona.cv } }));
    expect(builtInPersonaCv(persona.id, 'xx')).toBeUndefined();
    expect(builtInPersonaCv(persona.id, '../es')).toBeUndefined();
  });

  it('leaves out a persona whose cv is not a full persona cv, and keeps the rest', () => {
    const { skills: _skills, ...incomplete } = translated('fr');
    files.set(
      'fr.json',
      JSON.stringify({
        [persona.id]: { cv: incomplete },
        [other.id]: { cv: other.cv },
        nonsense: 'text',
      }),
    );

    expect(builtInPersonaCv(persona.id, 'fr')).toBeUndefined();
    expect(builtInPersonaCv(other.id, 'fr')).toBeDefined();
  });

  it('shows English for a file that is not JSON or not an object', () => {
    files.set('de.json', '{ not json');
    files.set('it.json', '[1, 2]');

    expect(builtInPersonaCv(persona.id, 'de')).toBeUndefined();
    expect(builtInPersonaCv(persona.id, 'it')).toBeUndefined();
  });

  describe('localizedPerson', () => {
    it('puts the translated cv on a built-in person and keeps the rest of them', () => {
      // es.json was set by the first test
      const person = localizedPerson(persona, 'es');

      expect(person.id).toBe(persona.id);
      expect(person.cv.summary).toBe(`${persona.cv.summary} es`);
      // The built-in persona itself is not changed
      expect(persona.cv.summary).not.toContain(' es');
    });

    it('returns the person as it is without a translation, in English, and for a written persona', () => {
      expect(localizedPerson(other, 'es')).toBe(other);
      expect(localizedPerson(persona, 'en')).toBe(persona);
      const own = { id: OWN_PERSONA_ID, cv: persona.cv };
      expect(localizedPerson(own, 'es')).toBe(own);
    });
  });
});

// Whatever translators have written so far must be usable
describe('the persona i18n files in the repository', () => {
  const real = jest.requireActual<typeof import('fs')>('fs');
  const locales = SITE_LANGUAGES.filter((language) => language !== 'en');
  const present = locales.filter((locale) =>
    real.existsSync(path.join(PERSONA_I18N_DIR, `${locale}.json`)),
  );

  it('are named after site languages and hold known personas with full cvs', () => {
    const extra = real.existsSync(PERSONA_I18N_DIR)
      ? real
          .readdirSync(PERSONA_I18N_DIR)
          .filter((file) => !locales.some((l) => file === `${l}.json`))
      : [];
    expect(extra).toEqual([]);

    const ids = new Set(SAMPLE_PERSONAS.map((p) => p.id));
    const problems: string[] = [];
    for (const locale of present) {
      const raw = JSON.parse(
        real.readFileSync(
          path.join(PERSONA_I18N_DIR, `${locale}.json`),
          'utf-8',
        ),
      ) as Record<string, { cv?: unknown }>;
      for (const [id, entry] of Object.entries(raw)) {
        if (!ids.has(id)) problems.push(`${locale}: unknown persona ${id}`);
        const parsed = parseCv(entry.cv);
        if ('problems' in parsed) {
          problems.push(`${locale}/${id}: ${parsed.problems.join(' ')}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
