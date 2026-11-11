import type { ConfigService } from '@nestjs/config';

const launch = jest.fn();
jest.mock('puppeteer', () => ({
  launch: (options: unknown) => launch(options) as unknown,
}));

const readChromeMemoryMb = jest.fn();
jest.mock('./chrome-memory.util', () => ({
  readChromeMemoryMb: (groups: number[]) =>
    readChromeMemoryMb(groups) as unknown,
}));

import {
  BAKE_CHROME_LIMIT_MB,
  MAX_WAITING_BAKES,
  MAX_WAITING_UNTRUSTED_BAKES,
  SceneBakeService,
  UNTRUSTED_DRAW_LIMIT_MS,
} from './scene-bake.service';

const serviceWith = (env: Record<string, string | undefined>) =>
  new SceneBakeService({
    get: (key: string) => env[key],
  } as unknown as ConfigService);

const launchArgs = async (service: SceneBakeService): Promise<string[]> => {
  launch.mockResolvedValue({
    on: jest.fn(),
    connected: true,
    close: jest.fn(),
  });
  await (service as unknown as { getBrowser(): Promise<unknown> }).getBrowser();
  return (launch.mock.calls[0] as [{ args: string[] }])[0].args;
};

describe('SceneBakeService Chrome arguments', () => {
  beforeEach(() => launch.mockReset());

  it('keeps the sandbox on by default', async () => {
    const args = await launchArgs(serviceWith({}));

    expect(args).not.toContain('--no-sandbox');
    expect(args).toContain('--use-angle=swiftshader');
  });

  it('keeps the sandbox on when the flag is anything but true', async () => {
    const args = await launchArgs(
      serviceWith({ SCENE_BAKE_NO_SANDBOX: 'false' }),
    );

    expect(args).not.toContain('--no-sandbox');
  });

  it('adds --no-sandbox when SCENE_BAKE_NO_SANDBOX is true', async () => {
    const args = await launchArgs(
      serviceWith({ SCENE_BAKE_NO_SANDBOX: 'true' }),
    );

    expect(args).toContain('--no-sandbox');
  });
});

describe('SceneBakeService untrusted scenes', () => {
  beforeEach(() => launch.mockReset());

  it('refuses an untrusted scene when Chrome has no sandbox, before any launch', async () => {
    const service = serviceWith({ SCENE_BAKE_NO_SANDBOX: 'true' });
    const run = jest.spyOn(service as never, 'run');

    await expect(
      service.bake('export default {}', {}, { untrusted: true }),
    ).rejects.toThrow(
      /written for a user's template.*SCENE_BAKE_NO_SANDBOX=true.*not run/,
    );

    expect(launch).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('gives an untrusted bake 20 seconds and a trusted bake 30', async () => {
    const service = serviceWith({});
    const run = jest
      .spyOn(service as never, 'run' as never)
      .mockResolvedValue({} as never);

    await service.bake('a', {}, { untrusted: true });
    await service.bake('b', {});

    const limits = run.mock.calls.map((call) => (call as unknown[])[3]);
    expect(limits).toEqual([UNTRUSTED_DRAW_LIMIT_MS, 30_000]);
    expect(UNTRUSTED_DRAW_LIMIT_MS).toBe(20_000);
  });

  it('serves an untrusted bake from the cache of a trusted one', async () => {
    const service = serviceWith({ SCENE_BAKE_NO_SANDBOX: 'false' });
    const run = jest
      .spyOn(service as never, 'run' as never)
      .mockResolvedValue({ hero: {} } as never);

    const first = await service.bake('a', {});
    const second = await service.bake('a', {}, { untrusted: true });

    expect(second).toBe(first);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('SceneBakeService backlog', () => {
  /** A service whose bakes never finish, so every accepted one stays waiting. */
  const stuck = () => {
    const service = serviceWith({});
    jest
      .spyOn(service as never, 'run' as never)
      .mockReturnValue(new Promise(() => undefined) as never);
    return service;
  };
  const busy = /busy: too many pictures are waiting/;

  it('refuses an untrusted bake past the untrusted backlog, while trusted ones still queue', async () => {
    const service = stuck();
    for (let i = 0; i < MAX_WAITING_UNTRUSTED_BAKES; i++) {
      void service.bake(`u${i}`, {}, { untrusted: true });
    }

    await expect(
      service.bake('one more', {}, { untrusted: true }),
    ).rejects.toThrow(busy);
    void service.bake('seed', {});
  });

  it('refuses any bake past the whole backlog, but serves a cached one', async () => {
    const service = stuck();
    for (let i = 0; i < MAX_WAITING_BAKES; i++) {
      void service.bake(`t${i}`, {});
    }

    await expect(service.bake('one more', {})).rejects.toThrow(busy);
    // Already accepted: the same promise, not a refusal
    expect(service.bake('t0', {})).toBeInstanceOf(Promise);
  });

  it('takes bakes again once the backlog drains', async () => {
    const service = serviceWith({});
    let finish!: () => void;
    jest.spyOn(service as never, 'run' as never).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({});
        }) as never,
    );
    const first = service.bake('u0', {}, { untrusted: true });
    for (let i = 1; i < MAX_WAITING_UNTRUSTED_BAKES; i++) {
      void service
        .bake(`u${i}`, {}, { untrusted: true })
        .catch(() => undefined);
    }
    await expect(
      service.bake('later', {}, { untrusted: true }),
    ).rejects.toThrow(busy);

    finish();
    await first;

    // One slot is free again
    const again = service.bake('later', {}, { untrusted: true });
    again.catch(() => undefined);
    await Promise.resolve();
    expect(again).toBeInstanceOf(Promise);
  });
});

describe('SceneBakeService memory watch', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    readChromeMemoryMb.mockReset();
  });
  afterEach(() => jest.useRealTimers());

  type Watch = {
    watchMemory(
      browser: unknown,
      onOver: (mb: number) => void,
    ): NodeJS.Timeout | undefined;
  };
  const browserWithPid = (pid: number | undefined) => ({
    process: () => (pid ? { pid } : null),
  });

  it('calls back once when the Chrome process group goes over the limit', () => {
    const service = serviceWith({}) as unknown as Watch;
    const onOver = jest.fn();
    readChromeMemoryMb
      .mockReturnValueOnce(new Map([[42, 400]]))
      .mockReturnValue(new Map([[42, BAKE_CHROME_LIMIT_MB + 100]]));

    service.watchMemory(browserWithPid(42), onOver);
    jest.advanceTimersByTime(250);
    expect(onOver).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);

    expect(onOver).toHaveBeenCalledTimes(1);
    expect(onOver).toHaveBeenCalledWith(BAKE_CHROME_LIMIT_MB + 100);
    expect(readChromeMemoryMb).toHaveBeenCalledWith([42]);
  });

  it('stops watching where /proc cannot be read', () => {
    const service = serviceWith({}) as unknown as Watch;
    const onOver = jest.fn();
    readChromeMemoryMb.mockReturnValue(null);

    service.watchMemory(browserWithPid(42), onOver);
    jest.advanceTimersByTime(2000);

    expect(readChromeMemoryMb).toHaveBeenCalledTimes(1);
    expect(onOver).not.toHaveBeenCalled();
  });

  it('watches nothing without a Chrome process', () => {
    const service = serviceWith({}) as unknown as Watch;

    expect(service.watchMemory(browserWithPid(undefined), jest.fn())).toBe(
      undefined,
    );
  });
});
