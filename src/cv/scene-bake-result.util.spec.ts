import {
  MAX_BAKED_BYTES,
  MAX_RESULT_CHARS,
  parseSceneResult,
  resultTooLargeMessage,
} from './scene-bake-result.util';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const spot = (as = 'img', width = 120, height = 80) => ({ as, width, height });
const text = (value: unknown) => JSON.stringify(value);
const good = () => ({
  images: { hero: PNG, 'bg-2': JPEG },
  spots: { hero: spot(), 'bg-2': spot('background', 64, 64) },
});

describe('parseSceneResult', () => {
  it('returns the spots of a good result', () => {
    expect(parseSceneResult(text(good()), 1)).toEqual({
      hero: { url: PNG, as: 'img', width: 120, height: 80 },
      'bg-2': { url: JPEG, as: 'background', width: 64, height: 64 },
    });
  });

  it('rejects a name outside a-z, 0-9 and -', () => {
    const r = { images: { Hero: PNG }, spots: { Hero: spot() } };

    expect(() => parseSceneResult(text(r), 1)).toThrow(/spot name "Hero"/);
  });

  it('rejects more than 4 spots, and none', () => {
    const names = ['a', 'b', 'c', 'd', 'e'];
    const r = {
      images: Object.fromEntries(names.map((n) => [n, PNG])),
      spots: Object.fromEntries(names.map((n) => [n, spot()])),
    };

    expect(() => parseSceneResult(text(r), 1)).toThrow(/5 spots/);
    expect(() => parseSceneResult(text({ images: {}, spots: {} }), 1)).toThrow(
      /0 spots/,
    );
  });

  it('rejects a url that breaks out of an attribute', () => {
    const url = 'data:image/png;base64,AAAA" onerror="alert(1)';
    const r = { ...good(), images: { hero: url, 'bg-2': JPEG } };

    expect(() => parseSceneResult(text(r), 1)).toThrow(/"hero" is not a PNG/);
  });

  it('rejects a url that is not base64 PNG or JPEG', () => {
    for (const url of [
      'https://evil.test/x.png',
      'data:image/svg+xml;base64,AAAA',
      'data:image/png;base64,AA==AA',
      'data:image/png;base64,',
      `${PNG}\n`,
    ]) {
      const r = { ...good(), images: { hero: url, 'bg-2': JPEG } };

      expect(() => parseSceneResult(text(r), 1)).toThrow(/not a PNG or JPEG/);
    }
  });

  it('rejects an as that is not img or background', () => {
    const r = { ...good(), spots: { hero: spot('video'), 'bg-2': spot() } };

    expect(() => parseSceneResult(text(r), 1)).toThrow(/as must be img/);
  });

  it('rejects a size outside 16 to ceil(2400 * scale), or not whole', () => {
    for (const [w, h, scale] of [
      [15, 80, 1],
      [120, 2401, 1],
      [120.5, 80, 1],
      [1300, 80, 0.5],
    ]) {
      const r = {
        ...good(),
        spots: { hero: spot('img', w, h), 'bg-2': spot() },
      };

      expect(() => parseSceneResult(text(r), scale)).toThrow(/whole numbers/);
    }
    const edge = {
      ...good(),
      spots: { hero: spot('img', 1200, 16), 'bg-2': spot() },
    };
    expect(() => parseSceneResult(text(edge), 0.5)).not.toThrow();
  });

  it('rejects pictures and spots with different names', () => {
    const r = { ...good(), spots: { hero: spot(), other: spot() } };

    expect(() => parseSceneResult(text(r), 1)).toThrow(/same names/);
  });

  it('rejects a total over MAX_BAKED_BYTES, naming each spot', () => {
    const big = `data:image/png;base64,${'A'.repeat(MAX_BAKED_BYTES / 2)}`;
    const r = { images: { a: big, b: big }, spots: { a: spot(), b: spot() } };

    expect(() => parseSceneResult(text(r), 1)).toThrow(
      /too large: 901 KB in total.*jpeg/,
    );
    expect(() => parseSceneResult(text(r), 1)).toThrow(/a 451 KB, b 451 KB/);
  });

  it('turns an error from the page into the message, cut to 1000 characters', () => {
    expect(() => parseSceneResult(text({ error: 'bad draw' }), 1)).toThrow(
      'bad draw',
    );
    try {
      parseSceneResult(text({ error: 'x'.repeat(5000) }), 1);
    } catch (e) {
      expect((e as Error).message).toHaveLength(1000);
    }
  });

  it('rejects text that is not a result', () => {
    expect(() => parseSceneResult('{nope', 1)).toThrow(/not valid JSON/);
    expect(() => parseSceneResult('[]', 1)).toThrow(/not an object/);
    expect(() => parseSceneResult(text({ images: {} }), 1)).toThrow(/missing/);
  });
});

describe('resultTooLargeMessage', () => {
  it('says the size and the limit on the first line', () => {
    expect(resultTooLargeMessage(5_000_000).split('\n')[0]).toMatch(
      /too large: about 4883 KB.*900 KB/,
    );
    expect(MAX_RESULT_CHARS).toBeGreaterThan(MAX_BAKED_BYTES);
  });
});
