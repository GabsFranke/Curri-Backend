import { tool } from '@langchain/core/tools';
import { getCurrentTaskInput } from '@langchain/langgraph';
import { HumanMessage } from '@langchain/core/messages';
import { ProfileMetadataSpecialistService } from '../../specialists/profile-metadata/profile-metadata-specialist.service';
import { ProfileMetadataSpecialistSchema } from '../../types/specialist.types';
import { AgentState } from '../../../types/agent-state';
import { createSubagentResponse } from '../../utils/state-injection.util';
import { LoggerService } from 'src/logger/logger.service';

/**
 * Creates the Profile Metadata Specialist tool wrapper
 * This tool allows other specialists to invoke the Profile Metadata Specialist as a subagent
 *
 * This is a SHARED SPECIALIST that can be used by:
 * - ProfileImportSpecialist (for resume parsing)
 * - ProfileSectionSpecialist (for user input processing)
 * - CVContentSpecialist (for job description analysis)
 */
export const createProfileMetadataSpecialistTool = (
  specialistService: ProfileMetadataSpecialistService,
  authUserId: string,
  sessionId: string,
  logger: LoggerService,
) => {
  return tool(
    async (
      { text, context },
      config: { toolCall?: { id: string } },
    ): Promise<ReturnType<typeof createSubagentResponse>> => {
      try {
        logger.debug(
          `Profile Metadata Specialist tool invoked - textLength: ${text.length}, source: ${context?.source || 'unknown'}, authUserId: ${authUserId}`,
        );

        // Get parent (specialist) state using getCurrentTaskInput
        const parentState = getCurrentTaskInput<AgentState>();

        logger.debug(
          `Parent state accessed - messages: ${parentState.messages?.length || 0}, hasArtifacts: ${!!parentState.shared_artifacts}`,
        );

        // Create specialist graph
        const specialistGraph = specialistService.createGraph(
          authUserId,
          sessionId,
          'quality', // Use quality model for accurate extraction
        );

        // Prepare query for metadata extraction
        const query = `Extract structured metadata from the following text.

Context: ${context?.source || 'general'}${context?.section ? ` (section: ${context.section})` : ''}

Text:
${text}

Please extract all relevant metadata including skills, technologies, companies, roles, dates, locations, metrics, certifications, education, and achievements.`;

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

        logger.debug('Invoking Profile Metadata Specialist graph');

        // Invoke specialist with query and parent state
        const result = (await specialistGraph.invoke(
          specialistState,
        )) as AgentState;

        logger.debug(
          `Profile Metadata Specialist completed - messages: ${result.messages?.length || 0}`,
        );

        // Extract the structured metadata from specialist response
        const lastMessage = result.messages[result.messages.length - 1];
        const output =
          typeof lastMessage.content === 'string'
            ? lastMessage.content
            : JSON.stringify(lastMessage.content);

        // Parse the structured metadata
        let extractedMetadata: Record<string, unknown> = {};
        try {
          const parsed: unknown = JSON.parse(output);
          if (parsed && typeof parsed === 'object') {
            extractedMetadata = parsed as Record<string, unknown>;
          }
        } catch (error) {
          logger.warn(
            `Failed to parse metadata as JSON, returning raw output - ${error instanceof Error ? error.message : String(error)}`,
          );
        }

        logger.debug(
          `Returning Profile Metadata Specialist response - metadataKeys: ${Object.keys(extractedMetadata).join(', ')}`,
        );

        // Return Command with extracted metadata as artifacts
        return createSubagentResponse(output, config.toolCall?.id || '', {
          extractedMetadata,
          metadataSource: context?.source || 'unknown',
        });
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        logger.error(
          `Error in Profile Metadata Specialist tool - ${errorMsg}, textLength: ${text.length}`,
        );

        // Return error response
        return createSubagentResponse(
          `Error: Failed to extract metadata - ${error instanceof Error ? error.message : String(error)}`,
          config.toolCall?.id || '',
        );
      }
    },
    {
      name: 'profile_metadata_specialist',
      description: `Extracts structured metadata (facts) from any text input.

This is a SHARED SPECIALIST that provides consistent metadata extraction for multiple use cases:
- Resume parsing (ProfileImportSpecialist)
- User input processing (ProfileSectionSpecialist)
- Job description analysis (CVContentSpecialist)

Use this tool when you need to:
- Extract skills, technologies, and tools from text
- Identify companies, roles, and dates
- Parse locations and metrics
- Extract certifications and education details
- Identify achievements and quantifiable results

The specialist uses LLM with structured output (Zod schemas) to ensure consistent, well-formatted metadata.

Metadata Types Extracted:
1. Skills (technical, soft, languages, tools, frameworks)
2. Technologies (languages, frameworks, libraries, tools, platforms, databases)
3. Companies (names, industries, locations)
4. Roles (job titles, seniority levels)
5. Dates (date ranges, durations)
6. Locations (cities, states, countries, remote indicators)
7. Metrics (quantifiable achievements)
8. Certifications (names, issuers, dates, credential IDs)
9. Education (degrees, fields, institutions, dates, GPA, honors)
10. Achievements (descriptions, impact, metrics)

Input:
- text: The text to extract metadata from
- context: Optional context including source (resume_import, user_input, job_description, profile_section) and section type

Output:
- Structured metadata in JSON format with all extracted information
- Artifacts containing extractedMetadata and metadataSource`,
      schema: ProfileMetadataSpecialistSchema,
    },
  );
};
