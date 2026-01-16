import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsIn,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { InvokeAgentContextDto } from 'src/agent/dto/invoke-agent-context.dto';

export class InvokeAgentDto {
  @IsNotEmpty()
  @IsString()
  target_agent_id: string;

  @IsNotEmpty()
  @IsString()
  session_id: string;

  @IsNotEmpty()
  @IsString()
  user_message: string;

  @IsOptional()
  @IsString()
  provider?: string;

  @IsOptional()
  @IsIn(['fast', 'quality'])
  model_group?: 'fast' | 'quality';

  @IsOptional()
  @ValidateNested()
  @Type(() => InvokeAgentContextDto)
  context?: InvokeAgentContextDto;
}
