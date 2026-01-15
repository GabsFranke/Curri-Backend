import { UseGuards, applyDecorators } from '@nestjs/common';
import { ApiKeyGuard } from '../guards/api-key.guard';
import { ApiBearerAuth, ApiSecurity } from '@nestjs/swagger';

/**
 * Decorator to require API key authentication
 * Used for Auth0 Action endpoints
 */
export function ApiKeyAuth() {
  return applyDecorators(
    UseGuards(ApiKeyGuard),
    ApiBearerAuth('api-key'),
    ApiSecurity('api-key'),
  );
}
