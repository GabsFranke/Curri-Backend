import { Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, ValidateNested } from 'class-validator';
import { CreatePublicationItemDto } from './create-publication-item.dto';
import { UpdatePublicationItemDto } from './update-publication-item.dto';

export class BulkUpdatePublicationsDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreatePublicationItemDto)
  itemsToCreate?: CreatePublicationItemDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdatePublicationItemDto)
  itemsToUpdate?: UpdatePublicationItemDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  itemIdsToDelete?: string[];
}
