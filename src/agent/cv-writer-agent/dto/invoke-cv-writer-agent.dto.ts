import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsIn,
  IsArray,
} from 'class-validator';
import { PlainMessage } from '../../utils/message-mapper';
import { InvokeAgentContextDto } from 'src/agent/dto/invoke-agent-context.dto';

export class InvokeCvWriterAgentDto {
  @IsNotEmpty()
  @IsString()
  sessionId: string;

  @IsNotEmpty()
  @IsString()
  userMessage: string;

  @IsNotEmpty()
  @IsIn(['fast', 'quality'])
  selectedModelGroup: 'fast' | 'quality';

  @IsOptional()
  context?: InvokeAgentContextDto;

  @IsOptional()
  @IsArray()
  chatHistory?: PlainMessage[];

  @IsOptional()
  isDelegated?: boolean;
}
