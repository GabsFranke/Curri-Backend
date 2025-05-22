import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
// import { expressJwtSecret } from 'jwks-rsa'; // No longer using expressJwtSecret directly here
import { ConfigService } from '@nestjs/config';
import { UsersService } from '../users/users.service';
import { JwksService } from './jwks.service'; // Import JwksService
import { Logger } from '@nestjs/common'; // Import Logger

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly logger = new Logger(JwtStrategy.name);

  constructor(
    private configService: ConfigService,
    private usersService: UsersService,
    private jwksService: JwksService, // Inject JwksService
  ) {
    const issuerUrl = configService.get<string>('AUTH0_ISSUER_URL');
    const audience = configService.get<string>('AUTH0_AUDIENCE');

    super({
      secretOrKeyProvider: (request, rawJwtToken, done) => {
        let kid: string;
        let parsedHeader: any;

        // this.logger.debug(
        //   `[JwtStrategy] Raw JWT Token received in secretOrKeyProvider: ${rawJwtToken}`,
        // );

        try {
          const headerString = Buffer.from(
            rawJwtToken.split('.')[0],
            'base64url',
          ).toString();
          // this.logger.debug(
          //   `[JwtStrategy] Decoded header string: ${headerString}`,
          // );
          parsedHeader = JSON.parse(headerString);
          // this.logger.debug(
          //   `[JwtStrategy] Parsed JWT Header: ${JSON.stringify(parsedHeader)}`,
          // );
          kid = parsedHeader.kid;
        } catch (e) {
          this.logger.error(
            '[JwtStrategy] Failed to decode JWT header or parse it to get KID.',
            e.stack,
          );
          this.logger.error(
            `[JwtStrategy] Problematic rawJwtToken for header decoding was: ${rawJwtToken}`,
          );
          return done(
            new Error('Failed to decode JWT header or parse it.'),
            null,
          );
        }

        this.logger.debug(
          `[JwtStrategy] Extracted KID: ${kid} from token header.`,
        );

        if (!kid) {
          this.logger.error('[JwtStrategy] No KID found in token header.');
          return done(new Error('No KID found in token header'), null);
        }

        this.jwksService
          .getSigningKey(kid)
          .then((key) => {
            this.logger.debug(
              `[JwtStrategy] Signing key successfully retrieved for KID: ${kid}`,
            );
            done(null, key);
          })
          .catch((err) => {
            this.logger.error(
              `[JwtStrategy] Error retrieving signing key for KID ${kid}: ${err.message}`,
              err.stack,
            );
            done(err, null); // Pass the error to Passport
          });
      },
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      audience: audience,
      issuer: issuerUrl,
      algorithms: ['RS256'],
    });

    // Logging after super() call is fine
    this.logger.log('[JwtStrategy] Initialized.');
    this.logger.debug(`[JwtStrategy] Configured Issuer URL: ${issuerUrl}`);
    this.logger.debug(`[JwtStrategy] Configured Audience: ${audience}`);
  }

  async validate(payload: any): Promise<any> {
    const sub = payload.sub;
    // Define your custom claim namespace/name exactly as in your Auth0 Action
    const emailClaimName = 'https://api.talentcv.ai/email'; // Ensure this matches your Action
    const emailFromClaim = payload[emailClaimName];

    this.logger.debug(
      `[JwtStrategy] Validating payload for sub: ${sub}. Attempting to use email from claim: "${emailClaimName}"`,
    );

    if (!emailFromClaim) {
      this.logger.error(
        `[JwtStrategy] Email custom claim ("${emailClaimName}") is missing or undefined in the access token for sub: ${sub}. ` +
          `Ensure Auth0 Action is configured correctly and deployed to the Login flow. ` +
          `Payload received: ${JSON.stringify(payload)}`,
      );
      // If email is strictly required by your schema and logic, throw an error.
      // This will prevent proceeding to findOrCreate if email is essential.
      throw new Error(
        `User email not found in token via claim "${emailClaimName}".`,
      );
    }

    // The `sub` property is typically the Auth0 user ID.
    // You can add more validation here if needed, e.g., check if user is active.
    const user = await this.usersService.findOrCreate(
      sub,
      emailFromClaim, // Use the email from the custom claim
    );

    if (!user) {
      // This case should ideally not be hit if findOrCreate always returns or throws.
      // But as a safeguard:
      this.logger.warn(
        `[JwtStrategy] User not found or created by UsersService for sub: ${sub}`,
      );
      return null; // Or throw an UnauthorizedException
    }
    this.logger.debug(
      `[JwtStrategy] Payload validated. User Auth0 ID: ${user.auth0_user_id}`,
    );
    return user; // This will be attached to req.user
  }
}
