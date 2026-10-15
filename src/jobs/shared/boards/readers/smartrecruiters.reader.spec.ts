import { readFileSync } from 'fs';
import { join } from 'path';
import { JobProviderError } from '../../errors/job-errors';
import {
  smartRecruitersPostingListing,
  smartRecruitersRemoteListing,
} from '../../providers/ats/smartrecruiters.mapping';
import type { BoardIndexClients } from './board-index-clients';
import type { BoardRef } from './board-reader';
import { SmartRecruitersReader } from './smartrecruiters.reader';

jest.mock('../../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

type Posting = Record<string, unknown> & {
  id: string;
  location: { remote: boolean; hybrid: boolean; country: string };
};

function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(
      join(__dirname, '..', '..', 'providers', 'fixtures', `${name}.json`),
      'utf8',
    ),
  ) as T;
}
/**
 * ServiceNow's newest postings of every location type, trimmed (8 remote,
 * 8 hybrid, 8 on-site; no recruiter names).
 */
const ALL = fixture<{ content: Posting[] }>('smartrecruiters-servicenow-all');
/** The detail of the on-site posting 744000155611429. */
const DETAIL = fixture<Record<string, unknown>>(
  'smartrecruiters-servicenow-posting',
);

const BOARD: BoardRef = { id: 'board-1', slug: 'ServiceNow', status: 'active' };
const PATH = '/v1/companies/ServiceNow/postings';

function setup() {
  const get = jest.fn();
  const clients = {
    smartrecruiters: { get },
    usage: { smartrecruiters: { requests: 0, bytes: 0 } },
  } as unknown as BoardIndexClients;
  return { get, reader: new SmartRecruitersReader(clients) };
}

const kind = (posting: Posting): string =>
  posting.location.remote
    ? 'remote'
    : posting.location.hybrid
      ? 'hybrid'
      : 'on-site';

describe('smartRecruitersPostingListing (every location type)', () => {
  it.each(
    ALL.content.filter((p) => kind(p) === 'remote').map((p) => [p.id, p]),
  )(
    'maps remote posting %s as the live remote mapping does, without a URL',
    (_id, posting) => {
      const today = smartRecruitersRemoteListing(posting, PATH, 'ServiceNow');

      expect(smartRecruitersPostingListing(posting, 'ServiceNow')).toEqual({
        ...today,
        url: '',
      });
    },
  );

  it('keeps hybrid and on-site postings local, in their country', () => {
    const local = ALL.content
      .filter((p) => kind(p) !== 'remote')
      .map((p) => smartRecruitersPostingListing(p, 'ServiceNow'));

    expect(local).toHaveLength(16);
    for (const listing of local) {
      expect(listing).toMatchObject({ isRemote: false, url: '' });
      expect(listing?.remoteScope).toBeUndefined();
      expect(listing?.locationRestrictions).toBeUndefined();
    }
    expect(local[0]).toMatchObject({
      id: '744000155611429',
      title: 'Resell Partner Manager',
      company: 'ServiceNow',
      country: 'GB',
      location: 'Staines, United Kingdom',
      employmentType: 'FULLTIME',
      postedDate: new Date('2026-10-14T20:43:17.478Z'),
    });
    expect(
      local.find((listing) => listing?.id === '744000155597590'),
    ).toMatchObject({ country: 'CA', location: 'Montreal, QUEBEC, Canada' });
  });

  it('marks a remote posting without a valid country open to unknown places', () => {
    expect(
      smartRecruitersPostingListing(
        {
          id: '1',
          name: 'Engineer',
          location: { remote: true, country: 'xx' },
        },
        'Acme',
      ),
    ).toMatchObject({
      isRemote: true,
      remoteScope: 'unknown',
      locationRestrictions: [],
      location: 'Remote',
    });
  });

  it('names a local posting by its country when it has no full location', () => {
    expect(
      smartRecruitersPostingListing(
        {
          id: '1',
          name: 'Engineer',
          location: { hybrid: true, country: 'ar' },
        },
        'Acme',
      ),
    ).toMatchObject({ isRemote: false, country: 'AR', location: 'Argentina' });
  });

  it('skips a posting without an id or a name', () => {
    expect(smartRecruitersPostingListing({ name: 'x' }, 'Acme')).toBeNull();
    expect(smartRecruitersPostingListing({ id: '1' }, 'Acme')).toBeNull();
  });
});

describe('SmartRecruitersReader', () => {
  it('lists every posting of every location type, without descriptions', async () => {
    const { get, reader } = setup();
    get.mockResolvedValue({ ...ALL, totalFound: 24 });

    const read = await reader.readBoard(BOARD, new Map());

    expect(get).toHaveBeenCalledWith(
      PATH,
      { limit: '100', offset: '0' },
      { signal: undefined },
    );
    expect(get).toHaveBeenCalledTimes(1);
    expect(read).toMatchObject({ status: 'ok', companyName: 'ServiceNow' });
    expect(read.jobs).toHaveLength(24);
    expect(read.jobs.filter((job) => job.listing.isRemote)).toHaveLength(8);
    expect(read.jobs.every((job) => job.description === null)).toBe(true);
    expect(read.listedIds).toEqual(ALL.content.map((p) => p.id));
  });

  it('reads every page until the total, counting a posting listed twice once', async () => {
    const { get, reader } = setup();
    const page = (from: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        id: String(from + index),
        name: `Engineer ${from + index}`,
        location: { remote: true, country: 'us' },
      }));
    get
      .mockResolvedValueOnce({ totalFound: 250, content: page(0, 100) })
      // Offset paging shifted: posting 99 again.
      .mockResolvedValueOnce({ totalFound: 250, content: page(99, 100) })
      .mockResolvedValueOnce({ totalFound: 250, content: page(199, 50) });

    const read = await reader.readBoard(BOARD, new Map());

    expect(get.mock.calls.map(([, params]) => params.offset)).toEqual([
      '0',
      '100',
      '200',
    ]);
    expect(read.jobs).toHaveLength(249);
    expect(new Set(read.listedIds).size).toBe(249);
  });

  it('reads an unknown or empty company as listing nothing', async () => {
    const { get, reader } = setup();
    get.mockResolvedValue({ totalFound: 0, content: [] });

    await expect(reader.readBoard(BOARD, new Map())).resolves.toMatchObject({
      status: 'ok',
      jobs: [],
    });
  });

  it('reads a 404 as a missing board', async () => {
    const { get, reader } = setup();
    get.mockRejectedValue(
      new JobProviderError('smartrecruiters', 'http', 'HTTP 404', {
        status: 404,
      }),
    );

    await expect(reader.readBoard(BOARD, new Map())).resolves.toMatchObject({
      status: 'missing',
    });
  });

  it('fails a read whose page has no content array', async () => {
    const { get, reader } = setup();
    get.mockResolvedValue({ message: 'nope' });

    await expect(reader.readBoard(BOARD, new Map())).rejects.toMatchObject({
      kind: 'invalid_response',
    });
  });

  it('reads a posting description and page URL from its detail', async () => {
    const { get, reader } = setup();
    get.mockResolvedValue(DETAIL);

    const read = await reader.readDescription({
      id: 'row-1',
      externalId: '744000155611429',
      slug: 'ServiceNow',
    });

    expect(get).toHaveBeenCalledWith(
      `${PATH}/744000155611429`,
      {},
      { signal: undefined },
    );
    expect(read.url).toMatch(/^https:\/\/jobs\.smartrecruiters\.com\//);
    expect(read.description.length).toBeGreaterThan(100);
  });

  it('fails a detail without a posting URL', async () => {
    const { get, reader } = setup();
    get.mockResolvedValue({ ...DETAIL, postingUrl: 'javascript:void(0)' });

    await expect(
      reader.readDescription({ id: 'r', externalId: '1', slug: 'ServiceNow' }),
    ).rejects.toMatchObject({ kind: 'invalid_response' });
  });
});
