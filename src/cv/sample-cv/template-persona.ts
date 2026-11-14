import sharp from 'sharp';
import { z } from 'zod';
import {
  AboutMeSchema,
  AwardItemSchema,
  CertificationItemSchema,
  EducationItemSchema,
  ExperienceItemSchema,
  LanguageItemSchema,
  ProjectItemSchema,
  PublicationItemSchema,
  SkillCategorySchema,
  VolunteerExperienceItemSchema,
} from '../../agent/schemas/cv-preview-content.schema';
import type { SamplePersonaCv } from './sample-persona';
import {
  SAMPLE_PERSONAS,
  findPersona,
  portraitOf,
  type SamplePerson,
} from './sample-cv';

/** The id the editor's picker gives a template's own persona. */
export const OWN_PERSONA_ID = 'own';

/** The persona JSON (without the photo) may be this big. */
export const MAX_PERSONA_BYTES = 40 * 1024;
/** A persona's own photo: a WebP of exactly this size, at most this big. */
export const MAX_PERSONA_PHOTO_BYTES = 150 * 1024;
export const PERSONA_PHOTO_WIDTH = 480;
export const PERSONA_PHOTO_HEIGHT = 600;

/** Where the ids of the built-in personas are listed, for the author. */
const PERSONA_LIST = '/skills/template/references/personas.md';

/** Where a persona's own photo comes from (an Unsplash photo). */
export interface PhotoSource {
  page: string;
  image: string;
  photographer: string;
}

/** The stored value of `templates.sample_persona`. */
export type TemplatePersona =
  | { persona: string }
  | { cv: SamplePersonaCv; photo: string }
  | { cv: SamplePersonaCv; photo_data: string; photo_source: PhotoSource };

/** What agents read and write as `persona.json`; the photo of a form 3 is the file `persona.webp`. */
export type PersonaFileValue =
  | { persona: string }
  | { cv: SamplePersonaCv; photo: string }
  | { cv: SamplePersonaCv; photo_source: PhotoSource };

const PHOTO_DATA = /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/;

const PhotoSourceSchema = z.strictObject({
  page: z
    .string()
    .regex(
      /^https:\/\/unsplash\.com\/photos\/[A-Za-z0-9_-]+$/,
      'must look like https://unsplash.com/photos/<slug>',
    ),
  image: z
    .string()
    .regex(
      /^https:\/\/images\.unsplash\.com\/photo-[A-Za-z0-9_-]+/,
      'must be an https://images.unsplash.com/photo-... address',
    ),
  photographer: z.string().min(1).max(100),
});

const filled = <T extends z.ZodType>(item: T) => z.array(item).min(1);

/** A persona's CV: every section filled, and none of the app's own fields. */
const PersonaCvSchema = z.strictObject({
  about_me: AboutMeSchema.extend({
    full_name: z.string().min(1),
    target_job_title: z.string().min(1),
  }),
  summary: z.string().min(1),
  experience: filled(ExperienceItemSchema),
  education: filled(EducationItemSchema),
  projects: filled(ProjectItemSchema),
  skills: z.object({
    summary_text: z.string().optional().nullable(),
    categorized: filled(SkillCategorySchema),
  }),
  certifications: filled(CertificationItemSchema),
  awards: filled(AwardItemSchema),
  publications: filled(PublicationItemSchema),
  volunteer_experience: filled(VolunteerExperienceItemSchema),
  languages: filled(LanguageItemSchema),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pathOf(path: PropertyKey[], root: string): string {
  return path.reduce<string>(
    (text, part) =>
      typeof part === 'number' ? `${text}[${part}]` : `${text}.${String(part)}`,
    root,
  );
}

/** One line per zod issue, naming where it is. */
function issueLines(error: z.ZodError, root: string): string[] {
  return error.issues.map((issue) => {
    const where = pathOf(issue.path, root);
    if (issue.code === 'unrecognized_keys') {
      return `${where} has keys that are not part of a persona: ${issue.keys.join(', ')}.`;
    }
    if (
      issue.code === 'invalid_type' &&
      /received undefined/.test(issue.message)
    ) {
      return `${pathOf(issue.path, root)} is missing.`;
    }
    if (issue.code === 'too_small' && issue.origin === 'array') {
      return `${where} must have at least one item (every section of a persona is filled).`;
    }
    if (issue.code === 'too_small' && issue.origin === 'string') {
      return `${where} must not be empty.`;
    }
    return `${where}: ${issue.message}`;
  });
}

/** The CV without about_me.photo, which the app puts there from the portrait. */
function withoutPhoto(cv: unknown): unknown {
  if (!isRecord(cv) || !isRecord(cv.about_me)) return cv;
  const about = { ...cv.about_me };
  delete about.photo;
  return { ...cv, about_me: about };
}

/** A persona's CV checked as a persona's: the value, or the problems naming where. */
export function parseCv(
  cv: unknown,
): { value: SamplePersonaCv } | { problems: string[] } {
  if (!isRecord(cv)) return { problems: ['cv must be an object.'] };
  const parsed = PersonaCvSchema.safeParse(withoutPhoto(cv));
  return parsed.success
    ? { value: parsed.data }
    : { problems: issueLines(parsed.error, 'cv') };
}

function parsePhotoSource(
  source: unknown,
): { value: PhotoSource } | { problems: string[] } {
  if (!isRecord(source))
    return { problems: ['photo_source must be an object.'] };
  const parsed = PhotoSourceSchema.safeParse(source);
  return parsed.success
    ? { value: parsed.data }
    : { problems: issueLines(parsed.error, 'photo_source') };
}

const FILE_KEYS = ['persona', 'cv', 'photo', 'photo_source'];

function unknownId(id: string, key: string): string {
  return `${key} "${id}" is not a built-in persona. The ids are listed in ${PERSONA_LIST}.`;
}

/**
 * Checks the contents of a persona.json and names every problem at once.
 * Forms: `{persona}` (a built-in), `{cv, photo}` (written, borrowing the
 * portrait of a built-in) and `{cv, photo_source}` (written, with its own
 * photo in persona.webp).
 */
export function parsePersonaFile(
  raw: unknown,
): { value: PersonaFileValue } | { problems: string[] } {
  if (!isRecord(raw)) {
    return { problems: ['persona.json must be a JSON object.'] };
  }
  const problems: string[] = [];
  const unknown = Object.keys(raw).filter((key) => !FILE_KEYS.includes(key));
  if (unknown.length > 0) {
    problems.push(
      `persona.json has keys it does not use: ${unknown.join(', ')}. Its keys are persona, or cv with photo or photo_source.`,
    );
  }

  if ('persona' in raw) {
    const others = Object.keys(raw).filter((key) => key !== 'persona');
    if (others.some((key) => FILE_KEYS.includes(key))) {
      problems.push(
        'persona.json has persona (a built-in persona) together with cv, photo or photo_source. Use either {"persona": "<id>"} or {"cv": {...}, "photo": "<id>"}.',
      );
    }
    if (typeof raw.persona !== 'string' || !findPersona(raw.persona)) {
      problems.push(
        typeof raw.persona === 'string'
          ? unknownId(raw.persona, 'persona')
          : `persona must be a string, one of the ids listed in ${PERSONA_LIST}.`,
      );
    }
    return problems.length > 0
      ? { problems }
      : { value: { persona: raw.persona as string } };
  }

  if (!('cv' in raw)) {
    problems.push(
      `persona.json needs either {"persona": "<id>"} (ids in ${PERSONA_LIST}) or a written persona: {"cv": {...}, "photo": "<id>"} borrowing a built-in portrait, or {"cv": {...}, "photo_source": {...}} with its own photo.`,
    );
    return { problems };
  }

  const cv = parseCv(raw.cv);
  if ('problems' in cv) problems.push(...cv.problems);

  const hasPhoto = 'photo' in raw;
  const hasSource = 'photo_source' in raw;
  if (hasPhoto && hasSource) {
    problems.push(
      'persona.json has both photo and photo_source. Use photo (the id of a built-in persona whose portrait to borrow) or photo_source (for the photo in persona.webp), not both.',
    );
  } else if (!hasPhoto && !hasSource) {
    problems.push(
      `persona.json needs a photo: "photo": "<id>" borrows the portrait of a built-in persona (ids in ${PERSONA_LIST}), or "photo_source" describes the photo in persona.webp.`,
    );
  }

  let source: PhotoSource | undefined;
  if (hasPhoto && !hasSource) {
    if (typeof raw.photo !== 'string' || !findPersona(raw.photo)) {
      problems.push(
        typeof raw.photo === 'string'
          ? unknownId(raw.photo, 'photo')
          : `photo must be a string, one of the ids listed in ${PERSONA_LIST}.`,
      );
    }
  } else if (hasSource && !hasPhoto) {
    const parsed = parsePhotoSource(raw.photo_source);
    if ('problems' in parsed) problems.push(...parsed.problems);
    else source = parsed.value;
  }

  if (problems.length > 0 || !('value' in cv)) return { problems };

  const size = Buffer.byteLength(JSON.stringify(raw));
  if (size > MAX_PERSONA_BYTES) {
    return {
      problems: [
        `persona.json is ${Math.ceil(size / 1024)} KB, over the ${MAX_PERSONA_BYTES / 1024} KB limit. Shorten the CV text.`,
      ],
    };
  }
  return source
    ? { value: { cv: cv.value, photo_source: source } }
    : { value: { cv: cv.value, photo: raw.photo as string } };
}

/** The photo's problems: a WebP of exactly 480 by 600 within the size cap; none when it is fine. */
export async function checkPersonaPhoto(bytes: Buffer): Promise<string[]> {
  const problems: string[] = [];
  if (bytes.length > MAX_PERSONA_PHOTO_BYTES) {
    problems.push(
      `persona.webp is ${Math.ceil(bytes.length / 1024)} KB, over the ${MAX_PERSONA_PHOTO_BYTES / 1024} KB limit.`,
    );
  }
  try {
    const meta = await sharp(bytes).metadata();
    if (meta.format !== 'webp') {
      problems.push(
        `persona.webp must be a WebP image (it is ${meta.format ?? 'not an image'}).`,
      );
    } else if (
      meta.width !== PERSONA_PHOTO_WIDTH ||
      meta.height !== PERSONA_PHOTO_HEIGHT
    ) {
      problems.push(
        `persona.webp must be ${PERSONA_PHOTO_WIDTH} by ${PERSONA_PHOTO_HEIGHT} pixels (it is ${meta.width} by ${meta.height}).`,
      );
    }
  } catch {
    problems.push('persona.webp must be a WebP image (it could not be read).');
  }
  return problems;
}

/** The stored form of a checked file value; a form 3 needs the bytes of its photo. */
export function toStoredPersona(
  file: PersonaFileValue,
  photo?: Buffer,
): TemplatePersona {
  if (!('photo_source' in file)) return file;
  if (!photo) {
    throw new Error('A persona with a photo_source needs the photo bytes');
  }
  return {
    cv: file.cv,
    photo_data: `data:image/webp;base64,${photo.toString('base64')}`,
    photo_source: file.photo_source,
  };
}

/** The file view of a stored persona: never the photo data. */
export function toPersonaFile(stored: TemplatePersona): PersonaFileValue {
  if (!('photo_data' in stored)) return stored;
  return { cv: stored.cv, photo_source: stored.photo_source };
}

/**
 * The stored persona, or null for anything malformed (a bad column value
 * falls back to the default persona, it never breaks a render).
 */
export function parseStoredPersona(json: unknown): TemplatePersona | null {
  if (!isRecord(json)) return null;
  if ('persona' in json) {
    return typeof json.persona === 'string' && findPersona(json.persona)
      ? { persona: json.persona }
      : null;
  }
  const cv = parseCv(json.cv);
  if (!('value' in cv)) return null;
  if (typeof json.photo === 'string' && !('photo_data' in json)) {
    return findPersona(json.photo) ? { cv: cv.value, photo: json.photo } : null;
  }
  if (typeof json.photo_data === 'string' && PHOTO_DATA.test(json.photo_data)) {
    const source = parsePhotoSource(json.photo_source);
    return 'value' in source
      ? {
          cv: cv.value,
          photo_data: json.photo_data,
          photo_source: source.value,
        }
      : null;
  }
  return null;
}

/** The person a stored persona makes a sample CV of: a written one has the id `own`. */
export function personOfStored(stored: TemplatePersona): SamplePerson {
  if ('persona' in stored) {
    return findPersona(stored.persona) ?? SAMPLE_PERSONAS[0];
  }
  return {
    id: OWN_PERSONA_ID,
    cv: stored.cv,
    photo:
      'photo_data' in stored ? stored.photo_data : portraitOf(stored.photo),
  };
}
