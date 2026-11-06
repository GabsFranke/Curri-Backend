import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Max, Min } from 'class-validator';

/** How the CV photo is placed in its frame. */
export class PhotoFocusDto {
  @ApiProperty({
    description:
      'The point of the photo at the canvas centre, as a fraction of its width',
    minimum: 0,
    maximum: 1,
    example: 0.5,
  })
  @IsNumber()
  @Min(0)
  @Max(1)
  x: number;

  @ApiProperty({
    description:
      'The point of the photo at the canvas centre, as a fraction of its height',
    minimum: 0,
    maximum: 1,
    example: 0.38,
  })
  @IsNumber()
  @Min(0)
  @Max(1)
  y: number;

  @ApiProperty({
    description:
      'How close: 1 just covers the frame, below 1 shows the whole photo smaller, 3 is three times that',
    minimum: 0.4,
    maximum: 3,
    example: 1,
  })
  @IsNumber()
  @Min(0.4)
  @Max(3)
  zoom: number;
}
