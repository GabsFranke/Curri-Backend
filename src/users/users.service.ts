import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AppUser, Prisma } from '@prisma/client';
import { LoggerService } from '../logger/logger.service';
import {
  CreateTutorialEventDto,
  TutorialEventType,
} from './dto/tutorial-event.dto';
import { UpdatePreferencesDto } from './dto/update-preferences.dto';
import { BillingService } from '../billing/billing.service';
import { mergeWith } from 'lodash';

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly billingService: BillingService,
  ) {}

  /**
   * Finds a user by their Auth0 ID. If the user doesn't exist, it creates a new one.
   * This method is typically called during the JWT validation process after a user logs in via Auth0.
   * Handles race conditions where multiple requests try to create the same user simultaneously.
   * Also grants promotional credit if user came from waitlist.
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

      // Check if user came from waitlist and hasn't received promotional credit yet
      const waitlistEntry = await this.prisma.waitlistEntry.findUnique({
        where: { 
          auth0_user_id: auth0UserId,
        },
      });

      if (
        waitlistEntry && 
        !waitlistEntry.promotional_credit_granted && 
        waitlistEntry.promotional_credit_cents > 0
      ) {
        this.logger.log(
          `Granting ${waitlistEntry.promotional_credit_cents} cents promotional credit to ${auth0UserId}`,
        );

        // Grant promotional credit
        await this.billingService.addBalance(
          auth0UserId,
          waitlistEntry.promotional_credit_cents,
          {
            description: `Welcome bonus - Early waitlist user`,
            isPromotional: true,
          }
        );

        // Mark as granted to prevent double-crediting
        await this.prisma.waitlistEntry.update({
          where: { id: waitlistEntry.id },
          data: { promotional_credit_granted: true },
        });

        this.logger.log(
          `Successfully granted ${waitlistEntry.promotional_credit_cents} cents promotional credit to ${auth0UserId}`,
        );
      }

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
   * Gets current user information with credit balance included.
   * @param auth0UserId The unique identifier for the user from Auth0.
   * @returns The AppUser with creditBalance field added.
   * @throws Error if user not found or Prisma operations fail.
   */
  async getCurrentUserWithBalance(
    auth0UserId: string,
  ): Promise<AppUser & { creditBalance: number }> {
    this.logger.debug(`Getting user with balance for Auth0 ID: ${auth0UserId}`);

    const user = await this.findByAuth0Id(auth0UserId);
    if (!user) {
      throw new NotFoundException(
        `User not found for Auth0 ID: ${auth0UserId}`,
      );
    }

    const balance = await this.billingService.getBalance(auth0UserId);

    return {
      ...user,
      creditBalance: Number(balance),
    };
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

  /**
   * Updates user preferences by merging new preferences with existing ones.
   * @param auth0UserId The Auth0 ID of the user to update.
   * @param preferences The preferences object to merge with existing preferences.
   * @returns The updated AppUser.
   * @throws NotFoundException if the user with the given Auth0 ID is not found.
   * @throws Error if Prisma operations fail.
   */
  async updatePreferences(
    auth0UserId: string,
    preferences: UpdatePreferencesDto,
  ): Promise<AppUser> {
    this.logger.debug(
      `Attempting to update preferences for Auth0 User ID: ${auth0UserId}`,
    );
    try {
      // First, get the current user to access existing preferences
      const currentUser = await this.prisma.appUser.findUnique({
        where: { auth0_user_id: auth0UserId },
      });

      if (!currentUser) {
        throw new NotFoundException(
          `User with Auth0 ID ${auth0UserId} not found.`,
        );
      }

      // Deep merge existing preferences with new preferences using lodash
      const existingPreferences =
        (currentUser.preferences as Record<string, unknown>) || {};
      const preferencesObj = preferences as Record<string, unknown>;
      const mergedPreferences = mergeWith(
        {},
        existingPreferences,
        preferencesObj,
        (objValue: unknown, srcValue: unknown) => {
          // For arrays, replace instead of merging
          if (Array.isArray(srcValue)) {
            return srcValue as unknown[];
          }
          return undefined; // Use default merge behavior for objects
        },
      );

      const updatedUser = await this.prisma.appUser.update({
        where: { auth0_user_id: auth0UserId },
        data: { preferences: mergedPreferences as Prisma.InputJsonValue },
      });

      this.logger.log(
        `Successfully updated preferences for Auth0 User ID: ${auth0UserId}`,
      );
      return updatedUser;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025' // Record to update not found
      ) {
        this.logger.warn(
          `User not found with Auth0 ID: ${auth0UserId} when trying to update preferences.`,
        );
        throw new NotFoundException(
          `User with Auth0 ID ${auth0UserId} not found.`,
        );
      }
      this.logger.error(
        `Error updating preferences for Auth0 User ID ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error; // Re-throw other Prisma errors or unexpected errors
    }
  }

  /**
   * Creates a tutorial event for analytics tracking.
   * @param auth0UserId The Auth0 ID of the user.
   * @param eventData The tutorial event data.
   * @returns The created TutorialEvent.
   */
  async createTutorialEvent(
    auth0UserId: string,
    eventData: CreateTutorialEventDto,
  ) {
    this.logger.debug(
      `Creating tutorial event for Auth0 User ID: ${auth0UserId}`,
    );
    try {
      const tutorialEvent = await this.prisma.tutorialEvent.create({
        data: {
          auth0_user_id: auth0UserId,
          event_type: eventData.eventType,
          step: eventData.step,
          metadata: (eventData.metadata || {}) as Prisma.InputJsonValue,
        },
      });

      this.logger.log(
        `Successfully created tutorial event ${eventData.eventType} for step ${eventData.step} (User: ${auth0UserId})`,
      );
      return tutorialEvent;
    } catch (error) {
      this.logger.error(
        `Error creating tutorial event for Auth0 User ID ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Gets tutorial events for a user, optionally filtered by event type.
   * @param auth0UserId The Auth0 ID of the user.
   * @param eventType Optional event type filter.
   * @returns Array of tutorial events.
   */
  async getTutorialEvents(auth0UserId: string, eventType?: TutorialEventType) {
    this.logger.debug(
      `Getting tutorial events for Auth0 User ID: ${auth0UserId}`,
    );
    try {
      const events = await this.prisma.tutorialEvent.findMany({
        where: {
          auth0_user_id: auth0UserId,
          ...(eventType && { event_type: eventType }),
        },
        orderBy: {
          timestamp: 'desc',
        },
      });

      this.logger.debug(
        `Found ${events.length} tutorial events for Auth0 User ID: ${auth0UserId}`,
      );
      return events;
    } catch (error) {
      this.logger.error(
        `Error getting tutorial events for Auth0 User ID ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }
  // TODO: Add other necessary user management methods (e.g., delete) later
}
