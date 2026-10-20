import { CacheableUrlMemo, cacheableUrlWindow } from './cacheable-url.util';

describe('cacheable-url.util', () => {
  const HOUR = 60 * 60 * 1000;
  const hourStart = Date.UTC(2026, 9, 20, 14);

  it('signs from the start of the current hour for two hours', () => {
    expect(cacheableUrlWindow(hourStart + 25 * 60 * 1000)).toEqual({
      startsAt: hourStart,
      expiresAt: hourStart + 2 * HOUR,
    });
    // At the last moment of the hour there is still more than an hour left.
    expect(
      cacheableUrlWindow(hourStart + HOUR - 1).expiresAt -
        (hourStart + HOUR - 1),
    ).toBeGreaterThan(HOUR);
    expect(cacheableUrlWindow(hourStart + HOUR).startsAt).toBe(
      hourStart + HOUR,
    );
  });

  it('remembers URLs within the hour and forgets them when it changes', () => {
    const memo = new CacheableUrlMemo();
    memo.set('a.webp', hourStart, 'url-a');

    expect(memo.get('a.webp', hourStart)).toBe('url-a');
    expect(memo.get('a.webp', hourStart + HOUR)).toBeUndefined();
  });

  it('starts over once it holds its maximum', () => {
    const memo = new CacheableUrlMemo(2);
    memo.set('a', hourStart, '1');
    memo.set('b', hourStart, '2');
    memo.set('c', hourStart, '3');

    expect(memo.get('a', hourStart)).toBeUndefined();
    expect(memo.get('c', hourStart)).toBe('3');
  });
});
