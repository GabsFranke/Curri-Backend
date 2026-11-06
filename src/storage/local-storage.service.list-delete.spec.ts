import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { LocalStorageService } from './local-storage.service';

/**
 * Account deletion lists files under a prefix and deletes each by the path
 * `getPathFromUrl` gives back for its URL: this must round-trip for every
 * prefix it cleans.
 */
describe('LocalStorageService listFiles then delete', () => {
  let dir: string;
  let service: LocalStorageService;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'curri-storage-'));
    const config = {
      get: (key: string, fallback?: string) =>
        key === 'LOCAL_STORAGE_PATH' ? dir : fallback,
    };
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    service = new LocalStorageService(config as never, logger as never);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it.each([
    ['users/auth0_u1/', 'users/auth0_u1/photos/a.jpg'],
    ['thumbnails/auth0_u1/', 'thumbnails/auth0_u1/cvs/cv-1-abc.webp'],
    [
      'chat-attachments/auth0_u1/',
      'chat-attachments/auth0_u1/s1/m1/resume.pdf',
    ],
  ])('deletes every file listed under %s', async (prefix, key) => {
    await service.upload(Buffer.from('x'), key, 'application/octet-stream');
    await service.upload(
      Buffer.from('keep'),
      'users/auth0_other/photos/b.jpg',
      'image/jpeg',
    );

    const urls = await service.listFiles(prefix);
    expect(urls).toHaveLength(1);
    for (const url of urls) {
      await service.delete(service.getPathFromUrl(url));
    }

    expect(await service.listFiles(prefix)).toEqual([]);
    expect(await service.listFiles('users/auth0_other/')).toHaveLength(1);
  });
});
