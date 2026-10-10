import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Matches } from 'class-validator';
import { toCurrencyCode } from '../../../dto/dto-transforms';
import {
  CURRENCY_CODE_PATTERN,
  SALARY_FILTER_PERIODS,
} from '../../../dto/job-search-filters.dto';
import type { SalaryFilterPeriod } from '../../../dto/job-search-filters.dto';

/** `GET /dashboard/jobs/salary-options` query. */
export class SalaryOptionsQueryDto {
  @ApiPropertyOptional({
    description:
      'ISO 4217 code of the suggestions; default the currency of the first draft Location (USD without one). One with no exchange rate answers 400 UNKNOWN_CURRENCY.',
    example: 'ARS',
  })
  @IsOptional()
  @Transform(toCurrencyCode)
  @IsString()
  @Matches(CURRENCY_CODE_PATTERN, {
    message: 'currency must be an ISO 4217 code',
  })
  currency?: string;

  @ApiPropertyOptional({
    description: 'The period of the suggestions. Default year.',
    enum: [...SALARY_FILTER_PERIODS],
  })
  @IsOptional()
  @IsIn(SALARY_FILTER_PERIODS)
  period?: SalaryFilterPeriod;
}

/** `GET /dashboard/jobs/salary-options` response. */
export class SalaryOptionsResponseDto {
  @ApiProperty({
    description:
      "The currency of the user's first draft Location (a static country table), USD without a Location or when that currency has no exchange rate",
    example: 'ARS',
  })
  defaultCurrency: string;

  @ApiProperty({
    type: [String],
    description:
      'ISO 4217 codes with an exchange rate, USD first then alphabetical. Codes only: rates are never sent (their terms forbid passing them on).',
    example: ['USD', 'ARS', 'BRL', 'EUR'],
  })
  currencies: string[];

  @ApiProperty({
    type: [Number],
    description:
      'Five minimum amounts in the requested currency and period, equal to USD 20,000, 35,000, 50,000, 80,000 and 120,000 a year, each rounded to 2 significant figures',
    example: [2_500_000, 4_400_000, 6_300_000, 10_000_000, 15_000_000],
  })
  suggestions: number[];
}
