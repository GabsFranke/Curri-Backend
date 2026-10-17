import { DeduplicationService } from './deduplication.service';
import { JobListing } from '../../types/job.types';

// Mock logger to suppress console output during tests
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: jest.fn(),
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  })),
}));

/** Helper to create a minimal JobListing for tests */
function makeListing(overrides: Partial<JobListing> = {}): JobListing {
  return {
    id: overrides.id ?? 'job-1',
    title: overrides.title ?? 'Software Engineer',
    company: overrides.company ?? 'TechCorp',
    description: overrides.description ?? 'A great job',
    url: overrides.url ?? 'https://example.com/jobs/123',
    location: overrides.location ?? 'Remote',
    postedDate: overrides.postedDate ?? new Date('2026-06-01'),
    source: overrides.source ?? 'jsearch',
    ...overrides,
  };
}

describe('DeduplicationService', () => {
  let service: DeduplicationService;

  beforeEach(() => {
    service = new DeduplicationService();
  });

  // ─── Acceptance Criteria ───────────────────────────────────────

  describe('acceptance criteria', () => {
    it('should return empty array for empty input', () => {
      expect(service.deduplicate([])).toEqual([]);
    });

    it('should return empty array for null/undefined input', () => {
      expect(service.deduplicate(null as unknown as JobListing[])).toEqual([]);
      expect(service.deduplicate(undefined as unknown as JobListing[])).toEqual(
        [],
      );
    });

    it('should deduplicate same job from two providers → one result with sourceTags', () => {
      const listingA = makeListing({ source: 'jsearch' });
      const listingB = makeListing({ source: 'indeed' });

      const result = service.deduplicate([listingA, listingB]);

      expect(result).toHaveLength(1);
      expect(result[0].source).toBe('jsearch');
      expect(result[0].sourceTags).toEqual(['jsearch', 'indeed']);
    });

    it('should NOT deduplicate when URLs match but titles differ', () => {
      const listingA = makeListing({
        title: 'Senior Frontend Developer',
        source: 'jsearch',
        url: 'https://example.com/jobs/abc',
      });
      const listingB = makeListing({
        title: 'Sr. Frontend Engineer',
        source: 'indeed',
        url: 'https://example.com/jobs/abc',
      });

      const result = service.deduplicate([listingA, listingB]);

      expect(result).toHaveLength(2);
    });

    it('should keep first occurrence data on merge', () => {
      const listingA = makeListing({
        company: 'First Corp',
        source: 'jsearch',
        description: 'First description',
      });
      const listingB = makeListing({
        company: 'Second Inc',
        source: 'indeed',
        description: 'Second description',
      });

      const result = service.deduplicate([listingA, listingB]);

      expect(result).toHaveLength(1);
      expect(result[0].company).toBe('First Corp');
      expect(result[0].description).toBe('First description');
      expect(result[0].source).toBe('jsearch');
    });
  });

  // ─── URL Normalization ──────────────────────────────────────────

  describe('URL normalization', () => {
    it('should deduplicate URLs differing only in trailing slash', () => {
      const a = makeListing({
        url: 'https://example.com/jobs/123/',
        source: 'jsearch',
      });
      const b = makeListing({
        url: 'https://example.com/jobs/123',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
      expect(result[0].sourceTags).toEqual(['jsearch', 'indeed']);
    });

    it('should deduplicate URLs differing only in www prefix', () => {
      const a = makeListing({
        url: 'https://www.example.com/jobs/123',
        source: 'jsearch',
      });
      const b = makeListing({
        url: 'https://example.com/jobs/123',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
    });

    it('should deduplicate URLs differing only in protocol (http vs https)', () => {
      const a = makeListing({
        url: 'http://example.com/jobs/123',
        source: 'jsearch',
      });
      const b = makeListing({
        url: 'https://example.com/jobs/123',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
    });

    it('should deduplicate URLs differing only in tracking parameters', () => {
      const a = makeListing({
        url: 'https://example.com/jobs/123?utm_source=indeed&gclid=x1',
        source: 'jsearch',
      });
      const b = makeListing({
        url: 'https://example.com/jobs/123?ref=linkedin&trk=feed&refId=9',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
    });

    it('should NOT deduplicate URLs whose identifying query parameters differ', () => {
      // Indeed-style links: the posting id lives in the query string.
      const a = makeListing({
        id: 'indeed-111',
        url: 'https://www.indeed.com/viewjob?jk=111&utm_source=x',
        source: 'jsearch',
      });
      const b = makeListing({
        id: 'indeed-222',
        url: 'https://www.indeed.com/viewjob?jk=222&utm_source=x',
        source: 'jsearch',
      });

      const result = service.deduplicate([a, b]);

      expect(result.map((job) => job.id)).toEqual(['indeed-111', 'indeed-222']);
    });

    it('should deduplicate URLs whose other parameters only differ in order', () => {
      const a = makeListing({
        url: 'https://example.com/viewjob?jk=111&from=serp&utm_medium=email',
        source: 'jsearch',
      });
      const b = makeListing({
        url: 'https://example.com/viewjob?from=serp&jk=111',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
    });

    it('should deduplicate URLs differing only in fragment', () => {
      const a = makeListing({
        url: 'https://example.com/jobs/123#section',
        source: 'jsearch',
      });
      const b = makeListing({
        url: 'https://example.com/jobs/123',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
    });

    it('should deduplicate URLs with different case', () => {
      const a = makeListing({
        url: 'https://Example.COM/Jobs/ABC',
        source: 'jsearch',
      });
      const b = makeListing({
        url: 'https://example.com/jobs/abc',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
    });

    it('should deduplicate URLs with all variations combined', () => {
      const a = makeListing({
        url: 'HTTPS://WWW.EXAMPLE.COM/jobs/123/?ref=home#top',
        source: 'jsearch',
      });
      const b = makeListing({
        url: 'http://example.com/jobs/123',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
    });

    it('should NOT deduplicate different URLs', () => {
      const a = makeListing({
        url: 'https://example.com/jobs/abc',
        source: 'jsearch',
      });
      const b = makeListing({
        url: 'https://example.com/jobs/xyz',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(2);
    });
  });

  // ─── Title Normalization ────────────────────────────────────────

  describe('title normalization', () => {
    it('should deduplicate same titles with different case', () => {
      const a = makeListing({
        title: 'SENIOR SOFTWARE ENGINEER',
        source: 'jsearch',
      });
      const b = makeListing({
        title: 'senior software engineer',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
    });

    it('should deduplicate same titles with extra whitespace', () => {
      const a = makeListing({
        title: '  Senior   Software   Engineer  ',
        source: 'jsearch',
      });
      const b = makeListing({
        title: 'Senior Software Engineer',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
    });

    it('should deduplicate URLs with same normalized title+url when only title whitespace differs', () => {
      const a = makeListing({
        url: 'https://example.com/jobs/abc',
        title: '  Software Engineer  ',
        source: 'jsearch',
      });
      const b = makeListing({
        url: 'https://example.com/jobs/abc',
        title: 'Software Engineer',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
    });
  });

  // ─── Conservative Deduplication ─────────────────────────────────

  describe('conservative approach (false positive worse than false negative)', () => {
    it('should NOT deduplicate listings with same title but different URLs', () => {
      const a = makeListing({
        title: 'Software Engineer',
        url: 'https://example.com/jobs/abc',
        source: 'jsearch',
      });
      const b = makeListing({
        title: 'Software Engineer',
        url: 'https://other.com/jobs/xyz',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(2);
    });

    it('should NOT deduplicate similar but not identical titles on the same URL', () => {
      const a = makeListing({
        title: 'Senior Software Engineer',
        url: 'https://example.com/jobs/1',
        source: 'jsearch',
      });
      const b = makeListing({
        title: 'Senior Software Developer',
        url: 'https://example.com/jobs/1',
        source: 'indeed',
      });

      // A careers page URL shared by two roles is not proof of one job
      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(2);
    });

    it('should NOT deduplicate when only titles match on different domains', () => {
      const a = makeListing({
        title: 'Senior Developer',
        url: 'https://company-a.com/careers/1',
        source: 'jsearch',
      });
      const b = makeListing({
        title: 'Senior Developer',
        url: 'https://company-b.com/jobs/1',
        source: 'indeed',
      });

      // Different URLs + different companies → no dedup (conservative)
      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(2);
    });
  });

  describe('same remote posting on two job boards', () => {
    /** A remote job board listing, linking to the board's own job page. */
    function boardListing(
      source: string,
      id: string,
      overrides: Partial<JobListing> = {},
    ): JobListing {
      return makeListing({
        id,
        source,
        url: `https://${source}.example/jobs/${id}`,
        company: 'Enumerate',
        title: 'PHP & React Software Engineer',
        isRemote: true,
        ...overrides,
      });
    }

    it('merges remote listings of two sources with the same company and title', () => {
      const result = service.deduplicate([
        boardListing('himalayas', 'enumerate--php-react-software-engineer'),
        boardListing('jobicy', '154461', {
          company: 'ENUMERATE ',
          title: 'PHP &  React  Software Engineer.',
        }),
      ]);

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        source: 'himalayas',
        sourceTags: ['himalayas', 'jobicy'],
        sourceIds: {
          himalayas: 'enumerate--php-react-software-engineer',
          jobicy: '154461',
        },
      });
    });

    it('ignores accents and case in company and title', () => {
      const result = service.deduplicate([
        boardListing('himalayas', 'h1', {
          company: 'Société Générale',
          title: 'Ingénieur Logiciel',
        }),
        boardListing('jobicy', 'j1', {
          company: 'societe generale',
          title: 'INGENIEUR LOGICIEL',
        }),
      ]);

      expect(result).toHaveLength(1);
    });

    it('never merges two listings of one source', () => {
      const result = service.deduplicate([
        boardListing('jobicy', '1'),
        boardListing('jobicy', '2'),
      ]);

      expect(result).toHaveLength(2);
    });

    it('keeps a second listing of a source already merged apart', () => {
      const result = service.deduplicate([
        boardListing('himalayas', 'h1'),
        boardListing('jobicy', '1'),
        boardListing('jobicy', '2'),
      ]);

      expect(result.map((listing) => listing.id)).toEqual(['h1', '2']);
      expect(result[0].sourceIds).toEqual({ himalayas: 'h1', jobicy: '1' });
    });

    it('never merges on-site listings with the same company and title', () => {
      const result = service.deduplicate([
        boardListing('himalayas', 'h1', { isRemote: false }),
        boardListing('jobicy', 'j1', { isRemote: false }),
        boardListing('indeed', 'i1', { isRemote: undefined }),
      ]);

      expect(result).toHaveLength(3);
    });

    it('never merges remote listings whose company or title differ', () => {
      const result = service.deduplicate([
        boardListing('himalayas', 'h1'),
        boardListing('jobicy', 'j1', { company: 'Enumerate Labs' }),
        boardListing('remotive', 'r1', { title: 'PHP Software Engineer' }),
        boardListing('weworkremotely', 'w1', { title: 'C++ Engineer' }),
        boardListing('remoteok', 'o1', { title: 'C Engineer' }),
      ]);

      expect(result).toHaveLength(5);
    });

    describe('reach', () => {
      const restricted = (...codes: string[]): Partial<JobListing> => ({
        remoteScope: 'restricted',
        locationRestrictions: codes,
      });
      const worldwide: Partial<JobListing> = { remoteScope: 'worldwide' };
      const LATAM = ['AR', 'BR', 'CL', 'MX', 'UY'];

      it('keeps a US-only copy and a LATAM copy apart', () => {
        const result = service.deduplicate([
          boardListing('himalayas', 'h1', restricted('US')),
          boardListing('jobicy', 'j1', restricted(...LATAM)),
        ]);

        expect(result.map((listing) => listing.id)).toEqual(['h1', 'j1']);
      });

      it('keeps a worldwide copy and a restricted copy apart', () => {
        expect(
          service.deduplicate([
            boardListing('himalayas', 'h1', worldwide),
            boardListing('jobicy', 'j1', restricted('AR')),
          ]),
        ).toHaveLength(2);
      });

      it('keeps a copy naming more countries apart from a narrower kept one', () => {
        expect(
          service.deduplicate([
            boardListing('himalayas', 'h1', restricted('AR', 'BR')),
            boardListing('jobicy', 'j1', restricted(...LATAM)),
          ]),
        ).toHaveLength(2);
      });

      it('merges copies whose countries the kept one already covers', () => {
        const result = service.deduplicate([
          boardListing('himalayas', 'h1', restricted(...LATAM)),
          boardListing('jobicy', 'j1', restricted('BR', 'AR')),
          boardListing('remotive', 'r1', restricted(...LATAM)),
        ]);

        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({
          id: 'h1',
          locationRestrictions: LATAM,
          sourceTags: ['himalayas', 'jobicy', 'remotive'],
        });
      });

      it('merges two worldwide copies', () => {
        expect(
          service.deduplicate([
            boardListing('himalayas', 'h1', worldwide),
            boardListing('jobicy', 'j1', worldwide),
          ]),
        ).toHaveLength(1);
      });

      it('merges a copy of unknown reach into a known one', () => {
        const result = service.deduplicate([
          boardListing('himalayas', 'h1', restricted('AR')),
          boardListing('jobicy', 'j1', { remoteScope: 'unknown' }),
        ]);

        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({ id: 'h1', source: 'himalayas' });
      });

      it('keeps the first copy of unknown reach, with only the reach of a later copy that states one', () => {
        const kept = boardListing('himalayas', 'h1', {
          remoteScope: 'unknown',
          description: 'The employer text of the first copy.',
        });
        const stated = boardListing('jobicy', 'j1', {
          ...restricted('AR', 'CL'),
          timezoneRestrictions: [-3, -4],
          description: 'The aggregator text of the later copy.',
        });

        const result = service.deduplicate([kept, stated]);

        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({
          id: 'h1',
          source: 'himalayas',
          url: kept.url,
          title: kept.title,
          description: 'The employer text of the first copy.',
          remoteScope: 'restricted',
          locationRestrictions: ['AR', 'CL'],
          timezoneRestrictions: [-3, -4],
          sourceTags: ['himalayas', 'jobicy'],
          sourceIds: { himalayas: 'h1', jobicy: 'j1' },
        });
        // The reach is copied, not shared with the input listing.
        expect(result[0].locationRestrictions).not.toBe(
          stated.locationRestrictions,
        );
        expect(kept.remoteScope).toBe('unknown');
      });

      it('matches a later copy against the reach the kept copy took', () => {
        const result = service.deduplicate([
          boardListing('himalayas', 'h1', { remoteScope: 'unknown' }),
          boardListing('jobicy', 'j1', restricted('AR', 'CL')),
          // Worldwide: merging it into an AR and CL reach would lose who may
          // apply.
          boardListing('remotive', 'r1', worldwide),
        ]);

        expect(result.map((listing) => listing.id)).toEqual(['h1', 'r1']);
      });

      it('picks the candidate whose reach best covers the new copy', () => {
        // One board lists the job twice (two postings): US-only and LATAM.
        const result = service.deduplicate([
          boardListing('himalayas', 'h-us', restricted('US')),
          boardListing('himalayas', 'h-unknown', { remoteScope: 'unknown' }),
          boardListing('himalayas', 'h-latam', restricted(...LATAM)),
          boardListing('jobicy', 'j1', restricted('AR')),
        ]);

        expect(result.map((listing) => listing.id)).toEqual([
          'h-us',
          'h-unknown',
          'h-latam',
        ]);
        expect(result[2].sourceIds).toEqual({
          himalayas: 'h-latam',
          jobicy: 'j1',
        });
        expect(result[1].sourceTags).toBeUndefined();
      });
    });

    it('never merges listings without a known company', () => {
      const result = service.deduplicate([
        boardListing('himalayas', 'h1', { company: 'Unknown Company' }),
        boardListing('jobicy', 'j1', { company: 'Unknown Company' }),
        boardListing('remotive', 'r1', { company: '' }),
        boardListing('remoteok', 'o1', { company: '' }),
      ]);

      expect(result).toHaveLength(4);
    });
  });

  // ─── Edge Cases ─────────────────────────────────────────────────

  describe('edge cases', () => {
    it('should return single listing unchanged apart from its source id', () => {
      const listing = makeListing();

      const result = service.deduplicate([listing]);

      expect(result).toHaveLength(1);
      expect(result[0]).toEqual({
        ...listing,
        sourceIds: { [listing.source]: listing.id },
      });
    });

    it('should handle three duplicates from three providers', () => {
      const a = makeListing({ source: 'jsearch' });
      const b = makeListing({ source: 'indeed' });
      const c = makeListing({ source: 'linkedin' });

      const result = service.deduplicate([a, b, c]);

      expect(result).toHaveLength(1);
      expect(result[0].sourceTags).toEqual(['jsearch', 'indeed', 'linkedin']);
    });

    it('records each merged provider’s own external job id', () => {
      // The merged listing keeps jsearch's id, so indeed's and linkedin's ids
      // would otherwise be lost, and with them the ability to recognise this
      // job under those providers' identities (how hidden jobs are keyed).
      const a = makeListing({ id: 'jsearch-1', source: 'jsearch' });
      const b = makeListing({ id: 'indeed-9', source: 'indeed' });
      const c = makeListing({ id: 'li-77', source: 'linkedin' });

      const result = service.deduplicate([a, b, c]);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('jsearch-1');
      expect(result[0].sourceIds).toEqual({
        jsearch: 'jsearch-1',
        indeed: 'indeed-9',
        linkedin: 'li-77',
      });
    });

    it('keys source ids case-insensitively', () => {
      const a = makeListing({ id: 'a-1', source: 'JSearch' });
      const b = makeListing({ id: 'b-2', source: 'Indeed' });

      const result = service.deduplicate([a, b]);

      expect(result[0].sourceIds).toEqual({
        jsearch: 'a-1',
        indeed: 'b-2',
      });
    });

    it('merges the same source:id returned twice even without a URL', () => {
      const a = makeListing({ id: 'js-1', url: '', source: 'jsearch' });
      const b = makeListing({ id: 'js-1', url: '', source: 'jsearch' });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
      expect(result[0].sourceIds).toEqual({ jsearch: 'js-1' });
    });

    it('never overwrites the kept listing id on a same-source merge', () => {
      // One provider listing the same posting under two ids: the kept listing
      // must stay recognisable under its own (source, id), which is how hidden
      // jobs and the listing cache key it.
      const a = makeListing({ id: 'js-1', source: 'jsearch' });
      const b = makeListing({ id: 'js-2', source: 'jsearch' });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('js-1');
      expect(result[0].sourceIds).toEqual({ jsearch: 'js-1' });
    });

    it('should not add duplicate source tags when same source appears twice', () => {
      const a = makeListing({ source: 'jsearch' });
      const b = makeListing({ source: 'jsearch' });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
      expect(result[0].sourceTags).toEqual(['jsearch']);
    });

    it('should handle mixed unique and duplicate listings', () => {
      const jobs = [
        makeListing({
          id: 'job-1',
          url: 'https://example.com/jobs/1',
          source: 'jsearch',
        }),
        makeListing({
          id: 'job-2',
          url: 'https://example.com/jobs/2',
          source: 'jsearch',
        }),
        makeListing({
          id: 'job-1-dup',
          url: 'https://example.com/jobs/1',
          source: 'indeed',
        }),
        makeListing({
          id: 'job-3',
          url: 'https://example.com/jobs/3',
          source: 'jsearch',
        }),
      ];

      const result = service.deduplicate(jobs);

      expect(result).toHaveLength(3);
      expect(result[0].id).toBe('job-1');
      expect(result[0].sourceTags).toEqual(['jsearch', 'indeed']);
      expect(result[1].id).toBe('job-2');
      expect(result[1].sourceTags).toBeUndefined();
      expect(result[2].id).toBe('job-3');
      expect(result[2].sourceTags).toBeUndefined();
    });

    it('should handle empty URL by treating listing as unique', () => {
      const a = makeListing({ url: '', source: 'jsearch', id: 'a' });
      const b = makeListing({ url: '', source: 'indeed', id: 'b' });

      const result = service.deduplicate([a, b]);

      // Both have empty URL → both treated as unique (conservative)
      expect(result).toHaveLength(2);
    });

    it('should handle whitespace-only URL by treating as unique', () => {
      const a = makeListing({ url: '   ', source: 'jsearch', id: 'a' });
      const b = makeListing({ url: '   ', source: 'indeed', id: 'b' });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(2);
    });

    it('should NOT deduplicate listings without a title even if the URL matches', () => {
      const a = makeListing({
        title: '',
        url: 'https://example.com/jobs/abc',
        source: 'jsearch',
      });
      const b = makeListing({
        title: '',
        url: 'https://example.com/jobs/abc',
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      // A URL alone is not enough to merge (conservative)
      expect(result).toHaveLength(2);
    });

    it('should preserve all fields from first occurrence', () => {
      const a = makeListing({
        id: 'keep-me',
        title: 'Original Title',
        company: 'Original Company',
        description: 'Original description',
        url: 'https://example.com/jobs/abc',
        location: 'San Francisco, CA',
        salaryMin: 100000,
        salaryMax: 150000,
        salaryCurrency: 'USD',
        postedDate: new Date('2026-01-15'),
        source: 'jsearch',
      });
      const b = makeListing({
        id: 'discard-me',
        title: 'original title',
        company: 'Different Company',
        description: 'Different desc',
        url: 'https://example.com/jobs/abc',
        location: 'New York, NY',
        salaryMin: 80000,
        salaryMax: 120000,
        salaryCurrency: 'EUR',
        postedDate: new Date('2026-03-01'),
        source: 'indeed',
      });

      const result = service.deduplicate([a, b]);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('keep-me');
      expect(result[0].title).toBe('Original Title');
      expect(result[0].company).toBe('Original Company');
      expect(result[0].description).toBe('Original description');
      expect(result[0].location).toBe('San Francisco, CA');
      expect(result[0].salaryMin).toBe(100000);
      expect(result[0].salaryMax).toBe(150000);
      expect(result[0].salaryCurrency).toBe('USD');
      expect(result[0].postedDate).toEqual(new Date('2026-01-15'));
      expect(result[0].source).toBe('jsearch');
    });
  });

  // ─── Large Input ────────────────────────────────────────────────

  describe('large input', () => {
    it('should handle a large number of unique listings', () => {
      const listings = Array.from({ length: 100 }, (_, i) =>
        makeListing({
          id: `job-${i}`,
          url: `https://example.com/jobs/${i}`,
          source: 'jsearch',
        }),
      );

      const result = service.deduplicate(listings);

      expect(result).toHaveLength(100);
    });

    it('should handle all duplicates collapsing to one', () => {
      const listing = makeListing();
      const listings = Array.from({ length: 10 }, (_, i) =>
        makeListing({
          ...listing,
          source: `provider-${i}`,
        }),
      );

      const result = service.deduplicate(listings);

      expect(result).toHaveLength(1);
      expect(result[0].sourceTags).toHaveLength(10);
    });
  });
});
