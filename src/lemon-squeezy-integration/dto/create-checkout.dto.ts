import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsNumber,
  Min,
} from 'class-validator';

/**
 * DTO for creating a one-time purchase checkout
 */
export class CreateCheckoutDto {
  @IsString()
  @IsNotEmpty()
  variantId: string;

  @IsNumber()
  @Min(1)
  @IsOptional()
  quantity?: number;
}

/**
 * DTO for creating a subscription checkout
 */
export class CreateSubscriptionCheckoutDto {
  @IsString()
  @IsNotEmpty()
  variantId: string;
}
