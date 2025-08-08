import { IsArray, IsOptional } from 'class-validator';
import { InvokeAgentDto } from 'src/agent/dto/invoke-agent.dto';
import { BaseMessage } from '@langchain/core/messages';

export class InvokeConversationalCvAgentDto extends InvokeAgentDto {
  @IsOptional()
  @IsArray()
  chatHistory?: BaseMessage[];
}
