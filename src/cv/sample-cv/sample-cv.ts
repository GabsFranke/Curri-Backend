import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import { DEFAULT_PLACEHOLDER_DATA } from '../constants/placeholder-data';
import { PLACEHOLDER_PHOTO } from '../constants/placeholder-photo';
import { CV_SECTION_KEYS } from '../cv-fields';
import { defaultSectionTitles } from '../cv-language';
import type { SamplePersona } from './sample-persona';
import { PERSONAS_A } from './personas/batch-a';
import { PERSONAS_B } from './personas/batch-b';
import { PERSONAS_C } from './personas/batch-c';

export type { SamplePersona } from './sample-persona';

/** One of each batch in turn, so neighbours in a gallery differ in field as well as face. */
function interleave<T>(...lists: T[][]): T[] {
  const longest = Math.max(...lists.map((list) => list.length));
  return Array.from({ length: longest }, (_, i) =>
    lists.flatMap((list) => (i < list.length ? [list[i]] : [])),
  ).flat();
}

/** The people whose CVs fill template previews, in the order templates take them. */
export const SAMPLE_PERSONAS: readonly SamplePersona[] = interleave(
  PERSONAS_A,
  PERSONAS_B,
  PERSONAS_C,
);

/**
 * The sections a sample shows unless asked otherwise: those a new CV starts
 * with, without Projects. Every persona fills exactly two pages of every seed
 * template with these (with Projects, some templates run to three), and the
 * gallery's large preview shows two pages.
 */
export const SAMPLE_SECTION_VISIBILITY: Readonly<Record<string, boolean>> = {
  about_me: true,
  summary: true,
  experience: true,
  education: true,
  projects: false,
  skills: true,
  certifications: false,
  awards: false,
  publications: false,
  volunteer_experience: false,
  languages: false,
};

/** What a sample render may ask for; anything left out takes the default. */
export interface SampleOptions {
  /** A persona id; an unknown one is ignored. */
  persona?: string;
  /** Sections to show or hide, over SAMPLE_SECTION_VISIBILITY. */
  section_visibility?: Record<string, boolean>;
  /** The CV's section order, as ordered_sections reads it. */
  section_order?: string[];
  /** A site language: the sample is in it (its section titles, dates and words, and the persona's translated cv). English by default. */
  locale?: string;
}

/** Where the portraits are: copied next to the build like the fonts (nest-cli.json assets). */
export const PORTRAIT_DIR = path.join(__dirname, '..', 'assets', 'personas');

export function portraitFile(personaId: string): string {
  return path.join(PORTRAIT_DIR, `${personaId}.webp`);
}

/**
 * The persona of a template from its id alone: the same each time, so a
 * user's template keeps its face whatever else they create or delete
 * (FNV-1a over the id).
 */
export function personaForId(templateId: string): SamplePersona {
  let hash = 0x811c9dc5;
  for (let i = 0; i < templateId.length; i++) {
    hash ^= templateId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return SAMPLE_PERSONAS[hash % SAMPLE_PERSONAS.length];
}

export function findPersona(id: string | undefined): SamplePersona | undefined {
  return id ? SAMPLE_PERSONAS.find((persona) => persona.id === id) : undefined;
}

const portraits = new Map<string, string>();

/**
 * The persona's portrait as a data URI, or the silhouette while it has none.
 * Read once; a missing file is looked for again next time, so portraits made
 * while the server runs show up without a restart.
 */
export function portraitOf(personaId: string): string {
  const cached = portraits.get(personaId);
  if (cached) return cached;
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(portraitFile(personaId));
  } catch {
    return PLACEHOLDER_PHOTO;
  }
  const uri = `data:image/webp;base64,${bytes.toString('base64')}`;
  portraits.set(personaId, uri);
  return uri;
}

const SECTION_KEYS = new Set(CV_SECTION_KEYS);

/**
 * Whose CV a sample shows: a built-in persona (the portrait is read from its
 * file) or a resolved one with its photo as a data URI.
 */
export type SamplePerson = Pick<SamplePersona, 'id' | 'cv'> & {
  photo?: string;
};

/**
 * The render data of a person's CV: their portrait in the photo spot, the
 * default titles (in the locale's language; English keeps the preview
 * titles), the asked sections in the asked order. The person's cv is already
 * in the locale: see localizedPerson.
 */
export function buildSampleCv(
  persona: SamplePerson,
  options: Omit<SampleOptions, 'persona'> = {},
): Record<string, unknown> {
  const asked = Object.entries(options.section_visibility ?? {}).filter(
    ([key, shown]) => SECTION_KEYS.has(key) && typeof shown === 'boolean',
  );
  const order = (options.section_order ?? []).filter(
    (key, index, all) => SECTION_KEYS.has(key) && all.indexOf(key) === index,
  );
  return {
    ...persona.cv,
    about_me: {
      ...persona.cv.about_me,
      photo: persona.photo ?? portraitOf(persona.id),
    },
    section_metadata:
      options.locale && options.locale !== 'en'
        ? defaultSectionTitles(options.locale)
        : DEFAULT_PLACEHOLDER_DATA.section_metadata,
    cv_language: options.locale ?? 'en',
    section_visibility: {
      ...SAMPLE_SECTION_VISIBILITY,
      ...Object.fromEntries(asked),
    },
    section_order: order,
  };
}

/** A persona as the template editor's picker lists it. */
export interface SamplePersonaSummary {
  id: string;
  full_name: string;
  target_job_title: string;
  /** A small WebP of the portrait as a data URI, or null while there is none. */
  avatar: string | null;
}

/** The avatar's size: twice the 40 by 50 the picker shows. */
const AVATAR_WIDTH = 80;
const AVATAR_HEIGHT = 100;

const avatars = new Map<string, string>();

/** The avatar of a portrait's bytes, made once for each (cached by their hash); null when they are no image. */
async function avatarFromBytes(
  source: Buffer | string,
  key: string,
): Promise<string | null> {
  const cached = avatars.get(key);
  if (cached) return cached;
  let bytes: Buffer;
  try {
    bytes = await sharp(source)
      .resize(AVATAR_WIDTH, AVATAR_HEIGHT, { fit: 'cover', position: 'top' })
      .webp({ quality: 70 })
      .toBuffer();
  } catch {
    return null;
  }
  const uri = `data:image/webp;base64,${bytes.toString('base64')}`;
  avatars.set(key, uri);
  return uri;
}

/** The persona's avatar, made once; null while it has no portrait (looked for again next time). */
function avatarOf(personaId: string): Promise<string | null> {
  return avatarFromBytes(portraitFile(personaId), `persona:${personaId}`);
}

/** The avatar of a photo given as a data URI (a template's own persona). */
export function avatarOfDataUri(photo: string): Promise<string | null> {
  const bytes = Buffer.from(photo.slice(photo.indexOf(',') + 1), 'base64');
  return avatarFromBytes(
    bytes,
    `bytes:${createHash('sha1').update(bytes).digest('hex')}`,
  );
}

/** The avatars being made, so concurrent requests share one pass. */
let summaries: Promise<SamplePersonaSummary[]> | null = null;

/**
 * Every persona with a small avatar, in SAMPLE_PERSONAS order. The avatars
 * are made one at a time, so the first request does not fill sharp's
 * thread pool; later ones read them from memory.
 */
export function samplePersonaSummaries(): Promise<SamplePersonaSummary[]> {
  summaries ??= (async () => {
    const list: SamplePersonaSummary[] = [];
    for (const persona of SAMPLE_PERSONAS) {
      list.push({
        id: persona.id,
        full_name: persona.cv.about_me.full_name,
        target_job_title: persona.cv.about_me.target_job_title ?? '',
        avatar: await avatarOf(persona.id),
      });
    }
    return list;
  })().finally(() => {
    summaries = null;
  });
  return summaries;
}
