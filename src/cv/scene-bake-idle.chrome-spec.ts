import type { ConfigService } from '@nestjs/config';
import { SceneBakeService } from './scene-bake.service';

const IDLE_MS = 300;

const configService = {
  get: (key: string) =>
    key === 'SCENE_BAKE_IDLE_MS' ? String(IDLE_MS) : process.env[key],
} as unknown as ConfigService;

/** A scene whose picture differs by n, so each one is a bake of its own. */
const scene = (n: number) => `export default {
  hero: {
    width: ${100 + n},
    height: 80,
    draw({ THREE, width, height }) {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#336699');
      return { scene, camera: new THREE.PerspectiveCamera(40, width / height) };
    },
  },
};`;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Closable = { connected: boolean; close: () => Promise<void> };

describe('SceneBakeService closes its Chrome when idle (real Chrome)', () => {
  let service: SceneBakeService;
  const browserOf = () =>
    (service as unknown as { browser: Closable | null }).browser;

  beforeAll(() => {
    service = new SceneBakeService(configService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await service.onModuleDestroy();
  });

  it('closes the browser after the idle time, and the next bake relaunches it', async () => {
    await service.bake(scene(1), {});
    const first = browserOf();
    expect(first?.connected).toBe(true);

    await wait(IDLE_MS * 3);

    expect(browserOf()).toBeNull();
    expect(first?.connected).toBe(false);

    const images = await service.bake(scene(2), {});
    const second = browserOf();

    expect(Object.keys(images)).toEqual(['hero']);
    expect(second).not.toBe(first);
    expect(second?.connected).toBe(true);
  });

  it('keeps the browser open for a bake queued just before the idle time ends', async () => {
    await service.bake(scene(3), {});
    const browser = browserOf() as Closable;
    const close = jest.spyOn(browser, 'close');

    await wait(IDLE_MS - 100);
    // Two bakes, the second waiting behind the first, across the moment the idle would have fired
    await Promise.all([service.bake(scene(4), {}), service.bake(scene(5), {})]);

    expect(close).not.toHaveBeenCalled();
    expect(browser.connected).toBe(true);

    // With nothing left to do it closes after the idle time
    await wait(IDLE_MS * 3);

    expect(close).toHaveBeenCalledTimes(1);
    expect(browserOf()).toBeNull();
  });
});
