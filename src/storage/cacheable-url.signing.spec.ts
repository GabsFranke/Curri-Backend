/**
 * Real signing (no network): a throwaway service-account key for GCS and a
 * made-up account key for Azure. Two services, as two instances would be, sign
 * the same file half an hour apart and must give the same URL.
 */
import { ConfigService } from '@nestjs/config';
import { AzureStorageService } from './azure-storage.service';
import { GcsStorageService } from './gcs-storage.service';

jest.mock('@google-cloud/storage', () => {
  const actual = jest.requireActual<typeof import('@google-cloud/storage')>(
    '@google-cloud/storage',
  );
  const { generateKeyPairSync } =
    jest.requireActual<typeof import('crypto')>('crypto');
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return {
    ...actual,
    Storage: jest.fn(
      () =>
        new actual.Storage({
          projectId: 'test',
          credentials: {
            client_email: 'signer@test.iam.gserviceaccount.com',
            private_key: privateKey,
          },
        }),
    ),
  };
});

const HOUR = 60 * 60 * 1000;
const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() } as never;
const config = (values: Record<string, string>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

/** The current hour (real clock: the signers check expiry against it). */
const hourStart = Math.floor(Date.now() / HOUR) * HOUR;
const at = (minutes: number) =>
  jest.spyOn(Date, 'now').mockReturnValue(hourStart + minutes * 60 * 1000);

afterEach(() => jest.restoreAllMocks());

describe('cacheable URLs signed for real', () => {
  it('GCS: two instances give the same V4 URL all hour, dated the start of the hour', async () => {
    const gcs = () =>
      new GcsStorageService(
        config({ STORAGE_PROVIDER: 'gcs', GCS_BUCKET_NAME: 'bucket' }),
        logger,
      );
    const key =
      'https://storage.googleapis.com/bucket/thumbnails/u/cvs/cv-1-x.webp';

    at(5);
    const first = await gcs().getCacheableUrl(key);
    at(35);
    const second = await gcs().getCacheableUrl(key);

    expect(second).toBe(first);
    const params = new URL(first).searchParams;
    expect(params.get('X-Goog-Date')).toBe(
      new Date(hourStart).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z',
    );
    expect(params.get('X-Goog-Expires')).toBe(String(2 * 60 * 60));
    // Inline: no download disposition on an image.
    expect(params.get('response-content-disposition')).toBeNull();
  });

  it('Azure: two instances give the same SAS URL all hour, starting at the hour', async () => {
    const azure = () =>
      new AzureStorageService(
        config({
          STORAGE_PROVIDER: 'azure',
          AZURE_STORAGE_CONTAINER_NAME: 'container',
          AZURE_STORAGE_ACCOUNT_NAME: 'account',
          AZURE_STORAGE_ACCOUNT_KEY: Buffer.from(
            'a made-up account key',
          ).toString('base64'),
        }),
        logger,
      );
    const key =
      'https://account.blob.core.windows.net/container/thumbnails/u/cvs/cv-1-x.webp';

    at(5);
    const first = await azure().getCacheableUrl(key);
    at(35);
    const second = await azure().getCacheableUrl(key);

    expect(second).toBe(first);
    const params = new URL(first).searchParams;
    expect(new Date(params.get('st') as string).getTime()).toBe(hourStart);
    expect(new Date(params.get('se') as string).getTime()).toBe(
      hourStart + 2 * HOUR,
    );
    expect(params.get('rscd')).toBeNull();
  });
});
