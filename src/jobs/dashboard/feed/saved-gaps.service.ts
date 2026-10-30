import { Injectable } from '@nestjs/common';
import type { JobPosting, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { readStoredScore } from '../../dto/job.mappers';
import type { SavedGapDto } from './dto/saved-gaps.dto';

/** A saved state row as {@link savedGaps} reads it. */
export interface SavedGapRow {
  posting_id: string;
  match_score: Prisma.JsonValue | null;
  posting: Pick<JobPosting, 'title' | 'company'>;
}

/**
 * The key requirements are grouped by: trimmed, whitespace collapsed,
 * lowercased. Deliberately no fuzzy matching.
 */
export function requirementKey(text: string): string {
  return collapse(text).toLowerCase();
}

/**
 * The requirements the user does not meet over `rows` (saved states, newest
 * saved first): every unmet requirement of a current score (version 3,
 * {@link readStoredScore}; an earlier scorer's score has none and is left
 * out) grouped by {@link requirementKey}, each job counted once per group.
 * A group is a must-have when any job lists it as one, and keeps the text
 * and job order of the first job that lists it. Must-haves first, then by
 * count, then by text.
 */
export function savedGaps(rows: readonly SavedGapRow[]): SavedGapDto[] {
  const groups = new Map<string, SavedGapDto>();
  for (const row of rows) {
    const score = readStoredScore(row.match_score);
    for (const requirement of score?.requirements ?? []) {
      const key = requirementKey(requirement.text);
      if (requirement.met || key === '') {
        continue;
      }
      let group = groups.get(key);
      if (!group) {
        group = {
          text: collapse(requirement.text),
          kind: requirement.kind,
          count: 0,
          jobs: [],
        };
        groups.set(key, group);
      }
      if (requirement.kind === 'must') {
        group.kind = 'must';
      }
      if (!group.jobs.some((job) => job.postingId === row.posting_id)) {
        group.jobs.push({
          postingId: row.posting_id,
          title: row.posting.title,
          company: row.posting.company,
        });
        group.count = group.jobs.length;
      }
    }
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(b.kind === 'must') - Number(a.kind === 'must') ||
      b.count - a.count ||
      (a.text < b.text ? -1 : a.text > b.text ? 1 : 0),
  );
}

/**
 * `GET dashboard/jobs/saved/gaps`: the requirements the user does not meet
 * across their saved jobs, from the stored match scores (no model call).
 * Only the user's own state rows are read, pasted postings among them. A
 * score made before a profile change still counts: the gaps panel sits in
 * the profile, and re-scoring is what refreshes it.
 */
@Injectable()
export class SavedGapsService {
  constructor(private readonly prisma: PrismaService) {}

  async gaps(userId: string): Promise<SavedGapDto[]> {
    const rows = await this.prisma.userJobState.findMany({
      where: {
        auth0_user_id: userId,
        saved_at: { not: null },
        match_scored_at: { not: null },
      },
      select: {
        posting_id: true,
        match_score: true,
        posting: { select: { title: true, company: true } },
      },
      orderBy: [{ saved_at: 'desc' }, { id: 'asc' }],
    });
    return savedGaps(rows);
  }
}

function collapse(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}
