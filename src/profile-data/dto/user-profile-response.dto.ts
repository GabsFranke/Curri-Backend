import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ProfileLinkDto } from './profile-link.dto';
import { ExperienceItemDto } from './experience-item.dto';
import { EducationItemDto } from './education-item.dto';
import { ProjectItemDto } from './project-item.dto';
import { SkillItemDto } from './skill-item.dto';
import { CertificationItemDto } from './certification-item.dto';
import { AwardItemDto } from './award-item.dto';
import { PublicationItemDto } from './publication-item.dto';
import { VolunteerExperienceItemDto } from './volunteer-experience-item.dto';
import { IsArray, IsOptional, IsString, ValidateNested } from 'class-validator'; // Added IsArray, IsOptional, IsString

class AboutMeDto {
  @ApiProperty()
  @IsString()
  name: string;

  @ApiProperty()
  @IsString()
  lastName: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  location?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  phone?: string;

  @ApiPropertyOptional()
  description?: string;

  @ApiPropertyOptional({
    description: 'Additional metadata for the about me section.',
  })
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: [String],
    description: 'List of highlights for the about me section.',
    example: [
      'Passionate about web development.',
      'Experienced in React and Node.js.',
    ],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[];

  @ApiPropertyOptional({
    type: () => [ProfileLinkDto],
    description: 'List of links for the about me section.',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProfileLinkDto)
  links?: ProfileLinkDto[];
}

class SkillsSummaryDto {
  @ApiPropertyOptional({
    description: 'The main description for the skills summary.',
  })
  description?: string;

  @ApiPropertyOptional({
    description: 'Additional metadata for the skills summary.',
  })
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: [String],
    description: 'List of highlights for the skills summary.',
    example: ['Expert in TypeScript.', 'Proficient in Agile methodologies.'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[];
}

export class UserProfileResponseDto {
  @ApiProperty({
    description:
      'The unique identifier of the user profile (usually matches Auth0 user ID).',
    example: 'auth0|1234567890abcdef',
  })
  userId: string;

  @ApiPropertyOptional({
    type: () => AboutMeDto,
    description: 'The "About Me" section of the profile.',
  })
  @ValidateNested()
  @Type(() => AboutMeDto)
  aboutMe?: AboutMeDto;

  @ApiPropertyOptional({
    type: () => [ExperienceItemDto],
    description: 'List of professional experiences.',
  })
  @ValidateNested({ each: true })
  @Type(() => ExperienceItemDto)
  experience?: ExperienceItemDto[];

  @ApiPropertyOptional({
    type: () => [EducationItemDto],
    description: 'List of educational qualifications.',
  })
  @ValidateNested({ each: true })
  @Type(() => EducationItemDto)
  education?: EducationItemDto[];

  @ApiPropertyOptional({
    type: () => SkillsSummaryDto,
    description: 'Summary of skills.',
  })
  @ValidateNested()
  @Type(() => SkillsSummaryDto)
  skillsSummary?: SkillsSummaryDto;

  @ApiPropertyOptional({
    type: () => [ProjectItemDto],
    description: 'List of projects.',
  })
  @ValidateNested({ each: true })
  @Type(() => ProjectItemDto)
  projects?: ProjectItemDto[];

  @ApiPropertyOptional({
    type: () => [SkillItemDto],
    description: 'List of skills.',
  })
  @ValidateNested({ each: true })
  @Type(() => SkillItemDto)
  skills?: SkillItemDto[];

  @ApiPropertyOptional({
    type: () => [CertificationItemDto],
    description: 'List of certifications.',
  })
  @ValidateNested({ each: true })
  @Type(() => CertificationItemDto)
  certifications?: CertificationItemDto[];

  @ApiPropertyOptional({
    type: () => [AwardItemDto],
    description: 'List of awards and honors.',
  })
  @ValidateNested({ each: true })
  @Type(() => AwardItemDto)
  awards?: AwardItemDto[];

  @ApiPropertyOptional({
    type: () => [PublicationItemDto],
    description: 'List of publications.',
  })
  @ValidateNested({ each: true })
  @Type(() => PublicationItemDto)
  publications?: PublicationItemDto[];

  @ApiPropertyOptional({
    type: () => [VolunteerExperienceItemDto],
    description: 'List of volunteer experiences.',
  })
  @ValidateNested({ each: true })
  @Type(() => VolunteerExperienceItemDto)
  volunteerExperience?: VolunteerExperienceItemDto[];
}
