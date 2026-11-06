import { AgentState } from '../../types/agent-state';
import { LoggerService } from '../../../logger/logger.service';

/**
 * Resource keys that can be stored in artifacts
 */
export type ResourceKey =
  'cvId' | 'templateId' | 'profileData' | 'importSummary' | 'analysisResults';

/**
 * Resource ID types that can be stored in shared_artifacts
 * These are specifically for ID-based resources that tools need to access
 */
export type ResourceIdType =
  'cvId' | 'templateId' | 'canonical_id' | 'section_id' | 'item_id';

/**
 * Get a resource ID or data from state using precedence logic.
 *
 * Precedence order:
 * 1. shared_artifacts (most authoritative - from recent operations)
 * 2. context (user-provided or initial context)
 * 3. undefined (no resource specified)
 *
 * @template T - The type of the resource value (defaults to string for IDs)
 * @param state - The agent state containing artifacts and context
 * @param key - The resource key to retrieve (supports both ResourceKey and ResourceIdType)
 * @param logger - Optional logger service for debug logging
 * @returns The resource value if found, undefined otherwise
 *
 * @example
 * ```typescript
 * // Get cvId with precedence logic
 * const cvId = getResourceArtifact(state, 'cvId', logger);
 *
 * // Get canonical_id for profile operations
 * const canonicalId = getResourceArtifact(state, 'canonical_id', logger);
 *
 * // Get complex profile data
 * const profileData = getResourceArtifact<ProfileData>(state, 'profileData', logger);
 * ```
 */
export function getResourceArtifact<T = string>(
  state: AgentState,
  key: ResourceKey | ResourceIdType,
  logger?: LoggerService,
): T | undefined {
  logger?.debug(`Attempting to retrieve ${key} from state`);

  // Priority 1: Check artifacts first (most authoritative)
  if (state.shared_artifacts?.[key] !== undefined) {
    const value = state.shared_artifacts[key];
    logger?.debug(
      `Found ${key} in shared_artifacts: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
    );
    return value as T;
  }

  // Priority 2: Fall back to context (user-provided or initial)
  if (state.context?.[key] !== undefined) {
    const value = state.context[key];
    logger?.debug(
      `Found ${key} in context: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
    );
    return value as T;
  }

  // Priority 3: No resource found
  logger?.debug(`No ${key} found in shared_artifacts or context`);
  return undefined;
}

/**
 * Set a resource artifact in state.
 *
 * Merges the new artifact with existing artifacts without overwriting
 * unrelated keys. This ensures that multiple artifacts can coexist
 * in the shared_artifacts state.
 *
 * @param currentArtifacts - The current artifacts object
 * @param key - The resource key to set (supports both ResourceKey and ResourceIdType)
 * @param value - The value to store
 * @param logger - Optional logger service for debug logging
 * @returns A new artifacts object with the updated value
 *
 * @example
 * ```typescript
 * // Store a cvId
 * const updatedArtifacts = setResourceArtifact(
 *   state.shared_artifacts || {},
 *   'cvId',
 *   newCvId,
 *   logger
 * );
 *
 * // Store a canonical_id for profile operations
 * const updatedArtifacts = setResourceArtifact(
 *   state.shared_artifacts || {},
 *   'canonical_id',
 *   canonicalId,
 *   logger
 * );
 *
 * // Store profile data
 * const updatedArtifacts = setResourceArtifact(
 *   state.shared_artifacts || {},
 *   'profileData',
 *   { experience: [...], education: [...] },
 *   logger
 * );
 * ```
 */
export function setResourceArtifact(
  currentArtifacts: Record<string, unknown>,
  key: ResourceKey | ResourceIdType,
  value: unknown,
  logger?: LoggerService,
): Record<string, unknown> {
  logger?.debug(
    `Setting artifact ${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
  );

  return {
    ...currentArtifacts,
    [key]: value,
  };
}

/**
 * Extract multiple artifacts from a result state.
 *
 * This function is used by tool wrappers to extract artifacts from
 * subagent results before returning them to parent agents. Only
 * artifacts that exist in the result state are included in the
 * returned object.
 *
 * @param result - The agent state result from a subagent execution
 * @param keys - Array of resource keys to extract (supports both ResourceKey and ResourceIdType)
 * @param logger - Optional logger service for debug logging
 * @returns An object containing only the artifacts that were found
 *
 * @example
 * ```typescript
 * // Extract CV-related artifacts from specialist result
 * const artifacts = extractArtifacts(
 *   result,
 *   ['cvId', 'templateId'],
 *   logger
 * );
 *
 * // Extract profile-related artifacts including canonical_id
 * const artifacts = extractArtifacts(
 *   result,
 *   ['canonical_id', 'profileData', 'importSummary', 'analysisResults'],
 *   logger
 * );
 * ```
 */
export function extractArtifacts(
  result: AgentState,
  keys: (ResourceKey | ResourceIdType)[],
  logger?: LoggerService,
): Record<string, unknown> {
  logger?.debug(`Extracting artifacts: ${keys.join(', ')}`);
  const artifacts: Record<string, unknown> = {};

  for (const key of keys) {
    if (result.shared_artifacts?.[key] !== undefined) {
      const value = result.shared_artifacts[key];
      artifacts[key] = value;
      logger?.debug(
        `Extracted artifact ${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
      );
    } else {
      logger?.debug(`Artifact ${key} not found in result state`);
    }
  }

  logger?.debug(`Total artifacts extracted: ${Object.keys(artifacts).length}`);
  return artifacts;
}

/**
 * Validate that a resource ID is a UUID of any version (RFC 4122 variant).
 *
 * This function checks if the provided value is a string in UUID format. It's
 * used to validate resource IDs before database operations to prevent invalid
 * queries. Any version is accepted, since the seeded demo CVs have v5 ids;
 * whether the user owns the resource is checked by the queries, not here.
 *
 * @param id - The value to validate
 * @returns True if the value is a valid UUID string, false otherwise
 *
 * @example
 * ```typescript
 * const cvId = getResourceArtifact(state, 'cvId', logger);
 *
 * if (cvId && !isValidResourceId(cvId)) {
 *   logger.warn(`Invalid cvId format: ${cvId}, falling back to context`);
 *   cvId = state.context?.cvId;
 * }
 *
 * if (!cvId || !isValidResourceId(cvId)) {
 *   throw new Error('No valid cvId available');
 * }
 * ```
 */
export function isValidResourceId(id: unknown): id is string {
  if (typeof id !== 'string') {
    return false;
  }

  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  return uuidRegex.test(id);
}
