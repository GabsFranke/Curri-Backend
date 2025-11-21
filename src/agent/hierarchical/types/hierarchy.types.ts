/**
 * Shared types for hierarchical agent architecture
 */

/**
 * Tier levels in the hierarchical architecture
 */
export type AgentTier = 'supervisor' | 'coordinator' | 'specialist';

/**
 * Helper type for creating hierarchy history entries
 */
export interface CreateHierarchyEntryParams {
  tier: AgentTier;
  agent: string;
  action: string;
  result?: unknown;
}
