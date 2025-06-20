import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty } from 'class-validator';

export class ProfileLinkDto {
  @ApiProperty({ description: 'The key for the link (e.g., "linkedin").' })
  @IsString()
  @IsNotEmpty()
  key: string;

  @ApiProperty({ description: 'The URL for the link.' })
  @IsString()
  @IsNotEmpty()
  value: string;
}
