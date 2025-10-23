import { IsNotEmpty, IsString } from 'class-validator';

/**
 * DTO for summarizing a chat session
 */
import { IsOptional } from 'class-validator';

export class SummarizeSessionDto {
  @IsNotEmpty()
  @IsString()
  session_id: string;

  @IsOptional()
  @IsString()
  active_model_id?: string;
}
