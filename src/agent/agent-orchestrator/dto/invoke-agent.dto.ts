import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsIn,
  IsUUID,
} from 'class-validator';

// This context can be expanded as more agents are added or more complex context is needed.
export class InvokeAgentContextDto {
  @IsOptional()
  @IsUUID()
  currentCvId?: string;

  @IsOptional()
  @IsString()
  currentCvName?: string;

  @IsOptional()
  @IsString()
  jobDescription?: string;

  @IsOptional()
  @IsString()
  targetAgentId?: string; // To hint which specialized agent might be relevant, if known
}

export class InvokeAgentDto {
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
}
