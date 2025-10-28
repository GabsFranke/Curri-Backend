import {
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { UserProfileResponseDto } from 'src/profile-data/dto';
import { Type } from 'class-transformer';

// This context can be expanded as more agents are added or more complex context is needed.
export class InvokeAgentContextDto {
  @IsOptional()
  @IsUUID()
  cvId?: string;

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
  jobPostUrl?: string;

  @IsOptional()
  @IsString()
  targetAgentId?: string; // To hint which specialized agent might be relevant, if known

  @IsOptional()
  @IsString()
  templateId?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => UserProfileResponseDto)
  userProfile?: UserProfileResponseDto;
}
