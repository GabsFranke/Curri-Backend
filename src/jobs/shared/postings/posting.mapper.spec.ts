import type { JobPosting } from '@prisma/client';
import type { JobListing } from '../../types/job.types';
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
  };
}

describe('posting.mapper', () => {
  describe('listingToPostingData', () => {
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

    it('reads the years from the capped description only', () => {
      const description = `${'x'.repeat(12_000)} 2 years of experience`;

      expect(
        listingToPostingData(listing({ description }), SEEN_AT)
          ?.min_years_experience,
      ).toBeNull();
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
      ).toEqual({ ...original, seniority: 'senior' });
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
