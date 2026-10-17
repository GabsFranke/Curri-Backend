import type { JobMatchRun, Prisma } from '@prisma/client';
import type { TokenUsage } from '../../../billing/dto/token-usage.dto';

/*
 * Pure readers of a match run's stored usage, shared by the settlement and
 * the run mapper without importing the settlement service.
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
 * Whether a match run keeps the one-time free match (critic fix V5): it is
 * free and scored a posting or recorded usage. A free run that used nothing
 * gives the claim back when it ends
 * (`MatchRunSettlementService.releaseFreeClaimIfUnused`); a paid run never
 * holds it. Final once the run is terminal.
 */
export function keepsFreeMatchClaim(
  run: Pick<JobMatchRun, 'free' | 'scored' | 'usage'>,
): boolean {
  return run.free && (run.scored > 0 || readUsages(run.usage).length > 0);
}
