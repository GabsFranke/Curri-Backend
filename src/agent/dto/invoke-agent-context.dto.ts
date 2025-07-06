import { IsOptional, IsString, IsUUID } from 'class-validator';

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
  jobTitle?: string;

  @IsOptional()
  @IsString()
  companyName?: string;

  @IsOptional()
  @IsString()
  targetAgentId?: string; // To hint which specialized agent might be relevant, if known
  // Allow other dynamic properties to be passed through
  [key: string]: unknown;
}
