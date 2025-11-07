import { tool } from '@langchain/core/tools';
import { getCurrentTaskInput } from '@langchain/langgraph';
import { HumanMessage } from '@langchain/core/messages';
import { ProfileImportSpecialistService } from '../../specialists/profile-import/profile-import-specialist.service';
import { ProfileImportSpecialistSchema } from '../../types/specialist.types';
import { AgentState } from '../../../types/agent-state';
import { createSubagentResponse } from '../../utils/state-injection.util';
import { LoggerService } from 'src/logger/logger.service';

/**
 * Creates the Profile Import Specialist tool wrapper
 * This tool allows coordinators to invoke the Profile Import Specialist as a subagent
 */
export const createProfileImportSpecialistTool = (
  specialistService: ProfileImportSpecialistService,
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
          `Profile Import Specialist tool invoked - query: ${query}, authUserId: ${authUserId}`,
        );

        // Get parent (coordinator) state using getCurrentTaskInput
        const parentState = getCurrentTaskInput<AgentState>();

        logger.debug(
          `Parent state accessed - messages: ${parentState.messages?.length || 0}, hasArtifacts: ${!!parentState.shared_artifacts}`,
        );

        // Create specialist graph
        const specialistGraph = specialistService.createGraph(
          authUserId,
          'quality', // Use quality model for import operations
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

        logger.debug('Invoking Profile Import Specialist graph');

        // Invoke specialist with query and parent state
        const result = (await specialistGraph.invoke(
          specialistState,
        )) as AgentState;

        logger.debug(
          `Profile Import Specialist completed - messages: ${result.messages?.length || 0}, hasArtifacts: ${!!result.shared_artifacts}`,
        );

        // Extract the final response from specialist
        const lastMessage = result.messages[result.messages.length - 1];
        const output =
          typeof lastMessage.content === 'string'
            ? lastMessage.content
            : JSON.stringify(lastMessage.content);

        // Extract import summary from shared artifacts if available
        const artifacts: Record<string, unknown> = {};
        if (result.shared_artifacts?.importSummary) {
          artifacts.importSummary = result.shared_artifacts.importSummary;
        }
        if (result.shared_artifacts?.profileData) {
          artifacts.profileData = result.shared_artifacts.profileData;
        }

        logger.debug(
          `Returning Profile Import Specialist response - outputLength: ${output.length}, artifacts: ${JSON.stringify(artifacts)}`,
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
          `Error in Profile Import Specialist tool - ${errorMsg}, query: ${query}`,
        );

        // Return error response
        return createSubagentResponse(
          `Error: Failed to import profile data - ${error instanceof Error ? error.message : String(error)}`,
          config.toolCall?.id || '',
        );
      }
    },
    {
      name: 'profile_import_specialist',
      description: `Handles resume/CV imports using existing profile importer tools.

Use this tool when you need to:
- Import resume/CV files (PDF, DOCX)
- Parse uploaded resume content
- Extract structured data from resumes
- Populate profile sections with imported data
- Extract metadata from resume content (skills, technologies, companies, roles, dates, metrics)

The specialist has access to all profile state tools and import tools, and follows a metadata-first approach for data extraction.

Input:
- query: Natural language description of the import operation to perform
- context: Optional context including fileUrl, fileType

Output:
- Human-readable summary of what was imported
- Artifacts containing importSummary and profileData if data was imported`,
      schema: ProfileImportSpecialistSchema,
    },
  );
};
