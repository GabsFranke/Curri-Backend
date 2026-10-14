import type { JobPosting } from '@prisma/client';
import type { JobCacheService } from '../../shared/cache/job-cache.service';
import { KEYWORD_FALLBACK_MODEL } from '../../shared/cache/job-cache.service';
import { jobContentHash } from '../../shared/extraction/requirement-extractor.service';
import type { ProfileReadingService } from '../../shared/profile-reading/profile-reading.service';
import { MatchPricingService } from './match-pricing.service';

const posting = (n: number): JobPosting =>
  ({
    id: `posting-${n}`,
    source: 'fixture',
    external_id: `ext-${n}`,
    title: `Job ${n}`,
    company: 'Acme',
    description: 'x'.repeat(200),
    description_complete: true,
    url: '',
    location: '',
    is_remote: false,
    employment_type: null,
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    salary_min_usd: null,
    salary_max_usd: null,
    salary_period: null,
    posted_at: null,
    location_restrictions: [],
    timezone_restrictions: [],
    content_hash: `hash-${n}`,
  }) as unknown as JobPosting;

const entry = (modelUsed: string) => ({
  requirements: { modelUsed },
});

describe('MatchPricingService', () => {
  it('prices each posting as it will be scored, in order, with one cache query', async () => {
    const pasted = 'p'.repeat(300);
    const pastedHash = jobContentHash({
      title: 'Job 2',
      company: 'Acme',
      description: pasted,
    });
    const jobCache = {
      getByHashes: jest.fn().mockResolvedValue(
        new Map([
          ['hash-1', entry('quality-model')],
          ['hash-2', entry('quality-model')],
          [pastedHash, entry('quality-model')],
          ['hash-3', entry(KEYWORD_FALLBACK_MODEL)],
        ]),
      ),
    };
    const service = new MatchPricingService(
      jobCache as unknown as JobCacheService,
      {} as ProfileReadingService,
    );

    const priced = await service.price([
      {
        posting_id: 'posting-1',
        posting: posting(1),
        custom_description: null,
      },
      {
        posting_id: 'posting-2',
        posting: posting(2),
        custom_description: pasted,
      },
      {
        posting_id: 'posting-3',
        posting: posting(3),
        custom_description: null,
      },
      {
        posting_id: 'posting-4',
        posting: posting(4),
        custom_description: null,
      },
    ]);

    expect(jobCache.getByHashes).toHaveBeenCalledTimes(1);
    expect(jobCache.getByHashes).toHaveBeenCalledWith(
      ['hash-1', pastedHash, 'hash-3', 'hash-4'],
      undefined,
      { anyAge: false },
    );
    expect(
      priced.map(({ postingId, cached }) => ({ postingId, cached })),
    ).toEqual([
      { postingId: 'posting-1', cached: true },
      // The pasted text is what gets scored, so its hash prices it.
      { postingId: 'posting-2', cached: true },
      // A keyword fallback is a miss for the extractor.
      { postingId: 'posting-3', cached: false },
      { postingId: 'posting-4', cached: false },
    ]);
    expect(priced[1].listing.description).toBe(pasted);
    expect(priced[0].listing).toMatchObject({ id: 'ext-1', title: 'Job 1' });
  });

  it('reads the cache through the transaction it is given', async () => {
    const jobCache = { getByHashes: jest.fn().mockResolvedValue(new Map()) };
    const service = new MatchPricingService(
      jobCache as unknown as JobCacheService,
      {} as ProfileReadingService,
    );
    const tx = {};

    await service.price(
      [
        {
          posting_id: 'posting-1',
          posting: posting(1),
          custom_description: null,
        },
      ],
      tx as never,
    );

    expect(jobCache.getByHashes).toHaveBeenCalledWith(['hash-1'], tx, {
      anyAge: false,
    });
  });

  it('prices a refresh from requirements cached at any age, its free postings free', async () => {
    const jobCache = {
      getByHashes: jest
        .fn()
        .mockResolvedValue(new Map([['hash-1', entry('quality-model')]])),
    };
    const service = new MatchPricingService(
      jobCache as unknown as JobCacheService,
      {} as ProfileReadingService,
    );

    const priced = await service.price(
      [1, 2].map((n) => ({
        posting_id: `posting-${n}`,
        posting: posting(n),
        custom_description: null,
      })),
      undefined,
      { anyAge: true, freePostingIds: new Set(['posting-2']) },
    );

    expect(jobCache.getByHashes).toHaveBeenCalledWith(
      ['hash-1', 'hash-2'],
      undefined,
      { anyAge: true },
    );
    expect(
      priced.map(({ postingId, cached, free }) => [postingId, cached, free]),
    ).toEqual([
      ['posting-1', true, undefined],
      ['posting-2', false, true],
    ]);
  });

  it('sizes the reading a run would make, as the reading service does', async () => {
    const size = { promptChars: 8_000, items: 30 };
    const readings = { readingEstimate: jest.fn().mockResolvedValue(size) };
    const service = new MatchPricingService(
      {} as JobCacheService,
      readings as unknown as ProfileReadingService,
    );

    await expect(service.readingEstimate('auth0|u')).resolves.toBe(size);
    expect(readings.readingEstimate).toHaveBeenCalledWith('auth0|u');
  });

  it('makes no query for no postings', async () => {
    const jobCache = { getByHashes: jest.fn() };
    const service = new MatchPricingService(
      jobCache as unknown as JobCacheService,
      {} as ProfileReadingService,
    );

    expect(await service.price([])).toEqual([]);
    expect(jobCache.getByHashes).not.toHaveBeenCalled();
  });
});
