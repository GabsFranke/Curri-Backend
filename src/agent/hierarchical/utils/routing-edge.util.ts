import { END } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { AgentState } from '../../types/agent-state';
import { getErrorMessage } from '../../../common/utils/error.utils';

/**
 * Shared conditional edge function for routing based on next_node in state
 *
 * This enforces explicit routing - if no routing tag was provided by the agent,
 * it routes back to the agent node to force a conscious routing decision.
 *
 * @param state - Current agent state
 * @param logger - Logger instance for debugging
 * @param agentNodeName - Name of the agent node to return to if no routing (default: 'agent')
 * @returns Next node name or END symbol
 */
export function createRoutingEdge(
  logger: LoggerService,
  agentNodeName: string = 'agent',
) {
  return (state: AgentState): string => {
    try {
      const nextNode = state.routing?.next_node;

      // If no routing tag was provided, route back to agent to force explicit routing
      if (!nextNode) {
        logger.debug(
          `No routing tag found - routing back to ${agentNodeName} for explicit routing decision`,
        );
        return agentNodeName;
      }

      // If routing tag exists, use it
      const target = nextNode === '__end__' ? END : nextNode;
      logger.debug(`Routing to: ${String(target)}`);
      return target as string;
    } catch (error) {
      logger.error(
        `Error in routing conditional edge: ${getErrorMessage(error)}`,
      );
      // On error, route back to agent rather than ending
      return agentNodeName;
    }
  };
}
