const HOUR_MS = 60 * 60 * 1000;

/**
 * The signing window of a cacheable URL: from the start of the current hour
 * (UTC) to two hours later, so the same URL comes back all hour and stays
 * valid for at least one more hour.
 */
export function cacheableUrlWindow(now: number = Date.now()): {
  startsAt: number;
  expiresAt: number;
} {
  const startsAt = Math.floor(now / HOUR_MS) * HOUR_MS;
  return { startsAt, expiresAt: startsAt + 2 * HOUR_MS };
}

/**
 * The URLs already signed in the current window, by file path: a list of
 * thumbnails signs each file once an hour instead of on every request.
 * Forgets everything when the hour changes, or when it grows past
 * `maxEntries`.
 */
export class CacheableUrlMemo {
  private windowStart = -1;
  private readonly urls = new Map<string, string>();

  constructor(private readonly maxEntries = 10_000) {}

  get(path: string, startsAt: number): string | undefined {
    this.roll(startsAt);
    return this.urls.get(path);
  }

  set(path: string, startsAt: number, url: string): void {
    this.roll(startsAt);
    if (this.urls.size >= this.maxEntries) this.urls.clear();
    this.urls.set(path, url);
  }

  private roll(startsAt: number): void {
    if (startsAt !== this.windowStart) {
      this.urls.clear();
      this.windowStart = startsAt;
    }
  }
}
