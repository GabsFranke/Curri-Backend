import * as fs from 'fs';
import * as path from 'path';
import { SITE_LANGUAGES } from '../../users/site-languages';
import type { SamplePersonaCv } from './sample-persona';
import type { SamplePerson } from './sample-cv';
import { OWN_PERSONA_ID, parseCv } from './template-persona';

/** Where the built-in personas' translations are: one `<locale>.json` per language, `{ <personaId>: { cv } }`. */
export const PERSONA_I18N_DIR = path.join(__dirname, 'personas', 'i18n');

const translations = new Map<string, Map<string, SamplePersonaCv>>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The translated CVs of one locale, by persona id. Read once; a missing or
 * unreadable file, and a persona whose cv is not a full persona CV, are
 * left out, so they show in English.
 */
function readLocale(locale: string): Map<string, SamplePersonaCv> {
  const cached = translations.get(locale);
  if (cached) return cached;
  const byId = new Map<string, SamplePersonaCv>();
  // Only a site language names a file, never request text
  if (
    locale !== 'en' &&
    (SITE_LANGUAGES as readonly string[]).includes(locale)
  ) {
    try {
      const raw: unknown = JSON.parse(
        fs.readFileSync(path.join(PERSONA_I18N_DIR, `${locale}.json`), 'utf-8'),
      );
      for (const [id, entry] of Object.entries(isRecord(raw) ? raw : {})) {
        const parsed = isRecord(entry) ? parseCv(entry.cv) : null;
        if (parsed && 'value' in parsed) byId.set(id, parsed.value);
      }
    } catch {
      // No file for this locale yet: English
    }
  }
  translations.set(locale, byId);
  return byId;
}

/** A built-in persona's cv in the locale; undefined when it has no translation. */
export function builtInPersonaCv(
  personaId: string,
  locale: string,
): SamplePersonaCv | undefined {
  return readLocale(locale).get(personaId);
}

/** The person with their cv in the locale when it has one (a built-in persona's translation); a written persona (`own`) is returned as it is. */
export function localizedPerson<T extends SamplePerson>(
  person: T,
  locale: string,
): T {
  if (person.id === OWN_PERSONA_ID) return person;
  const cv = builtInPersonaCv(person.id, locale);
  return cv ? { ...person, cv } : person;
}
