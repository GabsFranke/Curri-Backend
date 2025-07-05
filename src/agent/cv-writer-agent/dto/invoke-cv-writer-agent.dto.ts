import { IsOptional, IsArray } from 'class-validator';
import { InvokeAgentDto } from 'src/agent/dto/invoke-agent.dto';
import { BaseMessage } from '@langchain/core/messages';

export class InvokeCvWriterAgentDto extends InvokeAgentDto {
  @IsOptional()
  @IsArray()
  chatHistory?: BaseMessage[];

  @IsOptional()
  isDelegated?: boolean;
}
