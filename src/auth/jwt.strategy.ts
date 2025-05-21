import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { expressJwtSecret } from 'jwks-rsa';
import { ConfigService } from '@nestjs/config'; // Assuming ConfigService is available
import { UsersService } from '../users/users.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService,
    private usersService: UsersService,
  ) {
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
    const user = await this.usersService.findOrCreate(
      payload.sub,
      payload.email,
    );
    return user;
  }
}
