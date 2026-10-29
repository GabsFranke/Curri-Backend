import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { AuthenticatedRequest } from '../../../auth/authenticated-request.interface';
import { MATCH_SCORE_VERSION } from '../../shared/matching/match-judge.reply';
import { SavedGapsController } from './saved-gaps.controller';
import {
  requirementKey,
  SavedGapsService,
  savedGaps,
  type SavedGapRow,
} from './saved-gaps.service';

const USER = 'auth0|gaps';

function requirement(
  text: string,
  met: boolean,
  kind: 'must' | 'nice' = 'must',
) {
  return { text, kind, met, evidence: met ? 'Profile says so.' : null };
}

function row(
  postingId: string,
  requirements: Array<ReturnType<typeof requirement>>,
  version: number = MATCH_SCORE_VERSION,
): SavedGapRow {
  return {
    posting_id: postingId,
    match_score: {
      version,
      model: 'judge',
      overall: 0.5,
      requirements,
      experience: null,
      role: null,
      summary: 'Fair.',
    },
    posting: { title: `Title ${postingId}`, company: `Company ${postingId}` },
  };
}

describe('requirementKey', () => {
  it('trims, collapses whitespace and lowercases, nothing fuzzier', () => {
    expect(requirementKey('  5+ years of\n  Go ')).toBe('5+ years of go');
    expect(requirementKey('Kubernetes')).not.toBe(requirementKey('K8s'));
  });
});

describe('savedGaps', () => {
  it('groups unmet requirements by their normalised text and counts each job once', () => {
    const gaps = savedGaps([
      row('p1', [
        requirement('Kubernetes', false),
        requirement('kubernetes ', false),
        requirement('React', true),
      ]),
      row('p2', [requirement('  KUBERNETES', false)]),
    ]);

    expect(gaps).toEqual([
      {
        text: 'Kubernetes',
        kind: 'must',
        count: 2,
        jobs: [
          { postingId: 'p1', title: 'Title p1', company: 'Company p1' },
          { postingId: 'p2', title: 'Title p2', company: 'Company p2' },
        ],
      },
    ]);
  });

  it('puts must-haves first, then sorts by count, then by text', () => {
    const gaps = savedGaps([
      row('p1', [
        requirement('GraphQL', false, 'nice'),
        requirement('Terraform', false, 'nice'),
        requirement('Rust', false),
      ]),
      row('p2', [
        requirement('GraphQL', false, 'nice'),
        requirement('AWS', false),
      ]),
      row('p3', [requirement('GraphQL', false, 'nice')]),
    ]);

    expect(gaps.map((gap) => [gap.text, gap.kind, gap.count])).toEqual([
      ['AWS', 'must', 1],
      ['Rust', 'must', 1],
      ['GraphQL', 'nice', 3],
      ['Terraform', 'nice', 1],
    ]);
  });

  it('is a must-have when any job lists it as one', () => {
    const [gap] = savedGaps([
      row('p1', [requirement('Docker', false, 'nice')]),
      row('p2', [requirement('docker', false, 'must')]),
    ]);

    expect(gap).toMatchObject({ text: 'Docker', kind: 'must', count: 2 });
  });

  it("leaves out met requirements, blank text and an earlier scorer's score", () => {
    expect(
      savedGaps([
        row('p1', [requirement('React', true), requirement('   ', false)]),
        row('p2', [requirement('Go', false)], MATCH_SCORE_VERSION - 1),
        { ...row('p3', []), match_score: null },
      ]),
    ).toEqual([]);
  });
});

describe('SavedGapsService', () => {
  it("reads only the user's own scored, saved state rows, newest saved first", async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([row('p1', [requirement('Go', false)])]);
    const service = new SavedGapsService({
      userJobState: { findMany },
    } as never);

    await expect(service.gaps(USER)).resolves.toEqual([
      expect.objectContaining({ text: 'Go', count: 1 }),
    ]);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        auth0_user_id: USER,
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
  });
});

describe('SavedGapsController', () => {
  it('routes GET saved/gaps to the signed-in user', async () => {
    const gaps = { gaps: jest.fn().mockResolvedValue([]) };
    const controller = new SavedGapsController(
      gaps as unknown as SavedGapsService,
    );
    const handler = SavedGapsController.prototype.getSavedGaps;

    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('saved/gaps');
    await expect(
      controller.getSavedGaps({
        user: { auth0_user_id: USER },
      } as unknown as AuthenticatedRequest),
    ).resolves.toEqual([]);
    expect(gaps.gaps).toHaveBeenCalledWith(USER);
  });
});
