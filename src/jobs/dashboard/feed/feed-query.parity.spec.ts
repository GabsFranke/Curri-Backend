import { Prisma } from '@prisma/client';
import type { FeedQueryDto } from './dto/feed.dto';
import { buildFeedQuery, buildTermMatchQuery } from './feed-query.builder';

/**
 * Parity guard of the dashboard feed query: the output of
 * {@link buildFeedQuery} and {@link buildTermMatchQuery} for 12 parameter
 * sets, compared with a snapshot taken before their posting conditions
 * moved to `shared/feed/posting-feed.query.ts`. Any change of the
 * dashboard's `where`, order, paging or term SQL fails it.
 */
const USER = 'auth0|parity-user';
const NOW = new Date('2026-10-16T09:30:00.000Z');

const CASES: Array<
  [
    label: string,
    params: FeedQueryDto,
    termMatchIds?: string[],
    salaryMinUsd?: number,
  ]
> = [
  ['defaults', {}],
  [
    'view saved, sort posted, page 3 of 50',
    {
      view: 'saved',
      sort: 'posted',
      page: 3,
      limit: 50,
    },
  ],
  [
    'view applied, datePosted week, sort match',
    {
      view: 'applied',
      datePosted: 'week',
      sort: 'match',
    },
  ],
  [
    'view hidden, datePosted any, sort relevance',
    {
      view: 'hidden',
      datePosted: 'any',
      sort: 'relevance',
    },
  ],
  [
    'hideStale, hideViewed, hideApplied in view all',
    {
      hideStale: true,
      hideViewed: true,
      hideApplied: true,
    },
  ],
  [
    'hideViewed and hideApplied ignored in view saved',
    {
      view: 'saved',
      hideStale: true,
      hideViewed: true,
      hideApplied: true,
    },
  ],
  [
    'remote false, employment types, seniorities with mid',
    {
      remote: false,
      employmentTypes: ['FULLTIME', 'CONTRACTOR', 'FULLTIME'],
      seniorities: ['mid', 'senior'],
    },
  ],
  [
    'remote true, seniorities without mid, max years, salary in USD',
    {
      remote: true,
      seniorities: ['lead'],
      maxYearsExperience: 4,
      salaryMin: 60_000,
      salaryRequired: true,
    },
  ],
  [
    'salary converted, sources, match tiers with unscored',
    {
      salaryMin: 3_000_000,
      salaryCurrency: 'ARS',
      salaryPeriod: 'month',
      sources: ['himalayas', 'ashby'],
      matchTiers: ['strong', 'unscored'],
    },
    undefined,
    23_700,
  ],
  [
    'eligible countries with worldwide excluded, match tier unscored only',
    {
      eligibleCountries: ['AR', 'BR', 'AR'],
      excludeWorldwide: true,
      matchTiers: ['unscored'],
    },
  ],
  [
    'excludeWorldwide alone, datePosted day',
    {
      excludeWorldwide: true,
      datePosted: 'day',
    },
  ],
  [
    'every free-text list, with term ids',
    {
      titleIncludes: ['React', 'Vue'],
      titleExcludes: ['Senior'],
      keywordIncludes: ['TypeScript'],
      keywordExcludes: ['.net'],
      companies: ['Acme, Inc.'],
      excludeCompanies: ['Globex'],
      locations: ['Lisbon'],
      eligibleCountries: ['PT'],
      datePosted: 'month',
    },
    ['p-1', 'p-2'],
  ],
];

describe('dashboard feed query parity (snapshot taken before the move)', () => {
  it('has 12 parameter sets', () => {
    expect(CASES).toHaveLength(12);
  });

  it.each(CASES.map((testCase) => ({ label: testCase[0], testCase })))(
    '$label',
    ({ testCase: [, params, termMatchIds, salaryMinUsd] }) => {
      const terms: Prisma.Sql | null = buildTermMatchQuery(USER, params, NOW);
      expect({
        feed: buildFeedQuery(params, {
          userId: USER,
          now: NOW,
          termMatchIds,
          salaryMinUsd,
        }),
        terms: terms ? { text: terms.text, values: terms.values } : null,
      }).toMatchSnapshot();
    },
  );
});
