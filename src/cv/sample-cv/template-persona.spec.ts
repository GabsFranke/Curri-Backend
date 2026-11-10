import sharp from 'sharp';
import { SAMPLE_PERSONAS, portraitOf } from './sample-cv';
import {
  MAX_PERSONA_BYTES,
  MAX_PERSONA_PHOTO_BYTES,
  OWN_PERSONA_ID,
  checkPersonaPhoto,
  parsePersonaFile,
  parseStoredPersona,
  personOfStored,
  toPersonaFile,
  toStoredPersona,
  type PersonaFileValue,
} from './template-persona';

const [MAYA, SECOND] = SAMPLE_PERSONAS;
const CV = JSON.parse(JSON.stringify(MAYA.cv)) as Record<string, any>;
const SOURCE = {
  page: 'https://unsplash.com/photos/a-woman-smiling-Ab12_x',
  image: 'https://images.unsplash.com/photo-1234-abcd?w=600',
  photographer: 'Jane Doe',
};

/** A copy of the CV that the test may damage. */
const cv = () => JSON.parse(JSON.stringify(CV)) as Record<string, any>;

const problemsOf = (raw: unknown): string[] => {
  const result = parsePersonaFile(raw);
  if (!('problems' in result)) throw new Error('expected problems');
  return result.problems;
};

const valueOf = (raw: unknown): PersonaFileValue => {
  const result = parsePersonaFile(raw);
  if (!('value' in result)) throw new Error(result.problems.join('\n'));
  return result.value;
};

const photo = (width = 480, height = 600) =>
  sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 200, g: 100, b: 50 },
    },
  })
    .webp()
    .toBuffer();

describe('parsePersonaFile', () => {
  describe('form 1, a built-in persona', () => {
    it('accepts a known id', () => {
      expect(valueOf({ persona: MAYA.id })).toEqual({ persona: MAYA.id });
    });

    it('refuses an unknown id and says where the ids are listed', () => {
      expect(problemsOf({ persona: 'nobody-here' })).toEqual([
        expect.stringContaining('/skills/template/references/personas.md'),
      ]);
    });

    it('refuses an id that is not a string', () => {
      expect(problemsOf({ persona: 4 })[0]).toContain('must be a string');
    });

    it('refuses it together with a cv', () => {
      expect(
        problemsOf({ persona: MAYA.id, cv: cv(), photo: MAYA.id }),
      ).toEqual([expect.stringContaining('together with')]);
    });
  });

  describe('form 2, a written persona that borrows a portrait', () => {
    it('accepts a full CV and a known photo id', () => {
      const value = valueOf({ cv: cv(), photo: SECOND.id });

      expect(value).toEqual({ cv: MAYA.cv, photo: SECOND.id });
    });

    it('drops about_me.photo', () => {
      const withPhoto = cv();
      withPhoto.about_me.photo = 'data:image/png;base64,AAAA';

      const value = valueOf({ cv: withPhoto, photo: MAYA.id });

      expect('cv' in value && value.cv.about_me).not.toHaveProperty('photo');
    });

    it('refuses an unknown photo id', () => {
      expect(problemsOf({ cv: cv(), photo: 'nobody-here' })[0]).toContain(
        '/skills/template/references/personas.md',
      );
    });

    it('needs a photo or a photo_source', () => {
      expect(problemsOf({ cv: cv() })[0]).toContain('needs a photo');
    });

    it('refuses photo and photo_source together', () => {
      expect(
        problemsOf({ cv: cv(), photo: MAYA.id, photo_source: SOURCE })[0],
      ).toContain('both photo and photo_source');
    });
  });

  describe('form 3, a written persona with its own photo', () => {
    it('accepts a cv and a photo_source', () => {
      expect(valueOf({ cv: cv(), photo_source: SOURCE })).toEqual({
        cv: MAYA.cv,
        photo_source: SOURCE,
      });
    });

    it.each([
      [
        'a page that is not an Unsplash photo page',
        { page: 'https://example.com/x' },
      ],
      [
        'an image outside images.unsplash.com',
        { image: 'https://plus.unsplash.com/premium_photo-1' },
      ],
      ['an empty photographer', { photographer: '' }],
      ['a photographer over 100 characters', { photographer: 'x'.repeat(101) }],
    ])('refuses %s', (_name, change) => {
      const problems = problemsOf({
        cv: cv(),
        photo_source: { ...SOURCE, ...change },
      });

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('photo_source.');
    });

    it('refuses a photo_source with a key it does not use', () => {
      expect(
        problemsOf({ cv: cv(), photo_source: { ...SOURCE, license: 'x' } })[0],
      ).toContain('photo_source');
    });
  });

  describe('the file and its cv', () => {
    it.each([[null], [[]], ['text'], [4]])(
      'refuses %j as a whole file',
      (raw) => {
        expect(problemsOf(raw)).toEqual([
          'persona.json must be a JSON object.',
        ]);
      },
    );

    it('refuses a file with neither persona nor cv', () => {
      expect(problemsOf({ photo: MAYA.id })[0]).toContain(
        'needs either {"persona"',
      );
    });

    it('refuses keys it does not use', () => {
      expect(
        problemsOf({ persona: MAYA.id, name: 'x', extra: 1 })[0],
      ).toContain('name, extra');
    });

    it('names every problem at once', () => {
      const broken = cv();
      delete broken.summary;
      broken.experience = [];
      broken.education = [{ institution_name: 'A' }];
      broken.section_order = ['summary'];

      const problems = problemsOf({ cv: broken, photo: 'nobody-here' });

      expect(problems).toEqual(
        expect.arrayContaining([
          expect.stringContaining('cv.summary is missing'),
          expect.stringContaining('cv.experience must have at least one item'),
          expect.stringContaining('cv.education[0].degree_name is missing'),
          expect.stringContaining('section_order'),
          expect.stringContaining('/skills/template/references/personas.md'),
        ]),
      );
    });

    it.each([
      'summary',
      'experience',
      'education',
      'projects',
      'skills',
      'certifications',
      'awards',
      'publications',
      'volunteer_experience',
      'languages',
    ])('refuses a cv without %s', (section) => {
      const broken = cv();
      delete broken[section];

      expect(problemsOf({ cv: broken, photo: MAYA.id })[0]).toContain(
        `cv.${section}`,
      );
    });

    it.each([
      'projects',
      'certifications',
      'awards',
      'publications',
      'languages',
    ])('refuses an empty %s', (section) => {
      const broken = cv();
      broken[section] = [];

      expect(problemsOf({ cv: broken, photo: MAYA.id })[0]).toContain(
        `cv.${section} must have at least one item`,
      );
    });

    it('refuses empty skill categories and a missing job title', () => {
      const broken = cv();
      broken.skills.categorized = [];
      broken.about_me.target_job_title = '';

      expect(problemsOf({ cv: broken, photo: MAYA.id })).toEqual(
        expect.arrayContaining([
          expect.stringContaining('cv.skills.categorized must have at least'),
          expect.stringContaining(
            'cv.about_me.target_job_title must not be empty',
          ),
        ]),
      );
    });

    it.each(['section_metadata', 'section_visibility', 'section_order'])(
      'refuses %s in the cv',
      (key) => {
        const broken = { ...cv(), [key]: {} };

        expect(problemsOf({ cv: broken, photo: MAYA.id })[0]).toContain(key);
      },
    );

    it('refuses a cv over the size cap', () => {
      const big = cv();
      big.summary = 'x'.repeat(MAX_PERSONA_BYTES);

      expect(problemsOf({ cv: big, photo: MAYA.id })).toEqual([
        expect.stringContaining('over the 40 KB limit'),
      ]);
    });

    it('refuses a cv that is not an object', () => {
      expect(problemsOf({ cv: 'text', photo: MAYA.id })).toContain(
        'cv must be an object.',
      );
    });
  });
});

describe('checkPersonaPhoto', () => {
  it('passes a WebP of 480 by 600', async () => {
    await expect(checkPersonaPhoto(await photo())).resolves.toEqual([]);
  });

  it('refuses another size, naming it', async () => {
    const problems = await checkPersonaPhoto(await photo(480, 480));

    expect(problems).toEqual([expect.stringContaining('it is 480 by 480')]);
  });

  it('refuses another format', async () => {
    const png = await sharp({
      create: { width: 480, height: 600, channels: 3, background: '#fff' },
    })
      .png()
      .toBuffer();

    expect(await checkPersonaPhoto(png)).toEqual([
      expect.stringContaining('must be a WebP'),
    ]);
  });

  it('refuses bytes that are no image', async () => {
    expect(await checkPersonaPhoto(Buffer.from('not an image'))).toEqual([
      expect.stringContaining('could not be read'),
    ]);
  });

  it('refuses a photo over the size cap', async () => {
    const noise = await sharp(
      Buffer.from(
        Array.from({ length: 480 * 600 * 3 }, () =>
          Math.floor(Math.random() * 256),
        ),
      ),
      { raw: { width: 480, height: 600, channels: 3 } },
    )
      .webp({ lossless: true })
      .toBuffer();
    expect(noise.length).toBeGreaterThan(MAX_PERSONA_PHOTO_BYTES);

    expect(await checkPersonaPhoto(noise)).toEqual([
      expect.stringContaining('over the 150 KB limit'),
    ]);
  });
});

describe('the stored form and the file view', () => {
  it('keeps forms 1 and 2 as they are', () => {
    for (const file of [
      { persona: MAYA.id },
      { cv: MAYA.cv, photo: SECOND.id },
    ]) {
      const stored = toStoredPersona(file);

      expect(stored).toEqual(file);
      expect(toPersonaFile(stored)).toEqual(file);
    }
  });

  it('stores the photo of form 3 as a data URI and never shows it in the file view', async () => {
    const bytes = await photo();
    const file = { cv: MAYA.cv, photo_source: SOURCE };

    const stored = toStoredPersona(file, bytes);

    expect(stored).toEqual({
      cv: MAYA.cv,
      photo_data: `data:image/webp;base64,${bytes.toString('base64')}`,
      photo_source: SOURCE,
    });
    expect(toPersonaFile(stored)).toEqual(file);
    expect(JSON.stringify(toPersonaFile(stored))).not.toContain('photo_data');
  });

  it('needs the bytes for form 3', () => {
    expect(() =>
      toStoredPersona({ cv: MAYA.cv, photo_source: SOURCE }),
    ).toThrow('photo bytes');
  });

  it('round-trips a file through parse, store, parse stored and file view', async () => {
    const bytes = await photo();
    const raw = { cv: cv(), photo_source: SOURCE };

    const stored = toStoredPersona(valueOf(raw), bytes);
    const again = parseStoredPersona(JSON.parse(JSON.stringify(stored)));

    expect(again).toEqual(stored);
    expect(valueOf(toPersonaFile(again!))).toEqual(valueOf(raw));
  });
});

describe('parseStoredPersona', () => {
  const data = 'data:image/webp;base64,AAAA';

  it('reads the three stored forms', () => {
    expect(parseStoredPersona({ persona: MAYA.id })).toEqual({
      persona: MAYA.id,
    });
    expect(parseStoredPersona({ cv: cv(), photo: MAYA.id })).toEqual({
      cv: MAYA.cv,
      photo: MAYA.id,
    });
    expect(
      parseStoredPersona({ cv: cv(), photo_data: data, photo_source: SOURCE }),
    ).toEqual({ cv: MAYA.cv, photo_data: data, photo_source: SOURCE });
  });

  it.each([
    [null],
    [undefined],
    ['text'],
    [[]],
    [{}],
    [{ persona: 'removed-persona' }],
    [{ persona: 4 }],
    [{ cv: {}, photo: MAYA.id }],
    [{ cv: 'x', photo: MAYA.id }],
    [{ photo: MAYA.id }],
  ])('gives null for the malformed value %j', (json) => {
    expect(parseStoredPersona(json)).toBeNull();
  });

  it.each([
    ['an unknown borrowed portrait', { cv: CV, photo: 'removed-persona' }],
    ['no photo at all', { cv: CV }],
    [
      'photo_data that is not a WebP data URI',
      {
        cv: CV,
        photo_data: 'data:image/png;base64,AAAA',
        photo_source: SOURCE,
      },
    ],
    ['photo_data without its source', { cv: CV, photo_data: data }],
    [
      'photo_data with a bad source',
      { cv: CV, photo_data: data, photo_source: { page: 'x' } },
    ],
  ])('gives null for %s', (_name, json) => {
    expect(parseStoredPersona(json)).toBeNull();
  });
});

describe('personOfStored', () => {
  it('is the built-in persona itself for form 1', () => {
    expect(personOfStored({ persona: SECOND.id })).toBe(SECOND);
  });

  it('is `own` with the borrowed portrait for form 2', () => {
    expect(personOfStored({ cv: MAYA.cv, photo: SECOND.id })).toEqual({
      id: OWN_PERSONA_ID,
      cv: MAYA.cv,
      photo: portraitOf(SECOND.id),
    });
  });

  it('is `own` with its own photo for form 3', () => {
    const data = 'data:image/webp;base64,AAAA';

    expect(
      personOfStored({ cv: MAYA.cv, photo_data: data, photo_source: SOURCE }),
    ).toEqual({ id: OWN_PERSONA_ID, cv: MAYA.cv, photo: data });
  });
});
