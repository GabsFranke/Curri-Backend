import sharp from 'sharp';
import { SAMPLE_PERSONAS } from '../sample-cv/sample-cv';
import { checkPersonaPhoto } from '../sample-cv/template-persona';
import { toPortrait } from './fetch-persona-portraits';
import {
  formatPhotoResult,
  mergePersonaFile,
  parseArgs,
  sourceProblems,
} from './fetch-template-portrait';

const SOURCE = {
  page: 'https://unsplash.com/photos/a-woman-smiling-Ab12_x',
  image: 'https://images.unsplash.com/photo-1234-abcd?ixid=abc',
  photographer: 'Jane Doe',
};
const base = [
  '--page',
  SOURCE.page,
  '--image',
  SOURCE.image,
  '--photographer',
  SOURCE.photographer,
  '--out',
  'template',
];

describe('parseArgs', () => {
  it('reads the options', () => {
    expect(parseArgs(base)).toEqual({
      args: { source: SOURCE, out: 'template' },
    });
  });

  it('reads --crop as x,y,h', () => {
    expect(parseArgs([...base, '--crop', '0.5,0.3,0.55'])).toMatchObject({
      args: { crop: { x: 0.5, y: 0.3, h: 0.55 } },
    });
  });

  it.each([
    ['no --page', base.slice(2)],
    ['no --image', [...base.slice(0, 2), ...base.slice(4)]],
    ['no --photographer', [...base.slice(0, 4), ...base.slice(6)]],
    ['no --out', base.slice(0, 6)],
    ['an unknown option', [...base, '--force']],
    ['a stray argument', [...base, 'folder']],
    ['an option without a value', [...base, '--crop']],
    ['an option followed by an option', ['--page', '--image', 'x']],
    ['--out twice', [...base, '--out', 'again']],
    ['a --crop with two numbers', [...base, '--crop', '0.5,0.3']],
    ['a --crop with four numbers', [...base, '--crop', '0.5,0.3,0.5,0.1']],
    ['a --crop that is not numbers', [...base, '--crop', 'a,b,c']],
    ['a --crop with an empty part', [...base, '--crop', '0.5,,0.5']],
    ['a --crop over 1', [...base, '--crop', '0.5,1.2,0.5']],
    ['a --crop with a negative', [...base, '--crop', '-0.1,0.5,0.5']],
    ['a --crop with no height', [...base, '--crop', '0.5,0.5,0']],
  ])('refuses %s', (_label, argv) => {
    expect(parseArgs(argv)).toHaveProperty('error');
  });
});

describe('sourceProblems', () => {
  it('accepts an Unsplash page and a photo on the image CDN', () => {
    expect(sourceProblems(SOURCE)).toEqual([]);
  });

  it.each([
    [
      'a page that is not on unsplash.com/photos',
      { page: 'https://example.com/photos/x' },
    ],
    ['a page with a query', { page: 'https://unsplash.com/photos/x?utm=1' }],
    [
      'an unsplash.com page as the image',
      { image: 'https://unsplash.com/photos/x' },
    ],
    [
      'a paid Unsplash+ image',
      { image: 'https://plus.unsplash.com/premium_photo-1-x' },
    ],
    ['an image on another host', { image: 'https://example.com/photo-1-x' }],
    ['an http image', { image: 'http://images.unsplash.com/photo-1-x' }],
    ['no photographer', { photographer: '' }],
    ['a photographer over 100 characters', { photographer: 'x'.repeat(101) }],
  ])('names %s', (_label, over) => {
    expect(sourceProblems({ ...SOURCE, ...over }).length).toBeGreaterThan(0);
  });
});

describe('mergePersonaFile', () => {
  const cv = SAMPLE_PERSONAS[0].cv;
  const parse = (text: string) => JSON.parse(text) as Record<string, unknown>;

  it('makes the file when there is none', () => {
    const text = mergePersonaFile(undefined, SOURCE);
    expect(parse(text)).toEqual({ photo_source: SOURCE });
    expect(text).toBe(`${JSON.stringify({ photo_source: SOURCE }, null, 2)}\n`);
  });

  it('keeps the cv and removes persona and photo', () => {
    const text = mergePersonaFile(
      JSON.stringify({ cv, photo: 'maya-chen', persona: 'maya-chen' }),
      SOURCE,
    );
    expect(parse(text)).toEqual({ cv, photo_source: SOURCE });
    expect(text.startsWith('{\n  "cv": {')).toBe(true);
  });

  it('replaces an earlier photo_source', () => {
    const earlier = { ...SOURCE, photographer: 'Someone Else' };
    const text = mergePersonaFile(
      JSON.stringify({ cv, photo_source: earlier }),
      SOURCE,
    );
    expect(parse(text)).toEqual({ cv, photo_source: SOURCE });
  });

  it('refuses a file that is not a JSON object', () => {
    expect(() => mergePersonaFile('{nope', SOURCE)).toThrow('not valid JSON');
    expect(() => mergePersonaFile('[]', SOURCE)).toThrow('JSON object');
    expect(() => mergePersonaFile('"text"', SOURCE)).toThrow('JSON object');
  });
});

describe('formatPhotoResult', () => {
  it('prints one PHOTO_RESULT line in a fixed key order', () => {
    const line = formatPhotoResult({
      ok: true,
      file: 'template/persona.webp',
      photo_source: SOURCE,
      problems: [],
    });
    expect(line).toBe(
      `PHOTO_RESULT {"ok":true,"file":"template/persona.webp","photo_source":${JSON.stringify(SOURCE)},"problems":[]}`,
    );
    expect(line).not.toContain('\n');
  });

  it('prints a null file and the problems for a failure', () => {
    expect(
      formatPhotoResult({
        ok: false,
        file: null,
        photo_source: null,
        problems: ['Unsplash answered 404'],
      }),
    ).toBe(
      'PHOTO_RESULT {"ok":false,"file":null,"photo_source":null,"problems":["Unsplash answered 404"]}',
    );
  });
});

describe('the portrait the script writes', () => {
  it('is a 480 by 600 WebP that passes the persona photo check, cropped or not', async () => {
    const photo = await sharp({
      create: {
        width: 1600,
        height: 1067,
        channels: 3,
        background: { r: 120, g: 140, b: 160 },
      },
    })
      .jpeg()
      .toBuffer();
    for (const crop of [undefined, { x: 0.5, y: 0.4, h: 0.8 }]) {
      const portrait = await toPortrait(photo, crop);
      expect(await checkPersonaPhoto(portrait)).toEqual([]);
    }
  });
});
