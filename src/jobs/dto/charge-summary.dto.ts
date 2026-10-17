import { ApiProperty } from '@nestjs/swagger';

/** What a billed request cost (contract 3.1 `ChargeSummary`). */
export class ChargeSummaryDto {
  @ApiProperty({ description: 'true when the request was not billed' })
  free: boolean;

  @ApiProperty({
    description: 'USD cents charged (up to 4 decimals), 0 when free',
  })
  costCents: number;

  @ApiProperty()
  promptTokens: number;

  @ApiProperty()
  completionTokens: number;
}
