import { Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, ValidateNested } from 'class-validator';
import { CreateAwardItemDto } from './create-award-item.dto';
import { UpdateAwardItemDto } from './update-award-item.dto';

export class BulkUpdateAwardsDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateAwardItemDto)
  itemsToCreate?: CreateAwardItemDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateAwardItemDto)
  itemsToUpdate?: UpdateAwardItemDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  itemIdsToDelete?: string[];
}
