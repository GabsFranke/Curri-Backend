import { tool } from '@langchain/core/tools';
import { getCurrentTaskInput } from '@langchain/langgraph';
import { HumanMessage } from '@langchain/core/messages';
import { CVReviewSpecialistService } from '../../specialists/cv-review/cv-review-specialist.service';
import { CVReviewSpecialistSchema } from '../../types/specialist.types';
import { AgentState } from '../../../types/agent-state';
import { createSubagentResponse } from '../../utils/state-injection.util';
import { LoggerService } from 'src/logger/logger.service';

/**
 * Creates the CV Review Specialist tool wrapper
 * This tool allows coordinators to invoke the CV Review Specialist as a subagent
 */
export const createCVReviewSpecialistTool = (
  specialistService: CVReviewSpecialistService,
  authUserId: string,
  sessionId: string,
  logger: LoggerService,
) => {
  return tool(
    async (
      { query, context },
      config: { toolCall?: { id: string } },
    ): Promise<ReturnType<typeof createSubagentResponse>> => {
      try {
        logger.debug(
          `CV Review Specialist tool invoked - query: ${query}, authUserId: ${authUserId}`,
        );

        // Get parent (coordinator) state using getCurrentTaskInput
        const parentState = getCurrentTaskInput<AgentState>();

        logger.debug(
          `Parent state accessed - messages: ${parentState.messages?.length || 0}, hasArtifacts: ${!!parentState.shared_artifacts}`,
        );

        // Create specialist graph
        const specialistGraph = specialistService.createGraph(
          authUserId,
          sessionId,
          'quality', // Use quality model for thorough review
        );

        // Prepare initial state for specialist
        const specialistState: Partial<AgentState> = {
          messages: [new HumanMessage(query)],
          // Pass parent context to specialist
          context: {
            ...parentState.context,
            ...context,
          },
          // Pass shared artifacts from parent
          shared_artifacts: parentState.shared_artifacts || {},
        };

        logger.debug('Invoking CV Review Specialist graph');

        // Invoke specialist with query and parent state
        const result = (await specialistGraph.invoke(
          specialistState,
        )) as AgentState;

        logger.debug(
          `CV Review Specialist completed - messages: ${result.messages?.length || 0}`,
        );

        // Extract the final response from specialist
        const lastMessage = result.messages[result.messages.length - 1];
        const output =
          typeof lastMessage.content === 'string'
            ? lastMessage.content
            : JSON.stringify(lastMessage.content);

        logger.debug(
          `Returning CV Review Specialist response - outputLength: ${output.length}`,
        );

        // Return Command with review results
        return createSubagentResponse(
          output,
          config.toolCall?.id || '',
          undefined, // No artifacts needed for review
        );
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        logger.error(
          `Error in CV Review Specialist tool - ${errorMsg}, query: ${query}`,
        );

        // Return error response
        return createSubagentResponse(
          `Error: Failed to review CV - ${error instanceof Error ? error.message : String(error)}`,
          config.toolCall?.id || '',
        );
      }
    },
    {
      name: 'cv_review_specialist',
      description: `Reviews and validates CV quality, providing actionable feedback.

Use this tool when you need to:
- Analyze CV content for quality and professionalism
- Check ATS optimization and keyword usage
- Identify missing or weak sections
- Provide specific improvement suggestions
- Validate CV completeness and structure

The specialist uses LLM-based analysis and can retrieve CV content if needed.

Input:
- query: Natural language description of what to review
- context: Optional context including cvId for the CV to review

Output:
- Structured review with approval status, section-by-section feedback, and improvement suggestions`,
      schema: CVReviewSpecialistSchema,
    },
  );
};
