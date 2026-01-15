import { ApiProperty } from '@nestjs/swagger';

export class ValidateTokenResponseDto {
  @ApiProperty({
    description: 'Whether the token is valid',
    example: true,
  })
  valid: boolean;

  @ApiProperty({
    description: 'Email address associated with the token (if valid)',
    example: 'user@example.com',
    required: false,
  })
  email?: string;
}
