import { Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, ValidateNested } from 'class-validator';
import { CreateProjectItemDto } from './create-project-item.dto';
import { UpdateProjectItemDto } from './update-project-item.dto';

export class BulkUpdateProjectsDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateProjectItemDto)
  itemsToCreate?: CreateProjectItemDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateProjectItemDto)
  itemsToUpdate?: UpdateProjectItemDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  itemIdsToDelete?: string[];
}
