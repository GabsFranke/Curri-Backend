import { tool } from '@langchain/core/tools';
import { HumanMessage } from '@langchain/core/messages';
import { DocumentCoordinatorService } from '../../coordinators/document-coordinator/document-coordinator.service';
import { DocumentCoordinatorSchema } from '../../types/coordinator.types';
import { AgentState } from '../../../types/agent-state';
import { createSubagentResponse } from '../../utils/state-injection.util';
import { LoggerService } from 'src/logger/logger.service';

/**
 * Creates the Document Coordinator tool wrapper
 * This tool allows the supervisor to invoke the Document Coordinator as a subagent
 */
export const createDocumentCoordinatorTool = (
  coordinatorService: DocumentCoordinatorService,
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
          `Document Coordinator tool invoked - task: ${task}, query: ${query}, authUserId: ${authUserId}`,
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

        logger.debug('Invoking Document Coordinator graph');

        // Invoke coordinator with query and parent state
        const result = (await coordinatorGraph.invoke(
          coordinatorState,
        )) as AgentState;

        logger.debug(
          `Document Coordinator completed - messages: ${result.messages?.length || 0}, hasArtifacts: ${!!result.shared_artifacts}`,
        );

        // Extract the final response from coordinator
        const lastMessage = result.messages[result.messages.length - 1];
        const output =
          typeof lastMessage.content === 'string'
            ? lastMessage.content
            : JSON.stringify(lastMessage.content);

        // Extract artifacts from coordinator result
        const artifacts: Record<string, unknown> = {};
        if (result.shared_artifacts?.cvId) {
          artifacts.cvId = result.shared_artifacts.cvId as string;
        }
        if (result.shared_artifacts?.templateId) {
          artifacts.templateId = result.shared_artifacts.templateId as string;
        }

        // Add coordinator tracking
        artifacts.lastCoordinator = 'document_coordinator';
        artifacts.task = task;

        logger.debug(
          `Returning Document Coordinator response - outputLength: ${output.length}, artifacts: ${JSON.stringify(artifacts)}`,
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
          `Error in Document Coordinator tool - ${errorMsg}, task: ${task}, query: ${query}`,
        );

        // Return error response
        return createSubagentResponse(
          `Error: Failed to complete document operation - ${error instanceof Error ? error.message : String(error)}`,
          config.toolCall?.id || '',
        );
      }
    },
    {
      name: 'document_coordinator',
      description: `Handles all document operations including CV creation, editing, and template management.

Use this tool when the user wants to:
- Create a new CV (task: create_cv)
- Edit an existing CV (task: edit_cv)
- Create a custom template (task: create_template)
- Review a CV for quality (task: review_cv)

The coordinator orchestrates specialist agents (CV Content, Template Composition, CV Review) to complete document workflows.

Input:
- task: The type of document operation (create_cv, edit_cv, create_template, review_cv)
- query: Natural language description of what to do
- context: Optional context including jobDescription, cvId, templateId, imageUrl

Output:
- Human-readable summary of what was accomplished
- Artifacts containing cvId and/or templateId if documents were created or updated`,
      schema: DocumentCoordinatorSchema,
    },
  );
};
