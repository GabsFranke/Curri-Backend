import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { BackgroundLeaseService } from './background-lease.service';
import { BoardRegistryService, type NewBoard } from './board-registry.service';
import { BOARD_HOSTS, BOARD_SITES, type BoardSite } from './board-sites';
import {
  boardDisplayName,
  boardRefFromUrl,
  boardSlugKey,
} from './board-url.util';

/**
 * How far before the last link scan the next one starts reading: it
 * catches postings committed late, and adding a board twice is harmless.
 */
export const LINK_SCAN_OVERLAP_MS = 60 * 60 * 1000;

/** What one site's link scan found ({@link BoardDiscoveryService.learnFromPostings}). */
export interface LinkScanResult {
  site: BoardSite;
  /** Postings read whose URL is on one of the site's board hosts. */
  postings: number;
  /** Boards new to the registry. */
  added: number;
  /** Retired boards set back to `pending`. */
  revived: number;
}

/** A stored posting whose URL may name a board. */
interface LinkRow {
  url: string;
  company: string;
  created_at: Date;
}

/** A Postgres regex matching http(s) URLs on the board hosts of `site`. */
function boardUrlPattern(site: BoardSite): string {
  const hosts = BOARD_HOSTS[site].map((host) => host.replace(/\./g, '\\.'));
  return `^https?://(${hosts.join('|')})/`;
}

/**
 * Finds company boards in the links of stored postings.
 *
 * Per site, the postings of other sources (`job_postings.source` differs
 * from the site) updated since the site's last scan
 * (`board_index_sites.link_scan_at`) minus {@link LINK_SCAN_OVERLAP_MS},
 * whose URL is on one of the site's board hosts, name boards: each new
 * one is added `pending` (origin `link`), named after the posting's
 * company (a `link` name, which replaces a name made from the slug), and
 * a retired one that a posting stored after its last read names comes
 * back to `pending`. The scan reads all of `job_postings` (no index on
 * `updated_at`); the table holds only what searches returned. It is not
 * part of the posting upsert, which is on every search's path.
 */
@Injectable()
export class BoardDiscoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lease: BackgroundLeaseService,
    private readonly registry: BoardRegistryService,
  ) {}

  /**
   * Scans the postings for board links, site by site. Each site's boards
   * and its new `link_scan_at` (`now`) are written in one guarded
   * transaction, so the cursor moves only with what it found.
   *
   * @throws BoardLeaseLostError when the lease was lost; the site's writes
   *   roll back
   */
  async learnFromPostings(now: Date = new Date()): Promise<LinkScanResult[]> {
    const results: LinkScanResult[] = [];
    for (const site of BOARD_SITES) {
      results.push(await this.scanSite(site, now));
    }
    return results;
  }

  private async scanSite(site: BoardSite, now: Date): Promise<LinkScanResult> {
    const [state] = await this.prisma.$queryRaw<
      Array<{ link_scan_at: Date | null }>
    >`
      SELECT link_scan_at FROM "user_content"."board_index_sites"
      WHERE site = ${site}
    `;
    const since = state?.link_scan_at
      ? new Date(state.link_scan_at.getTime() - LINK_SCAN_OVERLAP_MS)
      : null;
    // job_postings timestamps are UTC without a time zone.
    const rows = await this.prisma.$queryRaw<LinkRow[]>`
      SELECT url, company, created_at
      FROM "user_content"."job_postings"
      WHERE source <> ${site}
        AND url ~* ${boardUrlPattern(site)}
        ${since ? Prisma.sql`AND updated_at > ${since}::timestamptz AT TIME ZONE 'UTC'` : Prisma.empty}
      ORDER BY updated_at DESC, id
    `;

    // The most recently updated posting names a board; the newest one
    // stored decides whether a retired board comes back.
    const found = new Map<string, { board: NewBoard; foundAt: Date }>();
    for (const row of rows) {
      const ref = boardRefFromUrl(row.url);
      if (ref?.site !== site) {
        continue;
      }
      const key = boardSlugKey(ref.slug);
      const seen = found.get(key);
      if (seen) {
        if (row.created_at > seen.foundAt) {
          seen.foundAt = row.created_at;
        }
        continue;
      }
      const company = row.company.trim();
      found.set(key, {
        board: {
          slug: ref.slug,
          origin: 'link',
          companyName: company || boardDisplayName(ref.slug),
          companyNameSource: company ? 'link' : 'slug',
        },
        foundAt: row.created_at,
      });
    }

    return this.lease.guardedTransaction(async (tx) => {
      const added = await this.registry.addBoards(
        tx,
        site,
        [...found.values()].map((entry) => entry.board),
      );
      const revived = await this.registry.reviveRetired(
        tx,
        site,
        [...found.entries()].map(([slugKey, entry]) => ({
          slugKey,
          foundAt: entry.foundAt,
        })),
      );
      await tx.$executeRaw`
        INSERT INTO "user_content"."board_index_sites" (site, link_scan_at, updated_at)
        VALUES (${site}, ${now}::timestamptz, now() AT TIME ZONE 'UTC')
        ON CONFLICT (site) DO UPDATE SET
          link_scan_at = EXCLUDED.link_scan_at,
          updated_at = EXCLUDED.updated_at
      `;
      return { site, postings: rows.length, added, revived };
    });
  }
}
