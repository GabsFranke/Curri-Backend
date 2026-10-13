import { createHash } from 'crypto';
import { ProfileItemStatus } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { readingFingerprint } from '../../shared/profile-reading/profile-reading.service';
import { ProfileFingerprintService } from './profile-fingerprint.service';

const USER = 'auth0|user-1';

describe('ProfileFingerprintService', () => {
  let prisma: { profileItemVersion: { findMany: jest.Mock } };
  let service: ProfileFingerprintService;

  beforeEach(() => {
    prisma = { profileItemVersion: { findMany: jest.fn() } };
    service = new ProfileFingerprintService(prisma as unknown as PrismaService);
  });

  function withIds(ids: string[]): void {
    prisma.profileItemVersion.findMany.mockResolvedValueOnce(
      ids.map((id) => ({ id })),
    );
  }

  it('reads the ACTIVE version ids of every section of the user, as the profile reading does', async () => {
    withIds([]);

    await service.compute(USER);

    expect(prisma.profileItemVersion.findMany).toHaveBeenCalledWith({
      where: { auth0_user_id: USER, status: ProfileItemStatus.ACTIVE },
      select: { id: true },
    });
  });

  it("is the reading fingerprint, so a score of the current profile's reading is not outdated", async () => {
    withIds(['v-about', 'v-skill', 'v-exp']);

    await expect(service.compute(USER)).resolves.toBe(
      readingFingerprint(['v-exp', 'v-skill', 'v-about']),
    );
  });

  it('is the first 32 hex chars of sha256 over the sorted ids', async () => {
    withIds(['v-b', 'v-a']);

    const expected = createHash('sha256')
      .update('v-a\nv-b')
      .digest('hex')
      .slice(0, 32);
    await expect(service.compute(USER)).resolves.toBe(expected);
  });

  it('does not depend on row order', async () => {
    withIds(['v-1', 'v-2', 'v-3']);
    withIds(['v-3', 'v-1', 'v-2']);

    const first = await service.compute(USER);
    const second = await service.compute(USER);

    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{32}$/);
  });

  it('changes when one ACTIVE version id changes (an edit supersedes the row)', async () => {
    withIds(['v-1', 'v-2']);
    withIds(['v-1', 'v-2b']);

    const before = await service.compute(USER);
    const after = await service.compute(USER);

    expect(after).not.toBe(before);
  });

  it('changes when a version is added or archived', async () => {
    withIds(['v-1']);
    withIds(['v-1', 'v-2']);
    withIds([]);

    const one = await service.compute(USER);
    const two = await service.compute(USER);
    const none = await service.compute(USER);

    expect(new Set([one, two, none]).size).toBe(3);
  });
});
