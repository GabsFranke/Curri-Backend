import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CvPreviewContentType } from '../../agent/schemas/cv-preview-content.schema';
import { ProfileImportSuggestionsDto } from '../../agent/profile-importer/dto/profile-import-suggestions.dto';

export class AgentMessageOutput {
  @ApiProperty({
    description: "Type of the agent message, e.g., 'text', 'tool_call_result'.",
    example: 'text',
  })
  type: string;

  @ApiProperty({ description: 'Content of the agent message.' })
  content: string; // Assuming content is always string for simplicity here, adjust if it can be Record<string, unknown>
}

/**
 * Data transfer object representing the response from an AI agent interaction.
 * Contains details about the agent's messages, session, status, and optional suggestions.
 */
export class AgentResponseDto {
  @ApiProperty({
    description: 'The session ID for the chat.',
    example: 'some-session-uuid',
  })
  sessionId: string;

  @ApiProperty({
    type: [AgentMessageOutput],
    description: 'Array of messages from the agent.',
  })
  agentMessages: AgentMessageOutput[];

  @ApiProperty({
    description: 'Current status of the agent interaction.',
    example: 'TASK_COMPLETED',
  })
  status: string; // e.g., 'AWAITING_USER_INPUT', 'TASK_COMPLETED', 'ERROR'

  @ApiPropertyOptional({
    description:
      'Optional data suggested by the agent, often CV content or other structured data.',
    nullable: true,
    // Type is CvPreviewContentType | null based on CvWriterAgentService usage
  })
  suggestionData?: CvPreviewContentType | null;

  @ApiPropertyOptional({
    description:
      'Structured profile data suggestions from the profile importer agent.',
    nullable: true,
  })
  profileImportSuggestions?: ProfileImportSuggestionsDto;

  @ApiPropertyOptional({
    description: 'The agent that should be active on the frontend.',
    example: 'CVWriterAgent',
  })
  activeAgent?: 'Orchestrator' | 'CVWriterAgent';
}
