import type { Prisma } from '@prisma/client';

export interface TransactionMetadata {
  description?: string;
  lemonSqueezyOrderId?: string;
  lemonSqueezySubscriptionId?: string;
  agentTaskId?: string;
  sessionId?: string;
  modelName?: string;
  promptTokens?: number;
  completionTokens?: number;
  isPromotional?: boolean; // Flag for promotional credits (e.g., waitlist bonus)
  idempotencyKey?: string; // Deterministic key for idempotent operations
  /**
   * Feature-specific fields merged into the DEDUCTION transaction's
   * `metadata` JSON by `deductBalance`. The fixed billing keys (modelName,
   * token counts, subscription and purchased split) are written after it, so
   * `extra` can add keys but never override them.
   */
  extra?: Prisma.InputJsonObject;
}
