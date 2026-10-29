import { SectionType } from '@prisma/client';
import {
  aboutMeMetadataSchema,
  itemMetadataSchema,
  METADATA_LIMITS,
  normalizeItemMetadata,
  parseItemDataMetadata,
} from './item-metadata.schema';

describe('item metadata schemas', () => {
  describe('itemMetadataSchema', () => {
    it('accepts the legacy canonical shape', () => {
      const legacy = {
        technologies: ['Python', 'Rust', 'Node.js'],
        skills: ['Backend', 'DevOps'],
        languages: [{ English: 'C2' }, { Spanish: 'Native' }],
      };

      const result = itemMetadataSchema.safeParse(legacy);

      expect(result.success).toBe(true);
      expect(result.success && result.data).toEqual(legacy);
    });

    it('keeps unknown keys and free-form languages', () => {
      const legacy = {
        team_size: '5',
        uptime: { value: '99.9%' },
        experience_level: ['Senior'],
        languages: 'English, Spanish',
      };

      const result = itemMetadataSchema.safeParse(legacy);

      expect(result.success && result.data).toEqual(legacy);
    });

    it('accepts evidence with and without a metric', () => {
      const result = itemMetadataSchema.safeParse({
        evidence: [
          { highlight: 0, skills: ['Kubernetes'], metric: '60% faster' },
          { highlight: 1, skills: [] },
        ],
      });

      expect(result.success).toBe(true);
    });

    it.each([
      ['skills as a string', { skills: 'Python' }],
      ['technologies with a number', { technologies: ['Python', 3] }],
      ['evidence that is not an array', { evidence: { highlight: 0 } }],
      [
        'a string highlight index',
        { evidence: [{ highlight: '0', skills: [] }] },
      ],
      [
        'a negative highlight index',
        { evidence: [{ highlight: -1, skills: [] }] },
      ],
      [
        'a fractional highlight index',
        { evidence: [{ highlight: 1.5, skills: [] }] },
      ],
      ['evidence without skills', { evidence: [{ highlight: 0 }] }],
      [
        'a numeric metric',
        { evidence: [{ highlight: 0, skills: [], metric: 40 }] },
      ],
      [
        'a metric over the cap',
        {
          evidence: [
            {
              highlight: 0,
              skills: [],
              metric: 'x'.repeat(METADATA_LIMITS.metricLength + 1),
            },
          ],
        },
      ],
    ])('rejects %s', (_label, metadata) => {
      expect(itemMetadataSchema.safeParse(metadata).success).toBe(false);
    });

    it('does not type details outside About Me', () => {
      const result = itemMetadataSchema.safeParse({ details: 'anything' });

      expect(result.success).toBe(true);
    });
  });

  describe('aboutMeMetadataSchema', () => {
    it('accepts a details list and trims it', () => {
      const result = aboutMeMetadataSchema.safeParse({
        languages: [{ English: 'Native' }],
        details: [
          { key: ' Work authorization ', value: 'EU citizen ' },
          { key: 'Notice period', value: '30 days' },
        ],
      });

      expect(result.success && result.data.details).toEqual([
        { key: 'Work authorization', value: 'EU citizen' },
        { key: 'Notice period', value: '30 days' },
      ]);
    });

    it.each([
      [
        'a key over the cap',
        [{ key: 'k'.repeat(METADATA_LIMITS.detailKeyLength + 1), value: 'v' }],
      ],
      [
        'a value over the cap',
        [
          {
            key: 'Notice period',
            value: 'v'.repeat(METADATA_LIMITS.detailValueLength + 1),
          },
        ],
      ],
      ['an empty key', [{ key: '  ', value: '30 days' }]],
      ['a missing value', [{ key: 'Notice period' }]],
      ['a numeric value', [{ key: 'Notice period', value: 30 }]],
      [
        'too many rows',
        Array.from({ length: METADATA_LIMITS.details + 1 }, (_, i) => ({
          key: `Key ${i}`,
          value: 'v',
        })),
      ],
    ])('rejects details with %s', (_label, details) => {
      expect(aboutMeMetadataSchema.safeParse({ details }).success).toBe(false);
    });

    it('still types the item keys', () => {
      expect(
        aboutMeMetadataSchema.safeParse({ skills: 'Python' }).success,
      ).toBe(false);
    });
  });

  describe('normalizeItemMetadata', () => {
    it('flattens legacy numeric-key entries', () => {
      expect(
        normalizeItemMetadata({
          '0': { key: 'technologies', value: ['Python'] },
          skills: ['Backend'],
        }),
      ).toEqual({ technologies: ['Python'], skills: ['Backend'] });
    });

    it('dedupes skills and technologies case-insensitively, keeping the first spelling', () => {
      expect(
        normalizeItemMetadata({
          skills: ['React', 'react', ' REACT ', 'Node.js'],
          technologies: ['AWS', 'aws'],
        }),
      ).toEqual({ skills: ['React', 'Node.js'], technologies: ['AWS'] });
    });

    it('drops evidence outside the highlights and dedupes its skills', () => {
      const result = normalizeItemMetadata(
        {
          evidence: [
            { highlight: 0, skills: ['Go', 'go'], metric: '2x' },
            { highlight: 2, skills: ['Rust'] },
            { highlight: -1, skills: ['C'] },
            { highlight: 1, skills: ['SQL'], metric: null },
          ],
        },
        2,
      );

      expect(result.evidence).toEqual([
        { highlight: 0, skills: ['Go'], metric: '2x' },
        { highlight: 1, skills: ['SQL'] },
      ]);
    });

    it('keeps every evidence entry when the highlight count is unknown', () => {
      const evidence = [{ highlight: 5, skills: ['Go'] }];

      expect(normalizeItemMetadata({ evidence }).evidence).toEqual(evidence);
    });

    it.each([
      ['a string', 'Python', ['Python']],
      [
        'a comma-separated string',
        'Python, Go ,, SQL',
        ['Python', 'Go', 'SQL'],
      ],
      ['a blank string', '   ', []],
      ['a number', 3, ['3']],
      [
        'a mixed array',
        [' React ', '', 5, null, { name: 'Vue' }, ['Go'], true],
        ['React', '5'],
      ],
    ])(
      'coerces legacy skills and technologies given as %s',
      (_label, value, expected) => {
        expect(
          normalizeItemMetadata({ skills: value, technologies: value }),
        ).toEqual({ skills: expected, technologies: expected });
      },
    );

    it.each([
      ['an object', { primary: 'Python' }],
      ['null', null],
      ['a boolean', true],
    ])('drops legacy skills and technologies given as %s', (_label, value) => {
      expect(
        normalizeItemMetadata({
          skills: value,
          technologies: value,
          team_size: '5',
        }),
      ).toEqual({ team_size: '5' });
    });

    it('dedupes coerced skills case-insensitively', () => {
      expect(normalizeItemMetadata({ skills: 'Go, go, GO, Rust' })).toEqual({
        skills: ['Go', 'Rust'],
      });
    });

    it('leaves wrong evidence types for the schema to report', () => {
      const metadata = {
        evidence: [{ highlight: '0', skills: 'Go' }],
      };

      expect(normalizeItemMetadata(metadata, 1)).toEqual(metadata);
    });
  });

  describe('parseItemDataMetadata', () => {
    it('returns data without metadata unchanged', () => {
      const data = { job_title: 'Developer' };

      expect(parseItemDataMetadata(SectionType.EXPERIENCE, data)).toEqual({
        success: true,
        data,
      });
      expect(
        parseItemDataMetadata(SectionType.EXPERIENCE, {
          ...data,
          metadata: null,
        }).success,
      ).toBe(true);
    });

    it('converts the legacy [{ key, value }] list to an object', () => {
      const result = parseItemDataMetadata(SectionType.EXPERIENCE, {
        metadata: [
          { key: 'skills', value: ['Backend'] },
          { key: 'team_size', value: '5' },
        ],
      });

      expect(result).toEqual({
        success: true,
        data: { metadata: { skills: ['Backend'], team_size: '5' } },
      });
    });

    it("drops evidence past the item's highlights", () => {
      const result = parseItemDataMetadata(SectionType.PROJECTS, {
        highlights: ['Cut costs by 30%'],
        metadata: {
          evidence: [
            { highlight: 0, skills: ['FinOps'], metric: '30%' },
            { highlight: 1, skills: ['AWS'] },
          ],
        },
      });

      expect(result.success && result.data).toEqual({
        highlights: ['Cut costs by 30%'],
        metadata: {
          evidence: [{ highlight: 0, skills: ['FinOps'], metric: '30%' }],
        },
      });
    });

    it('names each bad field in the error', () => {
      const result = parseItemDataMetadata(SectionType.EXPERIENCE, {
        highlights: ['Led a team'],
        metadata: {
          skills: 'Leadership',
          evidence: [{ highlight: 'first', skills: 'Leadership' }],
        },
      });

      expect(result.success).toBe(false);
      expect(!result.success && result.error).toContain(
        'metadata.evidence.0.highlight',
      );
      expect(!result.success && result.error).toContain(
        'metadata.evidence.0.skills',
      );
      expect(!result.success && result.error).not.toContain('metadata.skills');
    });

    it('saves legacy string skills as a list instead of rejecting them', () => {
      const result = parseItemDataMetadata(SectionType.EXPERIENCE, {
        metadata: { skills: 'Leadership, Mentoring', technologies: 7 },
      });

      expect(result).toEqual({
        success: true,
        data: {
          metadata: {
            skills: ['Leadership', 'Mentoring'],
            technologies: ['7'],
          },
        },
      });
    });

    it('rejects metadata that is not an object', () => {
      const result = parseItemDataMetadata(SectionType.EXPERIENCE, {
        metadata: 'Python',
      });

      expect(result.success).toBe(false);
    });

    it('types details only for About Me', () => {
      const data = { metadata: { details: [{ key: 'Notice period' }] } };

      expect(parseItemDataMetadata(SectionType.ABOUT_ME, data).success).toBe(
        false,
      );
      expect(parseItemDataMetadata(SectionType.EXPERIENCE, data).success).toBe(
        true,
      );
    });
  });
});
