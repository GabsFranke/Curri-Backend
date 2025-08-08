import {
  Injectable,
  OnModuleInit,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as jwksClient from 'jwks-rsa';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class JwksService implements OnModuleInit {
  private client: jwksClient.JwksClient;
  private jwksUri: string;

  constructor(
    private configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('auth');
    const issuerUrl = this.configService.get<string>('AUTH0_ISSUER_URL');
    if (!issuerUrl) {
      const errorMessage =
        'AUTH0_ISSUER_URL is not configured. JwksService cannot operate.';
      this.logger.error(errorMessage);
      throw new InternalServerErrorException(errorMessage); // Fail fast if essential config is missing
    }
    this.jwksUri = `${issuerUrl}.well-known/jwks.json`;

    this.client = new jwksClient.JwksClient({
      jwksUri: this.jwksUri,
      cache: true,
      cacheMaxEntries: 5, // Number of keys to cache
      cacheMaxAge: 10 * 60 * 1000, // 10 minutes in ms
      timeout: 7000, // Timeout for fetching the JWKS
      // Example: If behind a proxy
      // requestAgentOptions: {
      //   proxy: process.env.HTTP_PROXY
      // }
    });
    // this.logger.debug(`JwksService initialized with JWKS URI: ${this.jwksUri}`);
  }

  async onModuleInit() {
    try {
      // this.logger.debug(
      //   `Attempting to pre-fetch JWKS on module init from ${this.jwksUri}`,
      // );
      const keys = await this.client.getKeys(); // Fetches all keys
      if (Array.isArray(keys) && keys.length > 0) {
        // this.logger.debug(
        //   `Successfully pre-fetched ${keys.length} keys from JWKS URI.`,
        // );
      } else if (Array.isArray(keys)) {
        // It's an array but empty
        this.logger.warn(
          `Successfully connected to JWKS URI, but no keys were returned.`,
        );
      } else {
        // Response was not an array of keys
        this.logger.warn(
          `Could not verify pre-fetched keys structure from JWKS URI. Received: ${JSON.stringify(keys)}`,
        );
      }
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error(
          `Error pre-fetching JWKS on module init from ${this.jwksUri}: ${error.message}`,
          error.stack,
        );
      } else {
        this.logger.error(
          `Error pre-fetching JWKS on module init from ${this.jwksUri}: ${String(error)}`,
        );
      }
      // Consider if this should prevent app startup or just log and continue
    }
  }

  async getSigningKey(kid: string): Promise<string> {
    // this.logger.debug(`Fetching signing key for KID: ${kid}`);
    try {
      const key = await this.client.getSigningKey(kid);
      return key.getPublicKey();
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error(
          `Error fetching signing key for KID ${kid}: ${error.message}`,
          error.stack,
        );
      } else {
        this.logger.error(
          `Error fetching signing key for KID ${kid}: ${String(error)}`,
        );
      }
      throw error; // Re-throw to allow Passport to handle it (typically as an UnauthorizedException)
    }
  }
}
