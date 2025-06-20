import { Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, ValidateNested } from 'class-validator';
import { CreateEducationItemDto } from './create-education-item.dto';
import { UpdateEducationItemDto } from './update-education-item.dto';

export class BulkUpdateEducationDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateEducationItemDto)
  itemsToCreate?: CreateEducationItemDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateEducationItemDto)
  itemsToUpdate?: UpdateEducationItemDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  itemIdsToDelete?: string[];
}
