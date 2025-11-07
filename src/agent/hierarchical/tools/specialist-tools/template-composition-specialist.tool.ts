import { tool } from '@langchain/core/tools';
import { getCurrentTaskInput } from '@langchain/langgraph';
import { HumanMessage } from '@langchain/core/messages';
import { TemplateCompositionSpecialistService } from '../../specialists/template-composition/template-composition-specialist.service';
import { TemplateCompositionSpecialistSchema } from '../../types/specialist.types';
import { AgentState } from '../../../types/agent-state';
import { createSubagentResponse } from '../../utils/state-injection.util';
import { LoggerService } from 'src/logger/logger.service';

/**
 * Creates the Template Composition Specialist tool wrapper
 * This tool allows coordinators to invoke the Template Composition Specialist as a subagent
 */
export const createTemplateCompositionSpecialistTool = (
  specialistService: TemplateCompositionSpecialistService,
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
          `Template Composition Specialist tool invoked - query: ${query}, authUserId: ${authUserId}`,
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
          'quality', // Use quality model for template design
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

        logger.debug('Invoking Template Composition Specialist graph');

        // Invoke specialist with query and parent state
        const result = (await specialistGraph.invoke(
          specialistState,
        )) as AgentState;

        logger.debug(
          `Template Composition Specialist completed - messages: ${result.messages?.length || 0}, hasArtifacts: ${!!result.shared_artifacts}`,
        );

        // Extract the final response from specialist
        const lastMessage = result.messages[result.messages.length - 1];
        const output =
          typeof lastMessage.content === 'string'
            ? lastMessage.content
            : JSON.stringify(lastMessage.content);

        // Extract templateId from shared artifacts if available
        const artifacts: Record<string, unknown> = {};
        if (result.shared_artifacts?.templateId) {
          artifacts.templateId = result.shared_artifacts.templateId as string;
        }

        logger.debug(
          `Returning Template Composition Specialist response - outputLength: ${output.length}, artifacts: ${JSON.stringify(artifacts)}`,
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
          `Error in Template Composition Specialist tool - ${errorMsg}, query: ${query}`,
        );

        // Return error response
        return createSubagentResponse(
          `Error: Failed to create/modify template - ${error instanceof Error ? error.message : String(error)}`,
          config.toolCall?.id || '',
        );
      }
    },
    {
      name: 'template_composition_specialist',
      description: `Creates and customizes CV templates using existing template designer tools.

Use this tool when you need to:
- Create a new CV template from scratch
- Modify an existing template's HTML structure or CSS styling
- Match a template design from a reference image
- Apply style variables and themes to templates
- Customize template metadata and settings

The specialist has access to all template designer tools and will handle the complete template creation/modification workflow.

Input:
- query: Natural language description of what template to create or modify
- context: Optional context including templateId, imageUrl, stylePreferences

Output:
- Human-readable summary of what was created/updated
- Artifacts containing templateId if a template was created or updated`,
      schema: TemplateCompositionSpecialistSchema,
    },
  );
};
