import { ProviderHttpClient } from '../../providers/http/provider-http-client';
import {
  BOARD_INDEX_MIN_INTERVAL_MS,
  BOARD_INDEX_USER_AGENT,
  BOARD_REQUEST_TIMEOUT_MS,
  createBoardIndexClients,
} from './board-index-clients';

jest.mock('../../providers/http/provider-http-client', () => ({
  ProviderHttpClient: jest.fn().mockImplementation(() => ({ get: jest.fn() })),
}));
jest.mock('../../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({})),
}));

type Config = ConstructorParameters<typeof ProviderHttpClient>[0];

describe('createBoardIndexClients', () => {
  it("builds the job's own clients: 1 s apart, its User-Agent, long timeouts, patient throttles", () => {
    createBoardIndexClients();

    const configs = (ProviderHttpClient as unknown as jest.Mock).mock.calls.map(
      ([config]) => config as Config,
    );
    expect(configs.map((config) => config.baseURL)).toEqual([
      'https://boards-api.greenhouse.io',
      'https://api.lever.co',
      'https://api.eu.lever.co',
      'https://api.ashbyhq.com',
      'https://api.smartrecruiters.com',
    ]);
    for (const config of configs) {
      expect(config).toMatchObject({
        minIntervalMs: BOARD_INDEX_MIN_INTERVAL_MS,
        userAgent: BOARD_INDEX_USER_AGENT,
        timeoutMs: BOARD_REQUEST_TIMEOUT_MS,
        maxRetries: 2,
        retryDelayMs: 5_000,
        maxThrottleWaitMs: 300_000,
        maxThrottleRetries: 3,
        expectedStatuses: [404],
      });
    }
    expect(BOARD_INDEX_MIN_INTERVAL_MS).toBe(1_000);
    expect(BOARD_INDEX_USER_AGENT).toBe(
      'Curri-BoardIndex/1.0 (+https://curri-ai.com)',
    );
  });

  it('counts each response and its bytes per site, both Lever hosts as one', () => {
    const clients = createBoardIndexClients();
    const configs = (ProviderHttpClient as unknown as jest.Mock).mock.calls
      .slice(-5)
      .map(([config]) => config as Config);

    configs[0].onResponse?.(1_000);
    configs[1].onResponse?.(10);
    configs[2].onResponse?.(20);

    expect(clients.usage).toEqual({
      greenhouse: { requests: 1, bytes: 1_000 },
      lever: { requests: 2, bytes: 30 },
      ashby: { requests: 0, bytes: 0 },
      smartrecruiters: { requests: 0, bytes: 0 },
    });
  });
});
