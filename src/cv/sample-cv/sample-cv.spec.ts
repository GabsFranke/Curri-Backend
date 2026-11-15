import * as fs from 'fs';
import sharp from 'sharp';
import { CvPreviewContentSchema } from '../../agent/schemas/cv-preview-content.schema';
import { PLACEHOLDER_PHOTO } from '../constants/placeholder-photo';
import { CV_SECTION_KEYS } from '../cv-fields';
import { defaultSectionTitles } from '../cv-language';
import {
  SAMPLE_PERSONAS,
  SAMPLE_SECTION_VISIBILITY,
  avatarOfDataUri,
  buildSampleCv,
  findPersona,
  portraitFile,
  portraitOf,
  samplePersonaSummaries,
} from './sample-cv';
import { PORTRAIT_SOURCES } from './portrait-sources';

describe('the sample personas', () => {
  it('are dozens, each with its own id', () => {
    expect(SAMPLE_PERSONAS.length).toBeGreaterThanOrEqual(24);
    const ids = SAMPLE_PERSONAS.map((persona) => persona.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(SAMPLE_PERSONAS.map((persona) => [persona.id, persona] as const))(
    '%s is a valid CV with every section filled',
    (id, persona) => {
      expect(id).toMatch(/^[a-z]+(-[a-z]+)+$/);
      expect(persona.portrait.length).toBeGreaterThan(20);
      expect(() => CvPreviewContentSchema.parse(persona.cv)).not.toThrow();
      expect(persona.cv.summary.length).toBeGreaterThan(0);
      expect(persona.cv.skills.categorized?.length).toBeGreaterThan(0);
      for (const key of [
        'experience',
        'education',
        'projects',
        'certifications',
        'awards',
        'publications',
        'volunteer_experience',
        'languages',
      ] as const) {
        expect(persona.cv[key].length).toBeGreaterThan(0);
      }
      // The app adds the photo
      expect(persona.cv.about_me).not.toHaveProperty('photo');
    },
  );

  it('alternate between the three batches, so neighbours differ in field', () => {
    const fields = SAMPLE_PERSONAS.slice(0, 3).map(
      (persona) => persona.cv.about_me.target_job_title,
    );
    expect(new Set(fields).size).toBe(3);
  });
});

describe('the photo sources', () => {
  it('name each persona once and each Unsplash photo once, with its page and CDN address', () => {
    const personas = PORTRAIT_SOURCES.map((source) => source.persona);
    const pages = PORTRAIT_SOURCES.map((source) => source.page);
    expect(new Set(personas).size).toBe(personas.length);
    expect(new Set(pages).size).toBe(pages.length);
    for (const source of PORTRAIT_SOURCES) {
      expect(findPersona(source.persona)).toBeDefined();
      expect(source.page).toMatch(/^https:\/\/unsplash\.com\/photos\/[\w-]+$/);
      expect(source.image).toMatch(/^https:\/\/images\.unsplash\.com\//);
      expect(source.photographer.length).toBeGreaterThan(0);
      if (source.crop) {
        for (const value of [source.crop.x, source.crop.y]) {
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThanOrEqual(1);
        }
        expect(source.crop.h).toBeGreaterThan(0);
      }
    }
  });
});

describe('buildSampleCv', () => {
  const persona = SAMPLE_PERSONAS[0];

  it("is the persona's CV with their portrait, the default titles and the sections a new CV starts with", () => {
    const cv = buildSampleCv(persona);

    expect(cv.summary).toBe(persona.cv.summary);
    expect((cv.about_me as Record<string, unknown>).photo).toBe(
      portraitOf(persona.id),
    );
    expect(cv.section_visibility).toEqual(SAMPLE_SECTION_VISIBILITY);
    expect(cv.section_order).toEqual([]);
    expect(Object.keys(cv.section_metadata as object)).toEqual(
      expect.arrayContaining([...CV_SECTION_KEYS]),
    );
  });

  it('shows and hides the asked sections over the defaults, and ignores unknown keys and non-booleans', () => {
    const cv = buildSampleCv(persona, {
      section_visibility: {
        languages: true,
        projects: false,
        nonsense: true,
        awards: 'yes' as unknown as boolean,
      },
    });

    expect(cv.section_visibility).toEqual({
      ...SAMPLE_SECTION_VISIBILITY,
      languages: true,
      projects: false,
    });
  });

  it('keeps the asked order of known sections, once each', () => {
    const cv = buildSampleCv(persona, {
      section_order: ['skills', 'nonsense', 'experience', 'skills'],
    });

    expect(cv.section_order).toEqual(['skills', 'experience']);
  });

  it('is in English by default: the preview titles and cv_language en', () => {
    for (const cv of [
      buildSampleCv(persona),
      buildSampleCv(persona, { locale: 'en' }),
    ]) {
      expect(cv.cv_language).toBe('en');
      expect(
        (cv.section_metadata as Record<string, { title: string }>).summary
          .title,
      ).toBe('Professional Summary');
    }
  });

  it("prints the locale's default section titles and sets cv_language", () => {
    const cv = buildSampleCv(persona, { locale: 'es' });

    expect(cv.cv_language).toBe('es');
    expect(cv.section_metadata).toEqual(defaultSectionTitles('es'));
  });

  it("never changes the persona's own data", () => {
    const before = JSON.stringify(persona.cv);
    buildSampleCv(persona, { section_visibility: { languages: true } });
    expect(JSON.stringify(persona.cv)).toBe(before);
  });
});

describe('findPersona', () => {
  it('finds a persona by id, and nothing for an unknown or missing one', () => {
    expect(findPersona(SAMPLE_PERSONAS[2].id)).toBe(SAMPLE_PERSONAS[2]);
    expect(findPersona('nobody')).toBeUndefined();
    expect(findPersona(undefined)).toBeUndefined();
  });
});

describe('portraits', () => {
  it('is the silhouette while a persona has no portrait file', () => {
    const missing = SAMPLE_PERSONAS.find(
      (persona) => !fs.existsSync(portraitFile(persona.id)),
    );
    if (!missing) return; // every portrait is there
    expect(portraitOf(missing.id)).toBe(PLACEHOLDER_PHOTO);
  });

  it('is a WebP data URI once the file is there', () => {
    const present = SAMPLE_PERSONAS.find((persona) =>
      fs.existsSync(portraitFile(persona.id)),
    );
    if (!present) return; // no portraits made yet
    expect(portraitOf(present.id)).toMatch(/^data:image\/webp;base64,/);
  });

  it('lists every persona with its name, job title and an avatar or null', async () => {
    const summaries = await samplePersonaSummaries();

    expect(summaries.map((summary) => summary.id)).toEqual(
      SAMPLE_PERSONAS.map((persona) => persona.id),
    );
    for (const summary of summaries) {
      const persona = findPersona(summary.id)!;
      expect(summary.full_name).toBe(persona.cv.about_me.full_name);
      expect(summary.target_job_title).toBe(
        persona.cv.about_me.target_job_title,
      );
      expect(
        summary.avatar === null ||
          summary.avatar.startsWith('data:image/webp;base64,'),
      ).toBe(true);
    }
  });
});

describe('a resolved person', () => {
  const photo = 'data:image/webp;base64,AAAA';

  it('puts its own photo in the photo spot instead of a portrait file', () => {
    const persona = SAMPLE_PERSONAS[0];
    const cv = buildSampleCv({ id: 'own', cv: persona.cv, photo });

    expect((cv.about_me as { photo: string }).photo).toBe(photo);
    expect(cv.summary).toBe(persona.cv.summary);
  });

  it('makes an avatar from the bytes of a data URI, and null from bytes that are no image', async () => {
    const bytes = await sharp({
      create: { width: 480, height: 600, channels: 3, background: '#c86432' },
    })
      .webp()
      .toBuffer();

    const avatar = await avatarOfDataUri(
      `data:image/webp;base64,${bytes.toString('base64')}`,
    );

    expect(avatar).toMatch(/^data:image\/webp;base64,/);
    const meta = await sharp(
      Buffer.from(avatar!.slice(avatar!.indexOf(',') + 1), 'base64'),
    ).metadata();
    expect([meta.width, meta.height]).toEqual([80, 100]);
    expect(await avatarOfDataUri(photo)).toBeNull();
  });
});
