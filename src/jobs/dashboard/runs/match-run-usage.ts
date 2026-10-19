import type { JobMatchRun, Prisma } from '@prisma/client';
import type { TokenUsage } from '../../../billing/dto/token-usage.dto';

/*
 * Pure readers of a match run's stored columns, shared by the settlement,
 * the queue and the run mapper without importing those services.
 */

/** The well-formed entries of a run's stored `usage` JSON. */
export function readUsages(value: Prisma.JsonValue): TokenUsage[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const usages: TokenUsage[] = [];
  for (const item of value) {
    if (
      typeof item === 'object' &&
      item !== null &&
      !Array.isArray(item) &&
      typeof item.model === 'string' &&
      typeof item.promptTokens === 'number' &&
      typeof item.completionTokens === 'number'
    ) {
      usages.push({
        model: item.model,
        promptTokens: item.promptTokens,
        completionTokens: item.completionTokens,
      });
    }
  }
  return usages;
}

/**
 * The free scores a match run keeps: a free run keeps one per job it scored
 * (cached or not) and gives the rest back when it ends
 * (`MatchRunSettlementService.settleFree`); a paid run takes none. Final
 * once the run is terminal.
 */
export function freeScoresKept(
  run: Pick<JobMatchRun, 'free' | 'scored' | 'total'>,
): number {
  return run.free ? Math.max(0, Math.min(run.scored, run.total)) : 0;
}

/**
 * Whether an `auto` match run is a search run's auto-score run, as opposed
 * to the automatic free match older search runs queued. That free match was
 * always free and stored an `ids` selection; a free auto-score run stores
 * `{ kind: 'auto', ... }` (as `AutoScoreService` writes it), and a paid
 * `auto` run is always the auto-score run.
 */
export function isAutoScoreRun(
  run: Pick<JobMatchRun, 'free' | 'selection'>,
): boolean {
  const { selection } = run;
  return (
    !run.free ||
    (typeof selection === 'object' &&
      selection !== null &&
      !Array.isArray(selection) &&
      selection.kind === 'auto')
  );
}
