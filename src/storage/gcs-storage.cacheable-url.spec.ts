import { ConfigService } from '@nestjs/config';
import { GcsStorageService } from './gcs-storage.service';

const getSignedUrl = jest.fn();
const file = jest.fn(() => ({ getSignedUrl }));

jest.mock('@google-cloud/storage', () => ({
  Storage: jest.fn().mockImplementation(() => ({
    bucket: () => ({ file }),
  })),
}));

describe('GcsStorageService.getCacheableUrl', () => {
  const HOUR = 60 * 60 * 1000;
  const hourStart = Date.UTC(2026, 9, 20, 14);
  let service: GcsStorageService;

  beforeEach(() => {
    jest.useFakeTimers({ now: hourStart + 10 * 60 * 1000 });
    getSignedUrl.mockReset().mockResolvedValue(['https://signed.example/one']);
    file.mockClear();
    const config = {
      get: (key: string) =>
        ({ STORAGE_PROVIDER: 'gcs', GCS_BUCKET_NAME: 'bucket' })[key],
    } as unknown as ConfigService;
    service = new GcsStorageService(config, {
      log: jest.fn(),
      error: jest.fn(),
      warn: jest.fn(),
    } as never);
  });

  afterEach(() => jest.useRealTimers());

  it('signs an inline read URL from the start of the hour, valid for two hours', async () => {
    const url = await service.getCacheableUrl(
      'https://storage.googleapis.com/bucket/thumbnails/u/cvs/cv-1-x.webp',
    );

    expect(url).toBe('https://signed.example/one');
    expect(file).toHaveBeenCalledWith('thumbnails/u/cvs/cv-1-x.webp');
    expect(getSignedUrl).toHaveBeenCalledWith({
      version: 'v4',
      action: 'read',
      accessibleAt: hourStart,
      expires: hourStart + 2 * HOUR,
    });
  });

  it('gives the same URL all hour without signing again, and a new one the next hour', async () => {
    const key = 'thumbnails/u/cvs/cv-1-x.webp';
    await service.getCacheableUrl(key);
    jest.setSystemTime(hourStart + 50 * 60 * 1000);
    await service.getCacheableUrl(key);
    expect(getSignedUrl).toHaveBeenCalledTimes(1);

    jest.setSystemTime(hourStart + HOUR + 1);
    getSignedUrl.mockResolvedValue(['https://signed.example/two']);
    expect(await service.getCacheableUrl(key)).toBe(
      'https://signed.example/two',
    );
    expect(getSignedUrl).toHaveBeenLastCalledWith(
      expect.objectContaining({ accessibleAt: hourStart + HOUR }),
    );
  });

  it('returns local paths and URLs on other hosts as they are', async () => {
    expect(await service.getCacheableUrl('/uploads/thumbnails/a.webp')).toBe(
      '/uploads/thumbnails/a.webp',
    );
    expect(await service.getCacheableUrl('https://cdn.example/a.webp')).toBe(
      'https://cdn.example/a.webp',
    );
    expect(getSignedUrl).not.toHaveBeenCalled();
  });
});
