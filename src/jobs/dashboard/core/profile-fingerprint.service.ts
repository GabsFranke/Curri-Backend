import { Injectable } from '@nestjs/common';
import { ProfileItemStatus } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { profileFingerprint } from '../../shared/matching/profile-input';

/**
 * Fingerprint of the profile content a match score depends on (D13), stored
 * with each score; a score whose fingerprint differs from the current one is
 * outdated for the reason `profile`.
 *
 * Every section counts, as the match judge reads them all: this is the
 * fingerprint each score stores ({@link profileFingerprint} of the items the
 * judge read), so a score made from the current profile is not outdated.
 * ACTIVE profile versions are never edited in place (every edit supersedes
 * or archives the row), so the set of ACTIVE version ids changes exactly
 * when that content changes.
 */
@Injectable()
export class ProfileFingerprintService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * {@link profileFingerprint} of the ids of the user's ACTIVE profile
   * versions of every section. One indexed query; independent of row order.
   */
  async compute(userId: string): Promise<string> {
    const rows = await this.prisma.profileItemVersion.findMany({
      where: { auth0_user_id: userId, status: ProfileItemStatus.ACTIVE },
      select: { id: true },
    });
    return profileFingerprint(rows.map((row) => row.id));
  }
}
