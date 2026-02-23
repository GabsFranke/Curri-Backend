import { ApiProperty } from '@nestjs/swagger';
import type { ProfileImportType } from '../../schemas/profile-import.schema';;

export class ProfileImportDto {
  @ApiProperty({
    description: 'A natural language summary of the changes.',
    example: 'I found a new role and updated your skills.',
  })
  summary: string;

  @ApiProperty({
    description: 'Data for items that are entirely new.',
  })
  newItems: ProfileImportType;

  @ApiProperty({
    description: 'Data for items that are updates to existing entries.',
  })
  updatedItems: ProfileImportType;
}
