import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { expressJwtSecret } from 'jwks-rsa';
import { ConfigService } from '@nestjs/config'; // Assuming ConfigService is available

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private configService: ConfigService) {
    super({
      secretOrKeyProvider: expressJwtSecret({
        cache: true,
        rateLimit: true,
        jwksRequestsPerMinute: 5,
        jwksUri: `${configService.get<string>('AUTH0_ISSUER_URL')}.well-known/jwks.json`, // Fetch JWKS from Auth0
      }),

      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      audience: configService.get<string>('AUTH0_AUDIENCE'), // Your Auth0 API Audience
      issuer: configService.get<string>('AUTH0_ISSUER_URL'), // Your Auth0 Domain
      algorithms: ['RS256'], // Algorithm used by Auth0
    });
  }

  // This method is called after the token is validated
  // The payload is the decoded JWT payload
  async validate(payload: any) {
    // TODO: In a later step, integrate with UsersService to find/create the user
    // For now, just return the payload or a subset of it
    return payload; // Or return { userId: payload.sub, email: payload.email, ... }
  }
}
