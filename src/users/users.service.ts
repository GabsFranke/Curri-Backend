import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AppUser, Prisma } from '@prisma/client'; // Import the generated type and Prisma
import { LoggerService } from '../logger/logger.service';

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Finds a user by their Auth0 ID. If the user doesn't exist, it creates a new one.
   * This method is typically called during the JWT validation process after a user logs in via Auth0.
   * Handles race conditions where multiple requests try to create the same user simultaneously.
   * @param auth0UserId The unique identifier for the user from Auth0.
   * @param email The email address of the user, typically obtained from Auth0 claims.
   * @returns The found or newly created AppUser.
   * @throws Error if Prisma operations fail.
   */
  async findOrCreate(auth0UserId: string, email: string): Promise<AppUser> {
    this.logger.debug(
      `Attempting to find or create user for Auth0 ID: ${auth0UserId}, Email: ${email}`,
    );
    try {
      const user = await this.prisma.appUser.upsert({
        where: { auth0_user_id: auth0UserId },
        update: {}, // No fields to update if user is found
        create: {
          auth0_user_id: auth0UserId,
          email: email,
        },
      });

      this.logger.debug(
        `Successfully found or created user with Auth0 ID: ${user.auth0_user_id}`,
      );

      return user;
    } catch (error) {
      // Handle race condition: if unique constraint fails, another request created the user
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' // Unique constraint violation
      ) {
        this.logger.debug(
          `Race condition detected for Auth0 ID ${auth0UserId}, fetching existing user`,
        );
        // Fetch the user that was created by the concurrent request
        const existingUser = await this.prisma.appUser.findUnique({
          where: { auth0_user_id: auth0UserId },
        });
        if (existingUser) {
          return existingUser;
        }
      }

      this.logger.error(
        `Error in findOrCreate for Auth0 ID ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      // Re-throw the error to be handled by the caller or a global exception filter
      throw error;
    }
  }

  /**
   * Finds a user by their Auth0 ID.
   * @param auth0UserId The unique identifier for the user from Auth0.
   * @returns The AppUser if found, otherwise null.
   * @throws Error if Prisma operations fail.
   */
  async findByAuth0Id(auth0UserId: string): Promise<AppUser | null> {
    this.logger.debug(`Attempting to find user by Auth0 ID: ${auth0UserId}`);
    try {
      const user = await this.prisma.appUser.findUnique({
        where: { auth0_user_id: auth0UserId },
      });
      if (user) {
        this.logger.debug(`Found user with Auth0 ID: ${user.auth0_user_id}`);
      } else {
        this.logger.debug(`User not found for Auth0 ID: ${auth0UserId}`);
      }
      return user;
    } catch (error) {
      this.logger.error(
        `Error in findByAuth0Id for Auth0 ID ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Updates the Paddle Customer ID for a user identified by their Auth0 ID.
   * @param auth0UserId The Auth0 ID of the user to update.
   * @param paddleCustomerId The Paddle Customer ID to set.
   * @returns The updated AppUser.
   * @throws NotFoundException if the user with the given Auth0 ID is not found.
   * @throws Error if Prisma operations fail.
   */
  async updateUserPaddleCustomerId(
    auth0UserId: string,
    paddleCustomerId: string,
  ): Promise<AppUser> {
    this.logger.debug(
      `Attempting to update Paddle Customer ID for Auth0 User ID: ${auth0UserId} to ${paddleCustomerId}`,
    );
    try {
      const updatedUser = await this.prisma.appUser.update({
        where: { auth0_user_id: auth0UserId },
        data: { paddle_customer_id: paddleCustomerId },
      });
      this.logger.log(
        `Successfully updated Paddle Customer ID for Auth0 User ID: ${auth0UserId} (Auth0 ID: ${updatedUser.auth0_user_id})`,
      );
      return updatedUser;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025' // Record to update not found
      ) {
        this.logger.warn(
          `User not found with Auth0 ID: ${auth0UserId} when trying to update Paddle Customer ID.`,
        );
        throw new NotFoundException(
          `User with Auth0 ID ${auth0UserId} not found.`,
        );
      }
      this.logger.error(
        `Error updating Paddle Customer ID for Auth0 User ID ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error; // Re-throw other Prisma errors or unexpected errors
    }
  }
  // TODO: Add other necessary user management methods (e.g., delete) later
}
