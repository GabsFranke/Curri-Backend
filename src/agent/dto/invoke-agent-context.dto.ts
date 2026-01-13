import { IsOptional, IsString, IsUUID } from 'class-validator';

// This context can be expanded as more agents are added or more complex context is needed.
export class InvokeAgentContextDto {
  @IsOptional()
  @IsUUID()
  cvId?: string;

  @IsOptional()
  @IsString()
  cvName?: string;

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
  jobPostUrl?: string;

  @IsOptional()
  @IsString()
  targetAgentId?: string; // To hint which specialized agent might be relevant, if known

  @IsOptional()
  @IsString()
  templateId?: string;
}
