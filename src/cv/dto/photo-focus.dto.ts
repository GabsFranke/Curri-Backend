import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Max, Min } from 'class-validator';

/** What goes in the centre of the CV photo, and how close. */
export class PhotoFocusDto {
  @ApiProperty({
    description: 'Centre, as a fraction of the width',
    minimum: 0.05,
    maximum: 0.95,
    example: 0.5,
  })
  @IsNumber()
  @Min(0.05)
  @Max(0.95)
  x: number;

  @ApiProperty({
    description: 'Centre, as a fraction of the height',
    minimum: 0.05,
    maximum: 0.95,
    example: 0.38,
  })
  @IsNumber()
  @Min(0.05)
  @Max(0.95)
  y: number;

  @ApiProperty({
    description: 'How close: 1 is the whole photo, 3 a third of it',
    minimum: 1,
    maximum: 3,
    example: 1,
  })
  @IsNumber()
  @Min(1)
  @Max(3)
  zoom: number;
}
