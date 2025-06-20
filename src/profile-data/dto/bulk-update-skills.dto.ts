import { Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, ValidateNested } from 'class-validator';
import { CreateSkillItemDto } from './create-skill-item.dto';
import { UpdateSkillItemDto } from './update-skill-item.dto';

export class BulkUpdateSkillsDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateSkillItemDto)
  itemsToCreate?: CreateSkillItemDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateSkillItemDto)
  itemsToUpdate?: UpdateSkillItemDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  itemIdsToDelete?: string[];
}
