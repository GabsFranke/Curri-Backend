import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ManagementClient } from 'auth0';
import { LoggerService } from '../logger/logger.service';
import * as crypto from 'crypto';

@Injectable()
export class Auth0ManagementService {
  private managementClient: ManagementClient;

  constructor(
    private configService: ConfigService,
    private logger: LoggerService,
  ) {
    this.logger.setPath('Auth0ManagementService');

    const domain = this.configService.get<string>('AUTH0_M2M_DOMAIN');
    const clientId = this.configService.get<string>('AUTH0_M2M_CLIENT_ID');
    const clientSecret = this.configService.get<string>(
      'AUTH0_M2M_CLIENT_SECRET',
    );

    if (!domain || !clientId || !clientSecret) {
      this.logger.error(
        'Auth0 Management API credentials not configured. Set AUTH0_M2M_DOMAIN, AUTH0_M2M_CLIENT_ID, and AUTH0_M2M_CLIENT_SECRET',
      );
      throw new Error('Auth0 Management API not configured');
    }

    this.managementClient = new ManagementClient({
      domain,
      clientId,
      clientSecret,
    });

    this.logger.log('Auth0 Management API initialized');
  }

  /**
   * Create a new Auth0 user
   */
  async createUser(email: string, name?: string): Promise<string> {
    try {
      this.logger.log(`Creating Auth0 user for email: ${email}`);

      // Generate a secure random password (user will reset it via email)
      const tempPassword = this.generateSecurePassword();

      const user = await this.managementClient.users.create({
        email,
        password: tempPassword,
        name: name || email.split('@')[0],
        connection: 'Username-Password-Authentication',
        email_verified: true, // Mark as verified since they came through invite
        verify_email: false, // Don't send verification email
      });

      // Log the response structure to debug
      this.logger.debug(
        `Auth0 create user response: ${JSON.stringify(user, null, 2)}`,
      );

      // The response structure might be user.data or just user
      const userId =
        (user as { data?: { user_id?: string }; user_id?: string }).data
          ?.user_id || (user as { user_id?: string }).user_id;

      if (!userId) {
        this.logger.error(
          `No user_id in response. Full response: ${JSON.stringify(user, null, 2)}`,
        );
        throw new Error('User created but no user_id returned');
      }

      this.logger.log(`Auth0 user created: ${userId}`);
      return userId;
    } catch (error) {
      // Log detailed error information
      this.logger.error(`Failed to create Auth0 user for ${email}:`);
      this.logger.error(`Error type: ${typeof error}`);
      this.logger.error(
        `Error message: ${error instanceof Error ? error.message : 'No message'}`,
      );
      this.logger.error(
        `Error name: ${error instanceof Error ? error.name : 'No name'}`,
      );
      this.logger.error(
        `Error statusCode: ${(error as { statusCode?: number }).statusCode || 'No statusCode'}`,
      );
      this.logger.error(`Full error object: ${JSON.stringify(error, null, 2)}`);

      if (error instanceof Error) {
        this.logger.error(`Stack trace: ${error.stack}`);
      }

      // Check for specific Auth0 errors
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      if (
        errorMessage.includes('user already exists') ||
        errorMessage.includes('The user already exists')
      ) {
        throw new InternalServerErrorException(
          'An account with this email already exists.',
        );
      }

      throw new InternalServerErrorException(
        `Failed to create user account: ${errorMessage}`,
      );
    }
  }

  /**
   * Generate a secure random password
   * This is a temporary password that will be reset via email
   */
  private generateSecurePassword(): string {
    const length = 32;
    const charset =
      'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*';
    let password = '';

    for (let i = 0; i < length; i++) {
      const randomIndex = crypto.randomInt(0, charset.length);
      password += charset[randomIndex];
    }

    return password;
  }

  /**
   * Send password reset email to user
   */
  async sendPasswordResetEmail(email: string): Promise<string> {
    try {
      this.logger.log(`Sending password reset email to: ${email}`);

      // Use user_id instead of connection_id + email
      // First, we need to get the user to find their user_id
      const users = await this.managementClient.users.listUsersByEmail({
        email: email.toLowerCase(),
      });

      if (!users || users.length === 0) {
        throw new Error(`User not found: ${email}`);
      }

      const userId = users[0].user_id;
      if (!userId) {
        throw new Error(`User ID not found for: ${email}`);
      }

      const ticket = await this.managementClient.tickets.changePassword({
        user_id: userId,
        // result_url can be set to redirect after password reset
      });

      this.logger.debug(
        `Password reset ticket response: ${JSON.stringify(ticket, null, 2)}`,
      );

      // Extract the ticket URL from the response
      const ticketUrl = ticket.ticket;

      if (!ticketUrl) {
        throw new Error('No ticket URL returned from Auth0');
      }

      this.logger.log(
        `Password reset ticket created for ${email}: ${ticketUrl}`,
      );

      // Return the ticket URL so the caller can send a custom email
      return ticketUrl;
    } catch (error) {
      this.logger.error(`Failed to send password reset email to ${email}:`);
      this.logger.error(`Error type: ${typeof error}`);
      this.logger.error(
        `Error message: ${error instanceof Error ? error.message : 'No message'}`,
      );
      this.logger.error(
        `Error name: ${error instanceof Error ? error.name : 'No name'}`,
      );
      this.logger.error(
        `Error statusCode: ${(error as { statusCode?: number }).statusCode || 'No statusCode'}`,
      );
      this.logger.error(`Full error object: ${JSON.stringify(error, null, 2)}`);

      if (error instanceof Error) {
        this.logger.error(`Stack trace: ${error.stack}`);
      }

      throw new InternalServerErrorException(
        'Failed to send password setup email. Please try again.',
      );
    }
  }

  /**
   * Delete an Auth0 user
   */
  async deleteUser(auth0UserId: string): Promise<void> {
    try {
      this.logger.log(`Deleting Auth0 user: ${auth0UserId}`);

      await this.managementClient.users.delete(auth0UserId);

      this.logger.log(`Auth0 user deleted: ${auth0UserId}`);
    } catch (error) {
      this.logger.error(
        `Failed to delete Auth0 user ${auth0UserId}:`,
        error instanceof Error ? error.stack : String(error),
      );
      // Don't throw - this is cleanup, not critical
    }
  }

  /**
   * Check if user exists in Auth0
   */
  async userExists(email: string): Promise<boolean> {
    try {
      const users = await this.managementClient.users.listUsersByEmail({
        email: email.toLowerCase(), // Auth0 stores emails in lowercase
      });

      return users.length > 0;
    } catch (error) {
      this.logger.error(
        `Failed to check if user exists: ${email}`,
        error instanceof Error ? error.stack : String(error),
      );
      return false;
    }
  }
}
