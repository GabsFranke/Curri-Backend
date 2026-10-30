import { IsArray, IsOptional, IsString, IsUUID } from 'class-validator';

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

  /**
   * Every item the user added to the chat (CV, job, template, profile
   * entry, CV line), each with its `type`. The controller keeps the known
   * fields (`contextFromInvoke`).
   */
  @IsOptional()
  @IsArray()
  items?: Record<string, unknown>[];
}
