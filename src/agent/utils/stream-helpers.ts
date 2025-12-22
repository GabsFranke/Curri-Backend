import { type BaseMessage } from '@langchain/core/messages';
import { type AgentTier, type SubgraphMetadata } from '../types/stream-events';

/**
 * Extract tier and agent name from a subgraph namespace
 *
 * The namespace is an array that identifies the execution path in the subgraph hierarchy:
 * - [] = supervisor level
 * - ['application_coordinator:abc123'] = coordinator level
 * - ['application_coordinator:abc123', 'cv_content_specialist:def456'] = specialist level
 *
 * @param namespace - The namespace array from the subgraph stream event
 * @returns Object containing tier and agent name
 *
 * @example
 * extractTierAndAgent([]) // { tier: 'supervisor', agentName: 'supervisor' }
 * extractTierAndAgent(['application_coordinator:abc123']) // { tier: 'coordinator', agentName: 'application_coordinator' }
 * extractTierAndAgent(['application_coordinator:abc123', 'cv_content_specialist:def456']) // { tier: 'specialist', agentName: 'cv_content_specialist' }
 */
export function extractTierAndAgent(
  namespace: string[],
): Pick<SubgraphMetadata, 'tier' | 'agentName'> {
  if (namespace.length === 0) {
    // Supervisor level (top-level graph)
    return { tier: 'supervisor', agentName: 'supervisor' };
  }

  if (namespace.length === 1) {
    // Coordinator level (first subgraph)
    const [agentWithId] = namespace;
    const agentName = agentWithId.split(':')[0];
    return { tier: 'coordinator', agentName };
  }

  if (namespace.length === 2) {
    // Specialist level (second subgraph)
    const [, specialistWithId] = namespace;
    const agentName = specialistWithId.split(':')[0];
    return { tier: 'specialist', agentName };
  }

  // Unknown tier (shouldn't happen in our 3-tier architecture)
  return { tier: 'supervisor', agentName: 'unknown' };
}

/**
 * Check if a stream chunk is a subgraph event
 *
 * Subgraph events are structured as [namespace, data] tuples where:
 * - namespace is an array of strings (can be empty for supervisor level)
 * - data is an object with node name as key: { nodeName: nodeOutput }
 *
 * Non-subgraph events are plain objects: { nodeName: nodeOutput }
 *
 * @param chunk - The stream chunk to check
 * @returns True if the chunk is a subgraph event
 *
 * @example
 * // Supervisor level (empty namespace)
 * isSubgraphEvent([[], { agent: { messages: [...] } }]) // true
 *
 * // Coordinator level
 * isSubgraphEvent([['application_coordinator:abc'], { cv_content_specialist: { messages: [...] } }]) // true
 *
 * // Specialist level
 * isSubgraphEvent([['application_coordinator:abc', 'cv_content_specialist:def'], { agent: { messages: [...] } }]) // true
 *
 * // Regular (non-subgraph) event
 * isSubgraphEvent({ agent: { messages: [...] } }) // false
 */
export function isSubgraphEvent(chunk: unknown): chunk is [string[], unknown] {
  return (
    Array.isArray(chunk) &&
    chunk.length === 2 &&
    Array.isArray(chunk[0]) &&
    typeof chunk[1] === 'object' &&
    chunk[1] !== null
  );
}

/**
 * Extract messages from a subgraph stream chunk
 *
 * Subgraph chunks contain state updates, including messages.
 * The data is structured as { nodeName: nodeOutput } where nodeOutput contains messages.
 * This function extracts the messages array from the chunk data.
 *
 * @param chunk - The subgraph stream chunk
 * @returns Array of messages, or empty array if no messages found
 *
 * @example
 * const chunk = [['application_coordinator:abc'], { agent: { messages: [{ role: 'assistant', content: 'Hello' }] } }];
 * extractMessagesFromSubgraphChunk(chunk) // [{ role: 'assistant', content: 'Hello' }]
 */
export function extractMessagesFromSubgraphChunk(
  chunk: [string[], unknown],
): BaseMessage[] {
  const [, data] = chunk;

  if (typeof data === 'object' && data !== null) {
    // Data is structured as { nodeName: nodeOutput }
    // Get the first (and typically only) node output
    const nodeOutputs = Object.values(data as Record<string, unknown>);
    if (nodeOutputs.length > 0) {
      const nodeOutput = nodeOutputs[0];
      if (
        typeof nodeOutput === 'object' &&
        nodeOutput !== null &&
        'messages' in nodeOutput
      ) {
        const outputWithMessages = nodeOutput as { messages: unknown };
        if (Array.isArray(outputWithMessages.messages)) {
          return outputWithMessages.messages as BaseMessage[];
        }
      }
    }
  }

  return [];
}

/**
 * Extract shared artifacts from a subgraph stream chunk
 *
 * Shared artifacts are data passed between tiers (e.g., cvId, templateId).
 * The data is structured as { nodeName: nodeOutput } where nodeOutput contains shared_artifacts.
 * This function extracts the shared_artifacts object from the chunk data.
 *
 * @param chunk - The subgraph stream chunk
 * @returns Shared artifacts object, or empty object if none found
 *
 * @example
 * const chunk = [['cv_content_specialist:def'], { agent: { shared_artifacts: { cvId: 'cv-123' } } }];
 * extractSharedArtifactsFromSubgraphChunk(chunk) // { cvId: 'cv-123' }
 */
export function extractSharedArtifactsFromSubgraphChunk(
  chunk: [string[], unknown],
): Record<string, unknown> {
  const [, data] = chunk;

  if (typeof data === 'object' && data !== null) {
    // Data is structured as { nodeName: nodeOutput }
    // Get the first (and typically only) node output
    const nodeOutputs = Object.values(data as Record<string, unknown>);
    if (nodeOutputs.length > 0) {
      const nodeOutput = nodeOutputs[0];
      if (
        typeof nodeOutput === 'object' &&
        nodeOutput !== null &&
        'shared_artifacts' in nodeOutput
      ) {
        const outputWithArtifacts = nodeOutput as { shared_artifacts: unknown };
        if (
          typeof outputWithArtifacts.shared_artifacts === 'object' &&
          outputWithArtifacts.shared_artifacts !== null
        ) {
          return outputWithArtifacts.shared_artifacts as Record<
            string,
            unknown
          >;
        }
      }
    }
  }

  return {};
}

/**
 * Get the parent tier for a given tier
 *
 * Used for hierarchy tracking and logging.
 *
 * @param tier - The current tier
 * @returns The parent tier, or undefined if at top level
 *
 * @example
 * getParentTier('specialist') // 'coordinator'
 * getParentTier('coordinator') // 'supervisor'
 * getParentTier('supervisor') // undefined
 */
export function getParentTier(tier: AgentTier): AgentTier | undefined {
  switch (tier) {
    case 'specialist':
      return 'coordinator';
    case 'coordinator':
      return 'supervisor';
    case 'supervisor':
      return undefined;
    default:
      return undefined;
  }
}

/**
 * Format namespace for logging
 *
 * Converts namespace array to a readable string for logging purposes.
 *
 * @param namespace - The namespace array
 * @returns Formatted namespace string
 *
 * @example
 * formatNamespaceForLogging([]) // 'supervisor'
 * formatNamespaceForLogging(['application_coordinator:abc']) // 'application_coordinator:abc'
 * formatNamespaceForLogging(['application_coordinator:abc', 'cv_content_specialist:def']) // 'application_coordinator:abc > cv_content_specialist:def'
 */
export function formatNamespaceForLogging(namespace: string[]): string {
  if (namespace.length === 0) {
    return 'supervisor';
  }
  return namespace.join(' > ');
}
