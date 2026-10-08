import { createHash } from 'crypto';
import { Injectable } from '@nestjs/common';
import { ProfileItemStatus, SectionType } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';

/**
 * The profile sections the matcher reads (`MatchingService.buildUserProfile`).
 * ABOUT_ME is left out so that bio edits do not mark every score outdated.
 */
const FINGERPRINT_SECTIONS: SectionType[] = [
  SectionType.SKILLS,
  SectionType.EXPERIENCE,
];

/**
 * Fingerprint of the profile content a match score depends on (D13), stored
 * with each score; a score whose fingerprint differs from the current one is
 * reported as outdated.
 *
 * ACTIVE profile versions are never edited in place (every edit supersedes
 * or archives the row), so the set of ACTIVE version ids changes exactly
 * when that content changes.
 */
@Injectable()
export class ProfileFingerprintService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * `sha256` of the sorted ids of the user's ACTIVE SKILLS and EXPERIENCE
   * versions, first 32 hex chars. One indexed query; independent of row
   * order.
   */
  async compute(userId: string): Promise<string> {
    const rows = await this.prisma.profileItemVersion.findMany({
      where: {
        auth0_user_id: userId,
        status: ProfileItemStatus.ACTIVE,
        section_type: { in: FINGERPRINT_SECTIONS },
      },
      select: { id: true },
    });
    const ids = rows.map((row) => row.id).sort();
    return createHash('sha256')
      .update(ids.join('\n'))
      .digest('hex')
      .slice(0, 32);
  }
}
