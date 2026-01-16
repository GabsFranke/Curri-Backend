import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';

/**
 * Guard to validate API key from Authorization header
 * Used for Auth0 Action authentication
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly configService: ConfigService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    // Check if route is marked as public
    const isPublic = this.reflector.getAllAndOverride<boolean>('isPublic', [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
    }>();
    const authHeader = request.headers['authorization'];

    if (!authHeader) {
      throw new UnauthorizedException('API key is required');
    }

    // Extract token from "Bearer <token>" format
    const authHeaderStr = Array.isArray(authHeader)
      ? authHeader[0]
      : authHeader;
    const [scheme, token] = authHeaderStr.split(' ');

    if (scheme !== 'Bearer' || !token) {
      throw new UnauthorizedException('Invalid authorization header format');
    }

    // Get expected API key from environment
    const expectedApiKey = this.configService.get<string>(
      'AUTH0_ACTION_API_KEY',
    );

    if (!expectedApiKey) {
      throw new Error(
        'AUTH0_ACTION_API_KEY not configured in environment variables',
      );
    }

    // Validate API key
    if (token !== expectedApiKey) {
      throw new UnauthorizedException('Invalid API key');
    }

    return true;
  }
}
