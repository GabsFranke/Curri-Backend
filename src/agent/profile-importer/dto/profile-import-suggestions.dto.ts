import { ApiProperty } from '@nestjs/swagger';
import { SuggestionsType } from '../../schemas/suggestions.schema';

export class ProfileImportSuggestionsDto {
  @ApiProperty({
    description: 'A natural language summary of the changes.',
    example: 'I found a new role and updated your skills.',
  })
  summary: string;

  @ApiProperty({
    description: 'Data for items that are entirely new.',
  })
  newItems: SuggestionsType;

  @ApiProperty({
    description: 'Data for items that are updates to existing entries.',
  })
  updatedItems: SuggestionsType;
}
