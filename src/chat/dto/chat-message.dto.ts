import { ApiProperty } from '@nestjs/swagger';

export class ChatMessageDto {
  @ApiProperty()
  id: string;

  @ApiProperty({
    enum: [
      'USER',
      'AGENT',
      'SYSTEM',
      'ERROR',
      'TOOL_RESULT',
      'TOOL_CALL',
      'ERROR',
    ],
  })
  role: 'USER' | 'AGENT' | 'SYSTEM' | 'ERROR' | 'TOOL_RESULT' | 'TOOL_CALL';

  @ApiProperty()
  content: string | Record<string, unknown>;

  @ApiProperty()
  timestamp: string;

  @ApiProperty({ required: false, nullable: true })
  agent_type: string | null;

  @ApiProperty({ required: false, nullable: true })
  metadata: Record<string, unknown> | null;

  @ApiProperty({ required: false, nullable: true })
  elapsed_time?: number | null;

  @ApiProperty({ required: false, nullable: true })
  credits_used?: number | null;
}
