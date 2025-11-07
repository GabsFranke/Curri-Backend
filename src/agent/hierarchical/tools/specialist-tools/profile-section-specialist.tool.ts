import { tool } from '@langchain/core/tools';
import { getCurrentTaskInput } from '@langchain/langgraph';
import { HumanMessage } from '@langchain/core/messages';
import { ProfileSectionSpecialistService } from '../../specialists/profile-section/profile-section-specialist.service';
import { ProfileSectionSpecialistSchema } from '../../types/specialist.types';
import { AgentState } from '../../../types/agent-state';
import { createSubagentResponse } from '../../utils/state-injection.util';
import { LoggerService } from 'src/logger/logger.service';

/**
 * Creates the Profile Section Specialist tool wrapper
 * This tool allows coordinators to invoke the Profile Section Specialist as a subagent
 */
export const createProfileSectionSpecialistTool = (
  specialistService: ProfileSectionSpecialistService,
  authUserId: string,
  logger: LoggerService,
) => {
  return tool(
    async (
      { query, context },
      config: { toolCall?: { id: string } },
    ): Promise<ReturnType<typeof createSubagentResponse>> => {
      try {
        logger.debug(
          `Profile Section Specialist tool invoked - query: ${query}, authUserId: ${authUserId}`,
        );

        // Get parent (coordinator) state using getCurrentTaskInput
        const parentState = getCurrentTaskInput<AgentState>();

        logger.debug(
          `Parent state accessed - messages: ${parentState.messages?.length || 0}, hasArtifacts: ${!!parentState.shared_artifacts}`,
        );

        // Create specialist graph
        const specialistGraph = specialistService.createGraph(
          authUserId,
          'quality', // Use quality model for profile operations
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

        logger.debug('Invoking Profile Section Specialist graph');

        // Invoke specialist with query and parent state
        const result = (await specialistGraph.invoke(
          specialistState,
        )) as AgentState;

        logger.debug(
          `Profile Section Specialist completed - messages: ${result.messages?.length || 0}, hasArtifacts: ${!!result.shared_artifacts}`,
        );

        // Extract the final response from specialist
        const lastMessage = result.messages[result.messages.length - 1];
        const output =
          typeof lastMessage.content === 'string'
            ? lastMessage.content
            : JSON.stringify(lastMessage.content);

        // Extract profile data from shared artifacts if available
        const artifacts: Record<string, unknown> = {};
        if (result.shared_artifacts?.profileData) {
          artifacts.profileData = result.shared_artifacts.profileData;
        }

        logger.debug(
          `Returning Profile Section Specialist response - outputLength: ${output.length}, artifacts: ${JSON.stringify(artifacts)}`,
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
          `Error in Profile Section Specialist tool - ${errorMsg}, query: ${query}`,
        );

        // Return error response
        return createSubagentResponse(
          `Error: Failed to manage profile section - ${error instanceof Error ? error.message : String(error)}`,
          config.toolCall?.id || '',
        );
      }
    },
    {
      name: 'profile_section_specialist',
      description: `Manages profile sections using existing profile builder and state tools.

Use this tool when you need to:
- Create, read, update, or delete profile sections
- Manage profile data (experience, education, skills, projects, certifications, awards, publications, volunteer, about-me)
- Extract and manage metadata (skills, technologies, companies, roles, dates, metrics)
- Enrich profile data with additional context
- Perform CRUD operations on profile sections

The specialist has access to all profile builder and profile state tools and follows a metadata-first approach for all operations.

Input:
- query: Natural language description of the profile operation to perform
- context: Optional context including sectionType, itemId

Output:
- Human-readable summary of what was created/updated
- Artifacts containing profileData if profile sections were modified`,
      schema: ProfileSectionSpecialistSchema,
    },
  );
};
