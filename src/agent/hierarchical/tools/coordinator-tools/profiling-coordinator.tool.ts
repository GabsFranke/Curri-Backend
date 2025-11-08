import { tool } from '@langchain/core/tools';
import { HumanMessage } from '@langchain/core/messages';
import { ProfilingCoordinatorService } from '../../coordinators/profiling-coordinator/profiling-coordinator.service';
import { ProfilingCoordinatorSchema } from '../../types/coordinator.types';
import { AgentState } from '../../../types/agent-state';
import { createSubagentResponse } from '../../utils/state-injection.util';
import { LoggerService } from 'src/logger/logger.service';

/**
 * Creates the Profiling Coordinator tool wrapper
 * This tool allows the supervisor to invoke the Profiling Coordinator as a subagent
 */
export const createProfilingCoordinatorTool = (
  coordinatorService: ProfilingCoordinatorService,
  authUserId: string,
  sessionId: string,
  logger: LoggerService,
) => {
  return tool(
    async (
      { task, query, context },
      config: {
        toolCall?: { id: string };
        configurable?: { state?: AgentState };
      },
    ): Promise<ReturnType<typeof createSubagentResponse>> => {
      try {
        logger.debug(
          `Profiling Coordinator tool invoked - task: ${task}, query: ${query}, authUserId: ${authUserId}`,
        );

        // Get parent state from config (passed by supervisor's tool node)
        const parentState = config.configurable?.state;

        logger.debug(
          `Parent state accessed - messages: ${parentState?.messages?.length || 0}, hasArtifacts: ${!!parentState?.shared_artifacts}`,
        );

        // Create coordinator graph
        const coordinatorGraph = coordinatorService.createGraph(
          authUserId,
          sessionId,
          'fast', // Use fast model for coordinator routing
        );

        // Prepare initial state for coordinator
        const coordinatorState: Partial<AgentState> = {
          messages: [new HumanMessage(query)],
          // Pass parent context to coordinator
          context: {
            ...parentState?.context,
            task, // Include task type in context
            ...context,
          },
          // Pass shared artifacts from parent
          shared_artifacts: parentState?.shared_artifacts || {},
        };

        logger.debug('Invoking Profiling Coordinator graph');

        // Invoke coordinator with query and parent state
        const result = (await coordinatorGraph.invoke(
          coordinatorState,
        )) as AgentState;

        logger.debug(
          `Profiling Coordinator completed - messages: ${result.messages?.length || 0}, hasArtifacts: ${!!result.shared_artifacts}`,
        );

        // Extract the final response from coordinator
        const lastMessage = result.messages[result.messages.length - 1];
        const output =
          typeof lastMessage.content === 'string'
            ? lastMessage.content
            : JSON.stringify(lastMessage.content);

        // Extract artifacts from coordinator result
        const artifacts: Record<string, unknown> = {};

        // Profile data artifacts
        if (result.shared_artifacts?.profileData) {
          artifacts.profileData = result.shared_artifacts.profileData;
        }

        // Import summary artifacts
        if (result.shared_artifacts?.importSummary) {
          artifacts.importSummary = result.shared_artifacts.importSummary;
        }

        // Analysis results artifacts
        if (result.shared_artifacts?.analysisResults) {
          artifacts.analysisResults = result.shared_artifacts.analysisResults;
        }

        // Completeness metrics
        if (result.shared_artifacts?.completenessPercentage !== undefined) {
          artifacts.completenessPercentage =
            result.shared_artifacts.completenessPercentage;
        }

        // Add coordinator tracking
        artifacts.lastCoordinator = 'profiling_coordinator';
        artifacts.task = task;

        logger.debug(
          `Returning Profiling Coordinator response - outputLength: ${output.length}, artifacts: ${JSON.stringify(artifacts)}`,
        );

        // Return Command with artifacts and messages
        return createSubagentResponse(
          output,
          config.toolCall?.id || '',
          Object.keys(artifacts).length > 0 ? artifacts : undefined,
        );
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        logger.error(
          `Error in Profiling Coordinator tool - ${errorMsg}, task: ${task}, query: ${query}`,
        );

        // Return error response
        return createSubagentResponse(
          `Error: Failed to complete profiling operation - ${error instanceof Error ? error.message : String(error)}`,
          config.toolCall?.id || '',
        );
      }
    },
    {
      name: 'profiling_coordinator',
      description: `Handles all profile operations including profile management, resume import, and profile analysis.

Use this tool when the user wants to:
- Manage profile sections (task: manage_profile)
- Import a resume/CV (task: import_resume)
- Analyze profile completeness and quality (task: analyze_profile)

The coordinator orchestrates specialist agents (Profile Section, Profile Import, Profile Analysis) to complete profile workflows.

Input:
- task: The type of profiling operation (manage_profile, import_resume, analyze_profile)
- query: Natural language description of what to do
- context: Optional context including fileUrl, sectionToAnalyze

Output:
- Human-readable summary of what was accomplished
- Artifacts containing profileData, importSummary, analysisResults, and completeness metrics`,
      schema: ProfilingCoordinatorSchema,
    },
  );
};
