import type { JobPosting } from '@prisma/client';
import type { JobListing } from '../../types/job.types';
import { matchWordSet } from '../providers/feed-search.util';
import { jobContentHash } from './content-hash.util';
import { POSTING_DESCRIPTION_MAX_CHARS } from './posting.constants';
import {
  listingToPostingData,
  postingKey,
  postingToListing,
} from './posting.mapper';

const SEEN_AT = new Date('2026-10-08T09:00:00.000Z');

function listing(overrides: Partial<JobListing> = {}): JobListing {
  return {
    id: 'fx-01',
    source: 'fixture',
    title: 'Senior React Engineer',
    company: 'Quillberry Health',
    description: 'Build accessible interfaces.',
    url: 'https://jobs.example.com/fx-01',
    location: 'Austin, TX',
    postedDate: new Date('2026-10-01T12:00:00.000Z'),
    ...overrides,
  };
}

/** What the database returns for stored posting data. */
function stored(data: ReturnType<typeof listingToPostingData>): JobPosting {
  return {
    id: 'posting-1',
    first_seen_at: SEEN_AT,
    created_at: SEEN_AT,
    updated_at: SEEN_AT,
    ...data!,
    // A column left out is stored as null.
    salary_min_usd: data!.salary_min_usd ?? null,
    salary_max_usd: data!.salary_max_usd ?? null,
  };
}

describe('posting.mapper', () => {
  describe('listingToPostingData', () => {
    it("keys a pasted posting's content hash by its external id too, as the requirement cache reads it from the stored listing", () => {
      const pasted = (id: string) =>
        listingToPostingData(listing({ id, source: 'manual' }), SEEN_AT)!;
      const found = (id: string) =>
        listingToPostingData(listing({ id }), SEEN_AT)!;

      expect(pasted('hash-of-user-a').content_hash).not.toBe(
        pasted('hash-of-user-b').content_hash,
      );
      expect(found('a').content_hash).toBe(found('b').content_hash);
      const kept = stored(pasted('hash-of-user-a'));
      expect(kept.content_hash).toBe(jobContentHash(postingToListing(kept)));
    });

    it('returns null without a source or an external id', () => {
      expect(listingToPostingData(listing({ id: '' }), SEEN_AT)).toBeNull();
      expect(
        listingToPostingData(listing({ source: ' ' }), SEEN_AT),
      ).toBeNull();
      expect(
        listingToPostingData(listing({ id: 42 as unknown as string }), SEEN_AT),
      ).toBeNull();
    });

    it('accepts an ISO string date from a JSON snapshot', () => {
      const data = listingToPostingData(
        listing({
          postedDate: '2026-09-30T00:00:00.000Z' as unknown as Date,
        }),
        SEEN_AT,
      );

      expect(data?.posted_at).toEqual(new Date('2026-09-30T00:00:00.000Z'));
    });

    it('infers is_remote from the location when the provider has no flag', () => {
      expect(
        listingToPostingData(listing({ location: 'Remote, EU' }), SEEN_AT)
          ?.is_remote,
      ).toBe(true);
      expect(
        listingToPostingData(
          listing({ location: 'Remote, EU', isRemote: false }),
          SEEN_AT,
        )?.is_remote,
      ).toBe(false);
    });

    it('converts the salaries to annual USD with the given converter', () => {
      const toUsd = (amount: number | null, currency: string | null) =>
        currency === 'ARS' && amount !== null ? amount / 1500 : null;

      const ars = listingToPostingData(
        listing({
          salaryMin: 24_000_000,
          salaryMax: 36_000_000,
          salaryCurrency: 'ARS',
        }),
        SEEN_AT,
        toUsd,
      );
      const unknown = listingToPostingData(
        listing({ salaryMin: 50_000, salaryCurrency: 'ZZZ' }),
        SEEN_AT,
        toUsd,
      );

      expect([ars?.salary_min_usd, ars?.salary_max_usd]).toEqual([
        16_000, 24_000,
      ]);
      // Not convertible: left out, so an update keeps the stored values.
      expect(unknown?.salary_min_usd).toBeUndefined();
      expect(unknown?.salary_max_usd).toBeNull();
      expect(
        listingToPostingData(
          listing({ salaryMin: 5, salaryCurrency: 'ARS' }),
          SEEN_AT,
        )?.salary_min_usd,
      ).toBeUndefined();
    });

    it('keeps the USD salaries on the domain listing of a stored posting', () => {
      const row = stored(
        listingToPostingData(
          listing({ salaryMin: 90_000, salaryCurrency: 'USD' }),
          SEEN_AT,
          (amount) => amount,
        ),
      );

      expect(postingToListing(row)).toMatchObject({
        salaryMin: 90_000,
        salaryMinUsd: 90_000,
      });
      expect(postingToListing(row).salaryMaxUsd).toBeUndefined();
    });

    describe('salary period and sanity', () => {
      const toUsd = (amount: number | null, currency: string | null) =>
        amount === null
          ? null
          : currency === 'USD'
            ? amount
            : currency === 'CAD'
              ? Math.round(amount * 0.72)
              : currency === 'PLN'
                ? Math.round(amount / 3.9117)
                : null;
      const map = (overrides: Partial<JobListing>) =>
        listingToPostingData(listing(overrides), SEEN_AT, toUsd);

      it('stores the posted period next to the annual amounts', () => {
        // Himalayas "PLN 120.00 - PLN 180.00 per hour".
        expect(
          map({
            salaryMin: 249_600,
            salaryMax: 374_400,
            salaryCurrency: 'PLN',
            salaryPeriod: 'hour',
          }),
        ).toMatchObject({
          salary_min: 249_600,
          salary_max: 374_400,
          salary_currency: 'PLN',
          salary_period: 'hour',
          salary_min_usd: 63_809,
          salary_max_usd: 95_713,
        });
        expect(map({ salaryMin: 90_000, salaryCurrency: 'USD' })).toMatchObject(
          { salary_period: null },
        );
        expect(map({})).toMatchObject({ salary_period: null });
      });

      it.each([
        [
          'an annual minimum of CAD 1,200 (USD 864)',
          { salaryMin: 1_200, salaryMax: 4_000, salaryCurrency: 'CAD' },
        ],
        [
          'USD 5,000,000 a year',
          { salaryMin: 90_000, salaryMax: 5_000_000, salaryCurrency: 'USD' },
        ],
        [
          'USD 999 a year',
          {
            salaryMin: 999,
            salaryCurrency: 'USD',
            salaryPeriod: 'year' as const,
          },
        ],
      ])('drops the whole salary of %s', (_label, overrides) => {
        expect(map(overrides)).toMatchObject({
          salary_min: null,
          salary_max: null,
          salary_currency: null,
          salary_period: null,
          salary_min_usd: null,
          salary_max_usd: null,
        });
      });

      it('keeps the bounds themselves and a salary it cannot convert', () => {
        expect(
          map({
            salaryMin: 1_000,
            salaryMax: 2_000_000,
            salaryCurrency: 'USD',
          }),
        ).toMatchObject({ salary_min: 1_000, salary_max: 2_000_000 });
        expect(
          map({ salaryMin: 100, salaryCurrency: 'ZZZ', salaryPeriod: 'month' }),
        ).toMatchObject({
          salary_min: 100,
          salary_currency: 'ZZZ',
          salary_period: 'month',
        });
      });

      it.each([
        ['0', 0],
        ['0.4 (rounds to 0)', 0.4],
        ['negative', -5_000],
      ])(
        'treats a %s bound as absent before the sanity check',
        (_label, bound) => {
          // "USD 0 - 120,000": the 0 means "not given", it must not drop 120,000.
          expect(
            map({
              salaryMin: bound,
              salaryMax: 120_000,
              salaryCurrency: 'USD',
            }),
          ).toMatchObject({
            salary_min: null,
            salary_max: 120_000,
            salary_currency: 'USD',
            salary_min_usd: null,
            salary_max_usd: 120_000,
          });
          expect(
            map({ salaryMin: 90_000, salaryMax: bound, salaryCurrency: 'USD' }),
          ).toMatchObject({
            salary_min: 90_000,
            salary_max: null,
            salary_min_usd: 90_000,
            salary_max_usd: null,
          });
        },
      );

      it('reads the stored period back onto the listing', () => {
        const row = stored(
          map({
            salaryMin: 36_000,
            salaryCurrency: 'USD',
            salaryPeriod: 'month',
          }),
        );

        expect(postingToListing(row).salaryPeriod).toBe('month');
        expect(
          postingToListing({ ...row, salary_period: 'fortnight' }).salaryPeriod,
        ).toBeUndefined();
      });
    });

    it('drops negative salaries', () => {
      expect(
        listingToPostingData(listing({ salaryMin: -10 }), SEEN_AT)?.salary_min,
      ).toBeNull();
    });

    it('classifies the seniority from the title', () => {
      expect(listingToPostingData(listing(), SEEN_AT)?.seniority).toBe(
        'senior',
      );
      expect(
        listingToPostingData(
          listing({ title: 'Internal Tools Engineer' }),
          SEEN_AT,
        )?.seniority,
      ).toBe('mid');
    });

    it('extracts the minimum years from the title and the stored description', () => {
      expect(
        listingToPostingData(listing(), SEEN_AT)?.min_years_experience,
      ).toBeNull();
      expect(
        listingToPostingData(
          listing({
            title: 'Backend Engineer (5+ years experience)',
            description: 'You bring 3-5 years of experience with Go.',
          }),
          SEEN_AT,
        )?.min_years_experience,
      ).toBe(3);
    });

    it('stores the search words of the title for every source', () => {
      for (const source of ['jsearch', 'careerjet', 'greenhouse', 'ashby']) {
        const title = 'Senior Front-End Developers (React)';

        const data = listingToPostingData(listing({ source, title }), SEEN_AT);

        expect(data?.search_words).toEqual([...matchWordSet(title)]);
      }
      expect(
        listingToPostingData(listing({ title: '' }), SEEN_AT)?.search_words,
      ).toEqual([]);
    });

    it('prefers a known provider seniority over the title classifier', () => {
      expect(
        listingToPostingData(listing({ seniority: 'entry' }), SEEN_AT)
          ?.seniority,
      ).toBe('entry');
      expect(
        listingToPostingData(listing({ seniority: 'guru' }), SEEN_AT)
          ?.seniority,
      ).toBe('senior');
    });

    it('stores the reach of a remote posting: valid codes once, finite offsets, its scope', () => {
      const data = listingToPostingData(
        listing({
          isRemote: true,
          country: 'US',
          locationRestrictions: ['AR', 'ar', 'ZZ', 'AR', 'BR'],
          timezoneRestrictions: [-3, Number.NaN, 5.5],
          remoteScope: 'restricted',
          expiresAt: new Date('2026-12-01T00:00:00.000Z'),
        }),
        SEEN_AT,
      );

      expect(data).toMatchObject({
        country: null,
        location_restrictions: ['AR', 'BR'],
        timezone_restrictions: [-3, 5.5],
        remote_scope: 'restricted',
        expires_at: new Date('2026-12-01T00:00:00.000Z'),
      });
    });

    it.each([
      [{ remoteScope: 'worldwide' as const }, 'worldwide'],
      [{}, 'unknown'],
      [{ remoteScope: 'restricted' as const }, 'unknown'],
      [
        {
          remoteScope: 'restricted' as const,
          locationRestrictions: ['Argentina'],
        },
        'unknown',
      ],
    ])('stores remote listing %p with scope %s', (overrides, scope) => {
      expect(
        listingToPostingData(listing({ isRemote: true, ...overrides }), SEEN_AT)
          ?.remote_scope,
      ).toBe(scope);
    });

    it('stores only the valid country of an on-site posting', () => {
      expect(
        listingToPostingData(
          listing({
            isRemote: false,
            country: 'DE',
            locationRestrictions: ['AR'],
            timezoneRestrictions: [1],
            remoteScope: 'worldwide',
          }),
          SEEN_AT,
        ),
      ).toMatchObject({
        country: 'DE',
        location_restrictions: [],
        timezone_restrictions: [],
        remote_scope: null,
      });
      expect(
        listingToPostingData(listing({ country: 'Germany' }), SEEN_AT)?.country,
      ).toBeNull();
    });

    it('prefers the provider years over the text, when a whole number in range', () => {
      const text = {
        description: 'You bring 3-5 years of experience with Go.',
      };

      expect(
        listingToPostingData(
          listing({ ...text, minYearsExperience: 0 }),
          SEEN_AT,
        )?.min_years_experience,
      ).toBe(0);
      expect(
        listingToPostingData(
          listing({ ...text, minYearsExperience: 5 }),
          SEEN_AT,
        )?.min_years_experience,
      ).toBe(5);
      for (const invalid of [2.5, -1, 31, Number.NaN]) {
        expect(
          listingToPostingData(
            listing({ ...text, minYearsExperience: invalid }),
            SEEN_AT,
          )?.min_years_experience,
        ).toBe(3);
      }
    });

    it('reads the years from the capped description only', () => {
      const description = `${'x'.repeat(12_000)} 2 years of experience`;

      expect(
        listingToPostingData(listing({ description }), SEEN_AT)
          ?.min_years_experience,
      ).toBeNull();
    });

    it('stores every text and list without a NUL or a lone surrogate', () => {
      // A NUL, which Postgres text cannot hold, and a lone high surrogate.
      const bad = 'a\u0000b\ud800c';
      const data = listingToPostingData(
        listing({
          id: 'fx-\u000001',
          title: `Senior ${bad} Engineer`,
          company: `Quillberry ${bad}`,
          description: `Build ${bad} interfaces.`,
          url: `https://jobs.example.com/fx-01?q=${bad}`,
          location: `Remote ${bad}`,
          isRemote: true,
          remoteScope: 'restricted',
          locationRestrictions: ['A\u0000R', '\udc00', 'B\ud800R', 'CL'],
          employmentType: `FULL${bad}`,
          salaryMin: 90_000,
          salaryCurrency: 'US\u0000D',
        }),
        SEEN_AT,
      )!;

      expect(data).toMatchObject({
        external_id: 'fx-01',
        title: 'Senior ab�c Engineer',
        company: 'Quillberry ab�c',
        description: 'Build ab�c interfaces.',
        url: 'https://jobs.example.com/fx-01?q=ab�c',
        location: 'Remote ab�c',
        location_restrictions: ['AR', 'CL'],
        employment_type: 'FULLab�c',
        salary_currency: 'USD',
      });
      const texts = Object.values(data).flatMap((value) =>
        typeof value === 'string'
          ? [value]
          : Array.isArray(value)
            ? value.filter((item) => typeof item === 'string')
            : [],
      );
      for (const text of texts) {
        expect(text).not.toContain('\u0000');
        expect(/\p{Cs}/u.test(text)).toBe(false);
      }
      // Mapping the stored values again changes nothing (the board index
      // makes its texts storable before it maps them).
      expect(
        listingToPostingData(
          listing({
            id: data.external_id,
            title: data.title,
            company: data.company,
            description: data.description,
            url: data.url,
            location: data.location,
            isRemote: true,
            remoteScope: 'restricted',
            locationRestrictions: data.location_restrictions,
            employmentType: data.employment_type!,
            salaryMin: 90_000,
            salaryCurrency: data.salary_currency!,
          }),
          SEEN_AT,
        ),
      ).toEqual(data);
    });

    it('cuts a long description without splitting an emoji', () => {
      const head = 'x'.repeat(POSTING_DESCRIPTION_MAX_CHARS - 1);
      const data = listingToPostingData(
        listing({ description: `${head}\u{1F600} tail` }),
        SEEN_AT,
      )!;

      // The cut would keep the first half of the emoji: it is dropped.
      expect(data.description).toBe(head);
      expect(
        listingToPostingData(
          listing({ description: `\u0000${head}\u{1F600} tail` }),
          SEEN_AT,
        )!.description,
      ).toBe(head);
      expect(
        listingToPostingData(
          listing({ description: `${head.slice(1)}\u{1F600} tail` }),
          SEEN_AT,
        )!.description,
      ).toBe(`${head.slice(1)}\u{1F600}`);
    });
  });

  describe('postingToListing', () => {
    it('round-trips a provider listing through its stored row', () => {
      const original = listing({
        isRemote: true,
        employmentType: 'FULLTIME',
        salaryMin: 140_000,
        salaryMax: 170_000,
        salaryCurrency: 'USD',
      });

      expect(
        postingToListing(stored(listingToPostingData(original, SEEN_AT))),
      ).toEqual({ ...original, seniority: 'senior', remoteScope: 'unknown' });
    });

    it('round-trips the reach of a remote listing', () => {
      const original = listing({
        isRemote: true,
        location: 'Remote: Argentina, Brazil',
        locationRestrictions: ['AR', 'BR'],
        timezoneRestrictions: [-3, -2],
        remoteScope: 'restricted',
        expiresAt: new Date('2026-12-01T00:00:00.000Z'),
      });

      expect(
        postingToListing(stored(listingToPostingData(original, SEEN_AT))),
      ).toEqual({ ...original, seniority: 'senior' });
    });

    it('round-trips a description that is only an excerpt', () => {
      const excerpt = listing({ descriptionComplete: false });

      expect(listingToPostingData(excerpt, SEEN_AT)?.description_complete).toBe(
        false,
      );
      expect(
        listingToPostingData(listing(), SEEN_AT)?.description_complete,
      ).toBe(true);
      expect(
        postingToListing(stored(listingToPostingData(excerpt, SEEN_AT))),
      ).toMatchObject({ descriptionComplete: false });
      expect(
        postingToListing(stored(listingToPostingData(listing(), SEEN_AT))),
      ).not.toHaveProperty('descriptionComplete');
    });

    it('carries the stored seniority and years when set', () => {
      const data = listingToPostingData(
        listing({ description: 'At least 4 years of experience.' }),
        SEEN_AT,
      );

      expect(postingToListing(stored(data))).toMatchObject({
        seniority: 'senior',
        minYearsExperience: 4,
      });
      expect(
        postingToListing({
          ...stored(data),
          seniority: null,
          min_years_experience: null,
        }),
      ).not.toHaveProperty('seniority');
    });

    it('leaves unset optional fields out and marks a missing date invalid', () => {
      const result = postingToListing(
        stored(
          listingToPostingData(
            listing({ postedDate: new Date('nope') }),
            SEEN_AT,
          ),
        ),
      );

      expect(result).not.toHaveProperty('employmentType');
      expect(result).not.toHaveProperty('salaryMin');
      expect(result).not.toHaveProperty('salaryMax');
      expect(result).not.toHaveProperty('salaryCurrency');
      expect(result).not.toHaveProperty('minYearsExperience');
      expect(result).not.toHaveProperty('country');
      expect(result).not.toHaveProperty('locationRestrictions');
      expect(result).not.toHaveProperty('timezoneRestrictions');
      expect(result).not.toHaveProperty('remoteScope');
      expect(result).not.toHaveProperty('expiresAt');
      expect(result.isRemote).toBe(false);
      expect(Number.isNaN(result.postedDate.getTime())).toBe(true);
    });
  });

  describe('postingKey', () => {
    it('normalizes the source and keeps the external id as issued', () => {
      expect(postingKey(' JSearch ', 'AbC==')).toBe('jsearch:AbC==');
    });
  });
});
