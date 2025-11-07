import { tool } from '@langchain/core/tools';
import { getCurrentTaskInput } from '@langchain/langgraph';
import { HumanMessage } from '@langchain/core/messages';
import { ProfileAnalysisSpecialistService } from '../../specialists/profile-analysis/profile-analysis-specialist.service';
import { ProfileAnalysisSpecialistSchema } from '../../types/specialist.types';
import { AgentState } from '../../../types/agent-state';
import { createSubagentResponse } from '../../utils/state-injection.util';
import { LoggerService } from 'src/logger/logger.service';

/**
 * Creates the Profile Analysis Specialist tool wrapper
 * This tool allows coordinators to invoke the Profile Analysis Specialist as a subagent
 */
export const createProfileAnalysisSpecialistTool = (
  specialistService: ProfileAnalysisSpecialistService,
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
          `Profile Analysis Specialist tool invoked - query: ${query}, authUserId: ${authUserId}`,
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
          'quality', // Use quality model for thorough analysis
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

        logger.debug('Invoking Profile Analysis Specialist graph');

        // Invoke specialist with query and parent state
        const result = (await specialistGraph.invoke(
          specialistState,
        )) as AgentState;

        logger.debug(
          `Profile Analysis Specialist completed - messages: ${result.messages?.length || 0}`,
        );

        // Extract the final response from specialist
        const lastMessage = result.messages[result.messages.length - 1];
        const output =
          typeof lastMessage.content === 'string'
            ? lastMessage.content
            : JSON.stringify(lastMessage.content);

        logger.debug(
          `Returning Profile Analysis Specialist response - outputLength: ${output.length}`,
        );

        // Return Command with analysis results
        // Analysis results are in the output text, no artifacts needed
        return createSubagentResponse(
          output,
          config.toolCall?.id || '',
          undefined, // No artifacts needed for analysis
        );
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        logger.error(
          `Error in Profile Analysis Specialist tool - ${errorMsg}, query: ${query}`,
        );

        // Return error response
        return createSubagentResponse(
          `Error: Failed to analyze profile - ${error instanceof Error ? error.message : String(error)}`,
          config.toolCall?.id || '',
        );
      }
    },
    {
      name: 'profile_analysis_specialist',
      description: `Analyzes profile completeness and quality, providing actionable recommendations.

Use this tool when you need to:
- Assess profile completeness across all sections
- Calculate quality scores for profile sections
- Identify metadata gaps and missing information
- Provide specific improvement recommendations
- Evaluate profile strength and competitiveness
- Check ATS optimization readiness

The specialist uses LLM-based analysis with profile reading tools to provide comprehensive feedback.

Input:
- query: Natural language description of what to analyze
- context: Optional context including sectionToAnalyze for focused analysis

Output:
- Structured analysis with completeness percentage, section-by-section quality scores, identified gaps, and prioritized recommendations`,
      schema: ProfileAnalysisSpecialistSchema,
    },
  );
};
