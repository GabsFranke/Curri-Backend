import { Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, ValidateNested } from 'class-validator';
import { CreateVolunteerExperienceItemDto } from './create-volunteer-experience-item.dto';
import { UpdateVolunteerExperienceItemDto } from './update-volunteer-experience-item.dto';

export class BulkUpdateVolunteerExperienceDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateVolunteerExperienceItemDto)
  itemsToCreate?: CreateVolunteerExperienceItemDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateVolunteerExperienceItemDto)
  itemsToUpdate?: UpdateVolunteerExperienceItemDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  itemIdsToDelete?: string[];
}
