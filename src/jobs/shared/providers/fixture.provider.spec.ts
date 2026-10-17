import { FIXTURE_SOURCE, FixtureJobProvider } from './fixture.provider';
import { FIXTURE_JOBS, FixtureJob } from './fixture-jobs.data';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('FixtureJobProvider', () => {
  let provider: FixtureJobProvider;

  beforeEach(() => {
    provider = new FixtureJobProvider();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('fixture data', () => {
    it('has 25 postings with unique ids and urls', () => {
      expect(FIXTURE_JOBS).toHaveLength(25);
      expect(new Set(FIXTURE_JOBS.map((job) => job.id)).size).toBe(25);
      expect(new Set(FIXTURE_JOBS.map((job) => job.url)).size).toBe(25);
    });

    it('only links to reserved example domains', () => {
      for (const job of FIXTURE_JOBS) {
        expect(new URL(job.url).hostname).toMatch(/\.example\.(com|org|net)$/);
      }
    });

    it('has descriptions of 600 to 1500 chars with explicit requirements', () => {
      for (const job of FIXTURE_JOBS) {
        expect(job.description.length).toBeGreaterThanOrEqual(600);
        expect(job.description.length).toBeLessThanOrEqual(1500);
        expect(job.description).toContain('Requirements:');
        expect(job.description).toContain('Nice to have:');
      }
    });

    it('spreads posting ages over the last 5 weeks, covering every age badge', () => {
      const ages = FIXTURE_JOBS.map((job) => job.postedDaysAgo);

      expect(Math.min(...ages)).toBe(0);
      expect(Math.max(...ages)).toBeLessThanOrEqual(35);
      expect(ages.some((days) => days < 7)).toBe(true);
      expect(ages.some((days) => days >= 7 && days < 21)).toBe(true);
      expect(ages.some((days) => days >= 21)).toBe(true);
    });

    it('mixes remote and on-site, salaried and unsalaried, and employment types', () => {
      const remote = FIXTURE_JOBS.filter((job) => job.isRemote);
      const onSite = FIXTURE_JOBS.filter((job) => !job.isRemote);
      const withSalary = FIXTURE_JOBS.filter(
        (job) => job.salaryMin !== undefined,
      );

      expect(remote.length).toBeGreaterThanOrEqual(8);
      expect(onSite.length).toBeGreaterThanOrEqual(8);
      expect(withSalary.length).toBeGreaterThan(0);
      expect(withSalary.length).toBeLessThan(FIXTURE_JOBS.length);
      expect(new Set(FIXTURE_JOBS.map((job) => job.employmentType))).toEqual(
        new Set(['FULLTIME', 'PARTTIME', 'CONTRACTOR']),
      );
      expect(
        new Set(withSalary.map((job) => job.salaryCurrency)).size,
      ).toBeGreaterThan(1);
      for (const job of withSalary) {
        expect(job.salaryMin).toBeLessThanOrEqual(job.salaryMax!);
      }
      for (const job of remote) {
        expect(job.location).toMatch(/remote/i);
      }
    });

    it.each([
      ['frontend', /frontend|ui engineer/i],
      ['backend', /backend|java|go /i],
      ['full stack', /full stack/i],
      ['data', /data|machine learning|analytics/i],
      ['devops', /devops|reliability|platform|security/i],
      ['product', /product/i],
    ])('includes %s roles', (_family: string, pattern: RegExp) => {
      expect(
        FIXTURE_JOBS.filter((job) => pattern.test(job.title)).length,
      ).toBeGreaterThanOrEqual(3);
    });
  });

  describe('search', () => {
    it('exposes the "fixture" source and tags every listing with it', async () => {
      const results = await provider.search({ query: 'engineer' });

      expect(provider.source).toBe(FIXTURE_SOURCE);
      expect(results.length).toBeGreaterThan(0);
      for (const job of results) {
        expect(job.source).toBe('fixture');
      }
    });

    it('ranks a title hit (x3) above description-only hits (x1)', async () => {
      const results = await provider.search({ query: 'kubernetes' });

      // fx-21 has "Kubernetes" in its title and description: 3 + 1 points.
      expect(results[0].id).toBe('fx-21');
      // Every other hit only mentions Kubernetes in the description.
      expect(results.length).toBeGreaterThan(1);
      for (const job of results.slice(1)) {
        expect(job.title.toLowerCase()).not.toContain('kubernetes');
        expect(job.description.toLowerCase()).toContain('kubernetes');
      }
    });

    it('sums points across query tokens and breaks ties by fixture order', async () => {
      const results = await provider.search({ query: 'Vue.js' });

      // fx-02 hits "vue" and "js" in title and description: 8 points.
      // fx-06, fx-11 and fx-12 hit "js" in title and description: 4 points
      // each, so they keep fixture order. Description-only hits follow.
      expect(results.slice(0, 4).map((job) => job.id)).toEqual([
        'fx-02',
        'fx-06',
        'fx-11',
        'fx-12',
      ]);
      for (const job of results.slice(4)) {
        expect(job.title.toLowerCase()).not.toMatch(/\bvue\b|\.js\b/);
      }
    });

    it('matches case-insensitively and ignores punctuation', async () => {
      const lower = await provider.search({ query: 'react' });
      const shouty = await provider.search({ query: '  REACT!! ' });

      expect(shouty.map((job) => job.id)).toEqual(lower.map((job) => job.id));
      expect(lower.map((job) => job.id)).toContain('fx-01');
    });

    it('returns an empty list when nothing matches', async () => {
      await expect(
        provider.search({ query: 'underwater basket weaving' }),
      ).resolves.toEqual([]);
    });

    it('returns an empty list for blank or stop-word-only queries', async () => {
      await expect(provider.search({ query: '   ' })).resolves.toEqual([]);
      await expect(provider.search({ query: 'the jobs' })).resolves.toEqual([]);
    });

    it('honours the remote filter', async () => {
      const remoteOnly = await provider.search({
        query: 'engineer',
        filters: { remote: true },
      });
      const onSiteOnly = await provider.search({
        query: 'engineer',
        filters: { remote: false },
      });

      expect(remoteOnly.length).toBeGreaterThan(0);
      expect(onSiteOnly.length).toBeGreaterThan(0);
      expect(remoteOnly.every((job) => job.isRemote === true)).toBe(true);
      expect(onSiteOnly.every((job) => job.isRemote === false)).toBe(true);
    });

    it('declares remote as its only supported search filter', () => {
      expect(provider.supportedSearchFilters).toEqual(['remote']);
    });

    it('returns the same postings for any country (no network, no narrowing)', async () => {
      const anywhere = await provider.search({ query: 'engineer' });
      const argentina = await provider.search({
        query: 'engineer',
        filters: { country: 'AR' },
      });

      expect(argentina.map((job) => job.id)).toEqual(
        anywhere.map((job) => job.id),
      );
    });

    it('dates postings relative to now', async () => {
      jest.useFakeTimers({ now: new Date('2026-10-07T12:00:00Z') });

      const [job] = await provider.search({ query: 'Junior Frontend' });

      expect(job.id).toBe('fx-03');
      expect(job.postedDate).toEqual(
        new Date(Date.parse('2026-10-07T12:00:00Z') - 23 * DAY_MS),
      );
    });

    it('returns fresh objects that callers may mutate safely', async () => {
      const [first] = await provider.search({ query: 'react' });
      first.title = 'mutated';

      const [second] = await provider.search({ query: 'react' });

      expect(second.title).not.toBe('mutated');
    });
  });

  describe('getJob', () => {
    it('returns the full listing for a known id', async () => {
      const job = await provider.getJob('fx-12');

      expect(job).toMatchObject({
        id: 'fx-12',
        title: 'Full Stack Developer (Next.js, PostgreSQL)',
        company: 'Sablewind Games',
        source: 'fixture',
        isRemote: false,
        employmentType: 'FULLTIME',
        salaryMin: 95000,
        salaryMax: 120000,
        salaryCurrency: 'CAD',
      });
      expect(job?.description).toBe(
        FIXTURE_JOBS.find((fixture) => fixture.id === 'fx-12')?.description,
      );
    });

    it('returns null for an unknown id', async () => {
      await expect(provider.getJob('fx-99')).resolves.toBeNull();
    });

    it('drops a posting url that is not http(s)', async () => {
      const jobs = FIXTURE_JOBS as FixtureJob[];
      jobs.push({ ...jobs[0], id: 'fx-unsafe', url: 'javascript:alert(1)' });
      try {
        await expect(provider.getJob('fx-unsafe')).resolves.toMatchObject({
          id: 'fx-unsafe',
          url: '',
        });
      } finally {
        jobs.pop();
      }
    });
  });
});
