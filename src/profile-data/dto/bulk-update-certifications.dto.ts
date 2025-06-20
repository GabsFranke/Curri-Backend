import { Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, ValidateNested } from 'class-validator';
import { CreateCertificationItemDto } from './create-certification-item.dto';
import { UpdateCertificationItemDto } from './update-certification-item.dto';

export class BulkUpdateCertificationsDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateCertificationItemDto)
  itemsToCreate?: CreateCertificationItemDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateCertificationItemDto)
  itemsToUpdate?: UpdateCertificationItemDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  itemIdsToDelete?: string[];
}
