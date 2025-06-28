import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CvPreviewContentType } from '../../agent/schemas/cv-preview-content.schema';
import { ProfileImportSuggestionsDto } from '../../agent/profile-importer/dto/profile-import-suggestions.dto';
import { ChatMessageDto } from '../../chat/dto/chat-message.dto';
import { UiActionDto } from '../../common/dto/ui-action.dto';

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
    type: [ChatMessageDto],
    description: 'Array of messages from the agent.',
  })
  agentMessages: ChatMessageDto[];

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

  @ApiPropertyOptional({
    description: 'Optional UI action to be performed by the client.',
    type: UiActionDto,
  })
  uiAction?: UiActionDto;
}
