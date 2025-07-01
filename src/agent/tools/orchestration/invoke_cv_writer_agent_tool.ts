import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvWriterAgentService } from '../../cv-writer-agent/cv-writer-agent.service';
import { InvokeCvWriterAgentDto } from '../../cv-writer-agent/dto/invoke-cv-writer-agent.dto';
import { AgentResponseDto } from '../../../profile-data/dto/agent-response.dto';
import { Logger } from '@nestjs/common';
import { getErrorMessage } from '../../../common/utils/error.utils'; // Added import

const InvokeCvWriterAgentToolInputSchema = z.object({
  user_request_for_cv_writer: z
    .string()
    .describe(
      'The specific user message, instruction, or core request that should be processed by the CV Writer agent. This should be the verbatim user query or a concise summary if the query was part of a longer dialogue turn handled by the orchestrator.',
    ),
  cv_id: z
    .string()
    .optional()
    .describe(
      'The unique identifier (UUID) of the CV to be worked on, if known and applicable (e.g., for editing an existing CV). Should be omitted if creating a new CV and no ID exists yet.',
    ),
  cv_name: z
    .string()
    .optional()
    .describe(
      "A user-friendly name or title of the CV, if known (e.g., 'Software Engineer for Acme Corp'). This is primarily for contextual confirmation by the CV Writer agent if a cv_id is also provided.",
    ),
  job_description: z
    .string()
    .optional()
    .describe(
      'Any job description text provided by the user that the CV should be tailored to.',
    ),
  selected_model_group: z
    .enum(['fast', 'quality'])
    .optional()
    .describe(
      "Specify 'fast' or 'quality' for the CV Writer agent. Defaults to 'quality' if not specified.",
    ),
});

type InvokeCvWriterAgentToolInputType = z.infer<
  typeof InvokeCvWriterAgentToolInputSchema
>;

export class InvokeCvWriterAgentTool extends DynamicStructuredTool {
  private readonly logger = new Logger(InvokeCvWriterAgentTool.name);

  constructor(
    private cvWriterAgentService: CvWriterAgentService,
    private auth0UserId: string, // Must be passed from AgentOrchestratorService context
    private sessionId: string, // Must be passed from AgentOrchestratorService context
  ) {
    super({
      name: 'invoke_cv_writer_agent',
      description:
        "Use this specialized tool to handle any user requests related to creating, writing, editing, or refining CVs (resumes). This includes tasks like starting a new CV, generating a full CV draft, rewriting specific sections (summary, experience, skills, etc.), tailoring a CV for a job description, or making any content modifications to a CV. You must provide the user's specific request for the CV writer, and if an existing CV is being modified, provide its `cv_id` and `cv_name` if known from the application context. The CV Writer agent will handle any further clarifications needed, such as identifying the specific CV if it's ambiguous.",
      schema: InvokeCvWriterAgentToolInputSchema,
      func: async (args: InvokeCvWriterAgentToolInputType) => {
        this.logger.log(
          `InvokeCvWriterAgentTool called with args: ${JSON.stringify(args)} by user ${this.auth0UserId} in session ${this.sessionId}`,
        );
        try {
          const invokeCvWriterDto: InvokeCvWriterAgentDto = {
            sessionId: this.sessionId,
            userMessage: args.user_request_for_cv_writer,
            selectedModelGroup: args.selected_model_group || 'quality',
            context: {
              currentCvId: args.cv_id,
              currentCvName: args.cv_name,
              jobDescription: args.job_description,
            },
            isDelegated: true,
          };

          const agentResponse: AgentResponseDto =
            await this.cvWriterAgentService.invoke(
              this.auth0UserId,
              invokeCvWriterDto,
            );

          return JSON.stringify(agentResponse);
        } catch (error) {
          const contextMessage = `Error in InvokeCvWriterAgentTool for user ${this.auth0UserId}, session ${this.sessionId}, args: ${JSON.stringify(args)}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          const errorStack = error instanceof Error ? error.stack : undefined;

          this.logger.error(
            errorMessage, // Log the formatted message
            errorStack,
          );

          // Return a user-friendly error message string to the orchestrator's LLM,
          // structured like an AgentResponseDto
          const errorResponse: Partial<AgentResponseDto> = {
            // sessionId: this.sessionId, // This will be part of the DTO if the service call fails later
            agentMessages: [
              {
                role: 'ERROR',
                content: `Error: The CV writing assistant could not be reached or encountered a problem. Details: ${getErrorMessage(error)}`,
                id: '',
                timestamp: new Date().toISOString(),
                agent_type: 'CvWriterAgent',
                metadata: {},
              },
            ],
            status: 'ERROR_DELEGATION', // Custom status to indicate delegation failure
            suggestionData: null,
          };
          return JSON.stringify(errorResponse);
        }
      },
    });
  }
}
