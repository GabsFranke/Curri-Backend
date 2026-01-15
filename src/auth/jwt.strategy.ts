import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy, JwtFromRequestFunction } from 'passport-jwt';
import { AppUser } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { UsersService } from '../users/users.service';
import { JwksService } from './jwks.service';
import { Request } from 'express';
import { LoggerService } from 'src/logger/logger.service';

const fromUrl = (request: Request): string | null => {
  if (request?.params?.token) {
    return request.params.token;
  }
  return null;
};

interface JwtHeader {
  kid?: string;
  alg?: string;
  typ?: string;
}

interface JwtPayload {
  iss?: string;
  sub?: string;
  aud?: string[] | string;
  exp?: number;
  nbf?: number;
  iat?: number;
  jti?: string;
  [key: string]: unknown; // For custom claims like 'https://api.curri-ai.com/email'
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly emailClaimName: string;

  constructor(
    private configService: ConfigService,
    private usersService: UsersService,
    private jwksService: JwksService,
    private readonly logger: LoggerService,
  ) {
    const issuerUrl = configService.get<string>('AUTH0_ISSUER_URL');
    const audience = configService.get<string>('AUTH0_AUDIENCE');
    const apiNamespace =
      configService.get<string>('AUTH0_API_NAMESPACE') ||
      'https://api.curri-ai.com';

    const jwtFromRequestFunction: JwtFromRequestFunction =
      ExtractJwt.fromExtractors([
        ExtractJwt.fromAuthHeaderAsBearerToken(),
        fromUrl,
      ]);

    super({
      secretOrKeyProvider: (
        request: Request,
        rawJwtToken: string,
        done: (err: Error | null, secretOrKey?: string | Buffer) => void,
      ) => {
        let kid: string | undefined;
        let parsedHeader: JwtHeader;

        // this.logger.debug(
        //   `Raw JWT Token received in secretOrKeyProvider: ${rawJwtToken}`,
        // );

        if (!rawJwtToken) {
          this.logger.error('No JWT token provided.');
          const err = new UnauthorizedException('No token provided.');
          return done(err, undefined);
        }

        try {
          const tokenParts = rawJwtToken.split('.');
          if (tokenParts.length < 2) {
            this.logger.error(
              `Invalid JWT token format. Token: ${rawJwtToken}`,
            );
            const err = new UnauthorizedException('Invalid token format.');
            return done(err, undefined);
          }
          const headerString = Buffer.from(
            tokenParts[0],
            'base64url',
          ).toString();
          // this.logger.debug(`Decoded header string: ${headerString}`);
          parsedHeader = JSON.parse(headerString) as JwtHeader;
          // this.logger.debug(
          //   `Parsed JWT Header: ${JSON.stringify(parsedHeader)}`,
          // );
          kid = parsedHeader.kid;
        } catch (e) {
          this.logger.error(
            'Failed to decode JWT header or parse it to get KID.',
            e instanceof Error ? e.stack : String(e),
          );
          this.logger.error(
            `Problematic rawJwtToken for header decoding was: ${rawJwtToken}`,
          );
          const err = new UnauthorizedException(
            'Failed to decode JWT header or parse it.',
          );
          return done(err, undefined);
        }

        // this.logger.debug(`Extracted KID: ${kid ?? 'N/A'} from token header.`);

        if (!kid) {
          this.logger.error('No KID found in token header.');
          const err = new UnauthorizedException('No KID found in token header');
          return done(err, undefined);
        }

        this.jwksService
          .getSigningKey(kid)
          .then((key) => {
            // this.logger.debug(
            //   `Signing key successfully retrieved for KID: ${kid}`,
            // );
            done(null, key);
          })
          .catch((jwksErr: unknown) => {
            const errorMessage =
              jwksErr instanceof Error ? jwksErr.message : String(jwksErr);
            const errorStack =
              jwksErr instanceof Error ? jwksErr.stack : undefined;
            this.logger.error(
              `Error retrieving signing key for KID ${kid}: ${errorMessage}`,
              errorStack,
            );
            const passportError = new UnauthorizedException(
              `Error retrieving signing key: ${errorMessage}`,
            );
            done(passportError, undefined);
          });
      },
      jwtFromRequest: jwtFromRequestFunction,
      audience: audience,
      issuer: issuerUrl,
      algorithms: ['RS256'],
    });

    // Set the email claim name based on the API namespace
    // Must be after super() call since we're accessing 'this'
    this.emailClaimName = `${apiNamespace}/email`;

    this.logger.setPath('auth');

    this.logger.log('Initialized.');
    // this.logger.debug(`Configured Issuer URL: ${issuerUrl}`);
    // this.logger.debug(`Configured Audience: ${audience}`);
  }

  async validate(payload: JwtPayload): Promise<AppUser> {
    const sub = payload.sub;
    const emailFromClaim = payload[this.emailClaimName];

    // this.logger.debug(
    //   `Validating payload for sub: ${sub ?? 'N/A'}. Attempting to use email from claim: "${this.emailClaimName}"`,
    // );

    if (typeof sub !== 'string' || !sub) {
      this.logger.error(
        `'sub' (subject) claim is missing or not a string in the token. Payload: ${JSON.stringify(payload)}`,
      );
      throw new UnauthorizedException(
        'Subject claim (sub) is missing or invalid in token.',
      );
    }

    if (typeof emailFromClaim !== 'string' || !emailFromClaim) {
      this.logger.error(
        `Email custom claim ("${this.emailClaimName}") is missing, not a string, or undefined in the access token for sub: ${sub}. ` +
          `Ensure Auth0 Action is configured correctly and deployed to the Login flow. ` +
          `Payload received: ${JSON.stringify(payload)}`,
      );
      throw new UnauthorizedException(
        `User email not found in token via claim "${this.emailClaimName}". Ensure your Auth0 Action for adding custom claims is working.`,
      );
    }

    const user = await this.usersService.findOrCreate(sub, emailFromClaim);

    if (!user) {
      this.logger.warn(
        `User not found or created by UsersService for sub: ${sub}`,
      );
      throw new UnauthorizedException(
        `User with sub ${sub} could not be processed.`,
      );
    }

    // this.logger.debug(
    //   `Payload validated. User Auth0 ID: ${user.auth0_user_id}`,
    // );

    return user;
  }
}
