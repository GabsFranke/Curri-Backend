import type { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import { SceneBakeService } from './scene-bake.service';

const configService = {
  get: (key: string) => process.env[key],
} as unknown as ConfigService;

const SMOKE_SCENE = `export default {
  hero: {
    width: 120,
    height: 80,
    draw({ THREE, colors, width, height }) {
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
      camera.position.set(0, 0, 6);
      scene.add(new THREE.AmbientLight(0xffffff, 0.5));
      const light = new THREE.DirectionalLight(0xffffff, 2);
      light.position.set(3, 4, 5);
      scene.add(light);
      const mesh = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1.8, 0),
        new THREE.MeshStandardMaterial({ color: colors.accent || '#3b82f6', flatShading: true }),
      );
      mesh.rotation.set(0.4, 0.6, 0);
      scene.add(mesh);
      return { scene, camera };
    },
  },
};`;

const VARIABLES = { colors: { accent: '#e11d48' } };

type Launched = { newPage: () => unknown };

describe('SceneBakeService (real Chrome)', () => {
  let service: SceneBakeService;
  const browserOf = () => (service as unknown as { browser: Launched }).browser;

  beforeAll(() => {
    service = new SceneBakeService(configService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await service.onModuleDestroy();
  });

  it('bakes a spot to a PNG of the asked size, then serves the same input from its cache', async () => {
    const images = await service.bake(SMOKE_SCENE, VARIABLES);

    expect(Object.keys(images)).toEqual(['hero']);
    expect(images.hero.as).toBe('img');
    expect(images.hero.url.startsWith('data:image/png;base64,')).toBe(true);
    const meta = await sharp(
      Buffer.from(images.hero.url.split(',')[1], 'base64'),
    ).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['png', 120, 80]);

    const newPage = jest.spyOn(browserOf(), 'newPage');
    const again = await service.bake(SMOKE_SCENE, VARIABLES);

    expect(newPage).not.toHaveBeenCalled();
    expect(again).toBe(images);
  });

  it('bakes again when the style variables change', async () => {
    const newPage = jest.spyOn(browserOf(), 'newPage');

    await service.bake(SMOKE_SCENE, { colors: { accent: '#00ff00' } });

    expect(newPage).toHaveBeenCalledTimes(1);
  });

  it('bakes a jpeg spot as a background, and hands draw the whole style variables', async () => {
    const scene = `export default {
  bg: {
    width: 90,
    height: 60,
    format: 'jpeg',
    as: 'background',
    draw({ THREE, colors, variables, width, height }) {
      if (variables.custom !== 7 || colors !== variables.colors) throw new Error('draw got wrong variables');
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(colors.accent);
      return { scene, camera: new THREE.PerspectiveCamera(40, width / height) };
    },
  },
};`;

    const images = await service.bake(scene, { ...VARIABLES, custom: 7 });

    expect(images.bg.as).toBe('background');
    expect(images.bg.url.startsWith('data:image/jpeg;base64,')).toBe(true);
    const meta = await sharp(
      Buffer.from(images.bg.url.split(',')[1], 'base64'),
    ).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 90, 60]);
  });

  it('rejects a format that is not png or jpeg', async () => {
    const scene = `export default { hero: { width: 64, height: 64, format: 'gif', draw: () => ({}) } };`;

    await expect(service.bake(scene, VARIABLES)).rejects.toThrow(
      /format must be png or jpeg/,
    );
  });

  it('rejects an as that is not img or background', async () => {
    const scene = `export default { hero: { width: 64, height: 64, as: 'video', draw: () => ({}) } };`;

    await expect(service.bake(scene, VARIABLES)).rejects.toThrow(
      /as must be img or background/,
    );
  });

  it('draws each spot at its declared size times scale, and tells draw the scale', async () => {
    const scene = `export default { hero: { width: 120, height: 80, draw({ THREE, width, height, scale }) {
      if (scale !== 0.5 || width !== 60 || height !== 40) throw new Error('draw got ' + width + 'x' + height + ' at ' + scale);
      const scene = new THREE.Scene();
      return { scene, camera: new THREE.PerspectiveCamera(40, width / height) };
    } } };`;

    const images = await service.bake(scene, VARIABLES, { scale: 0.5 });

    const meta = await sharp(
      Buffer.from(images.hero.url.split(',')[1], 'base64'),
    ).metadata();
    expect([meta.width, meta.height]).toEqual([60, 40]);
  });

  it('keeps a size of at least 16 pixels when scaled down', async () => {
    const scene = `export default { hero: { width: 20, height: 20, draw({ THREE, width, height }) {
      return { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(40, width / height) };
    } } };`;

    const images = await service.bake(scene, VARIABLES, { scale: 0.1 });

    const meta = await sharp(
      Buffer.from(images.hero.url.split(',')[1], 'base64'),
    ).metadata();
    expect([meta.width, meta.height]).toEqual([16, 16]);
  });

  it('bakes the same scene at another scale again', async () => {
    const newPage = jest.spyOn(browserOf(), 'newPage');

    await service.bake(SMOKE_SCENE, VARIABLES, { scale: 0.75 });
    await service.bake(SMOKE_SCENE, VARIABLES, { scale: 0.75 });

    expect(newPage).toHaveBeenCalledTimes(1);
  });

  it('runs queued bakes one at a time, in the order they came', async () => {
    type Counted = { close: () => Promise<void> };
    const browser = browserOf() as unknown as {
      newPage: () => Promise<Counted>;
    };
    const original = browser.newPage.bind(browser) as () => Promise<Counted>;
    let open = 0;
    let most = 0;
    jest.spyOn(browser, 'newPage').mockImplementation(async () => {
      const page = await original();
      open += 1;
      most = Math.max(most, open);
      const close = page.close.bind(page) as () => Promise<void>;
      page.close = async () => {
        open -= 1;
        await close();
      };
      return page;
    });
    const done: number[] = [];
    const scenes = [1, 2, 3].map((n) =>
      SMOKE_SCENE.replace('120', String(100 + n)),
    );

    await Promise.all(
      scenes.map((scene, i) =>
        service.bake(scene, VARIABLES).then(() => done.push(i)),
      ),
    );

    expect(most).toBe(1);
    expect(done).toEqual([0, 1, 2]);
  });

  it('counts the draw limit from when a bake starts, not from when it queued', async () => {
    const hang = `export default { hero: { width: 64, height: 64, draw: () => new Promise(() => {}) } };`;
    const started = Date.now();
    const first = service.bake(hang, { colors: { a: 1 } });
    const second = service.bake(SMOKE_SCENE, { colors: { a: 2 } });

    await expect(first).rejects.toThrow();
    const afterFirst = Date.now() - started;
    await expect(second).resolves.toBeDefined();

    // The second one waited for the first to time out and still drew
    expect(afterFirst).toBeGreaterThan(14000);
  }, 60000);

  it('rejects a draw that never resolves, in about 15 seconds', async () => {
    const scene = `export default { hero: { width: 64, height: 64, draw: () => new Promise(() => {}) } };`;
    const started = Date.now();

    await expect(service.bake(scene, VARIABLES)).rejects.toThrow();

    expect(Date.now() - started).toBeLessThan(18000);
  });

  it('rejects a scene that imports from the network', async () => {
    const scene = `import 'https://example.com/x.js';
export default { hero: { width: 64, height: 64, draw: () => ({}) } };`;

    await expect(service.bake(scene, VARIABLES)).rejects.toThrow();
  });

  it('does not keep a failure in the cache', async () => {
    const scene = `export default { hero: { width: 5, height: 64, draw: () => ({}) } };`;

    await expect(service.bake(scene, VARIABLES)).rejects.toThrow(
      /whole numbers/,
    );
    await expect(service.bake(scene, VARIABLES)).rejects.toThrow(
      /whole numbers/,
    );
  });
});
