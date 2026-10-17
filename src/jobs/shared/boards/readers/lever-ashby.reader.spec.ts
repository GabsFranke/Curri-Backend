import { readFileSync } from 'fs';
import { join } from 'path';
import { JobProviderError } from '../../errors/job-errors';
import { ashbyJobListing } from '../../providers/ats/ashby.mapping';
import { leverPostingListing } from '../../providers/ats/lever.mapping';
import { AshbyReader } from './ashby.reader';
import type { BoardIndexClients } from './board-index-clients';
import type { BoardRef } from './board-reader';
import { LeverReader } from './lever.reader';

jest.mock('../../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(
      join(__dirname, '..', '..', 'providers', 'fixtures', `${name}.json`),
      'utf8',
    ),
  ) as T;
}
const SPOTIFY = fixture<Array<Record<string, unknown>>>('lever-spotify');
const POSTHOG = fixture<{ jobs: Array<Record<string, unknown>> }>(
  'ashby-posthog',
);

function setup() {
  const clients = {
    lever: { get: jest.fn() },
    leverEu: { get: jest.fn() },
    ashby: { get: jest.fn() },
    usage: {
      lever: { requests: 0, bytes: 0 },
      ashby: { requests: 0, bytes: 0 },
    },
  };
  return {
    clients,
    lever: new LeverReader(clients as unknown as BoardIndexClients),
    ashby: new AshbyReader(clients as unknown as BoardIndexClients),
  };
}

const board = (slug: string): BoardRef => ({
  id: 'board-1',
  slug,
  status: 'active',
});

const notFound = () =>
  new JobProviderError('x', 'http', 'HTTP 404', { status: 404 });

describe('LeverReader', () => {
  it('maps every posting as live search does, with its text', async () => {
    const { clients, lever } = setup();
    clients.lever.get.mockResolvedValue(SPOTIFY);

    const read = await lever.readBoard(board('spotify'), new Map());

    expect(clients.lever.get).toHaveBeenCalledWith(
      '/v0/postings/spotify',
      { mode: 'json' },
      { signal: undefined },
    );
    expect(read.jobs.map((job) => job.listing)).toEqual(
      SPOTIFY.map((posting) => leverPostingListing(posting, '')),
    );
    expect(read.jobs.map((job) => job.description)).toEqual(
      read.jobs.map((job) => job.listing.description),
    );
    expect(read.companyName).toBeUndefined();
  });

  it('reads an eu: board on the EU host', async () => {
    const { clients, lever } = setup();
    clients.leverEu.get.mockResolvedValue([]);

    await lever.readBoard(board('eu:Leverdemo'), new Map());

    expect(clients.lever.get).not.toHaveBeenCalled();
    expect(clients.leverEu.get).toHaveBeenCalledWith(
      '/v0/postings/Leverdemo',
      { mode: 'json' },
      { signal: undefined },
    );
  });

  it('reads a 404 as a missing board', async () => {
    const { clients, lever } = setup();
    clients.lever.get.mockRejectedValue(notFound());

    await expect(
      lever.readBoard(board('nope'), new Map()),
    ).resolves.toMatchObject({ status: 'missing', jobs: [] });
  });

  it('fails an answer that is not an array', async () => {
    const { clients, lever } = setup();
    clients.lever.get.mockResolvedValue({ ok: false });

    await expect(
      lever.readBoard(board('spotify'), new Map()),
    ).rejects.toMatchObject({ kind: 'invalid_response' });
  });
});

describe('AshbyReader', () => {
  it('maps every listed job as live search does, leaving unlisted ones out', async () => {
    const { clients, ashby } = setup();
    const unlisted = { ...POSTHOG.jobs[0], id: 'hidden', isListed: false };
    clients.ashby.get.mockResolvedValue({ jobs: [...POSTHOG.jobs, unlisted] });

    const read = await ashby.readBoard(board('posthog'), new Map());

    expect(clients.ashby.get).toHaveBeenCalledWith(
      '/posting-api/job-board/posthog',
      { includeCompensation: 'true' },
      { signal: undefined },
    );
    expect(read.jobs.map((job) => job.listing)).toEqual(
      POSTHOG.jobs.map((job) => ashbyJobListing(job, '')),
    );
    expect(read.listedIds).not.toContain('hidden');
  });

  it('reads a 404 as a missing board', async () => {
    const { clients, ashby } = setup();
    clients.ashby.get.mockRejectedValue(notFound());

    await expect(
      ashby.readBoard(board('nope'), new Map()),
    ).resolves.toMatchObject({ status: 'missing' });
  });

  it('lets a throttle through to the refresher', async () => {
    const { clients, ashby } = setup();
    const throttle = new JobProviderError('ashby', 'rate_limited', 'slow');
    clients.ashby.get.mockRejectedValue(throttle);

    await expect(ashby.readBoard(board('posthog'), new Map())).rejects.toBe(
      throttle,
    );
  });
});
