import { BaseMessage } from '@langchain/core/messages';
import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsIn,
  IsUUID,
  IsArray,
} from 'class-validator';

export class InvokeCvWriterAgentDtoContext {
  @IsOptional()
  @IsUUID()
  cvId?: string;

  @IsOptional()
  @IsString()
  jobDescription?: string;

  @IsOptional()
  @IsString()
  cvName?: string;

  // Add other relevant context fields as needed
}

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
  context?: InvokeCvWriterAgentDtoContext;

  // @IsOptional()
  // @IsArray()
  // chatHistory?: BaseMessage[];
}
