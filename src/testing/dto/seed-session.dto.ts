import { IsNotEmpty, IsNumber, Max, Min } from 'class-validator';

export class SeedSessionDto {
  @IsNumber()
  @IsNotEmpty()
  @Min(1)
  @Max(99)
  targetPercentage: number;
}
