import { Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, ValidateNested } from 'class-validator';
import { CreateExperienceItemDto } from './create-experience-item.dto';
import { UpdateExperienceItemDto } from './update-experience-item.dto';

export class BulkUpdateExperienceDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateExperienceItemDto)
  itemsToCreate?: CreateExperienceItemDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateExperienceItemDto)
  itemsToUpdate?: UpdateExperienceItemDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  itemIdsToDelete?: string[];
}
