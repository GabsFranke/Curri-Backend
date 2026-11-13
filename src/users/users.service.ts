import {
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AppUser, Prisma } from '@prisma/client';
import { LoggerService } from '../logger/logger.service';
import {
  CreateTutorialEventDto,
  TutorialEventType,
} from './dto/tutorial-event.dto';
import { UpdatePreferencesDto } from './dto/update-preferences.dto';
import { BillingService } from '../billing/billing.service';
import { LemonSqueezyService } from '../lemon-squeezy-integration/lemon-squeezy.service';
import { WelcomeBonusService } from './welcome-bonus.service';
import { mergeWith } from 'lodash';
import { MANUAL_POSTING_SOURCE } from '../jobs/shared/postings/posting.constants';
import { LangGraphCheckpointerService } from '../agent/services/langgraph-checkpointer.service';
import type { StorageService } from '../storage/storage.service.interface';
import { STORAGE_SERVICE } from '../storage/storage.service.interface';
import { sanitizeUserIdForStorage } from '../common/utils/path-sanitization.utils';
import { CHAT_ATTACHMENTS_PREFIX } from '../agent/agent-streaming/agent-streaming.constants';

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly billingService: BillingService,
    private readonly lemonSqueezyService: LemonSqueezyService,
    private readonly welcomeBonusService: WelcomeBonusService,
    private readonly checkpointer: LangGraphCheckpointerService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
  ) {}

  /**
   * Finds a user by their Auth0 ID. If the user doesn't exist, it creates a new one.
   * This method is typically called during the JWT validation process after a user logs in via Auth0.
   * Handles race conditions where multiple requests try to create the same user simultaneously.
   * Also handles the case where a user exists with the same email but different Auth0 ID (e.g., switching auth methods):
   * that login takes over the existing account only when the token says the email is verified.
   * Also grants welcome bonus if user is newly created (via separate async call to prevent blocking).
   * @param auth0UserId The unique identifier for the user from Auth0.
   * @param email The email address of the user, typically obtained from Auth0 claims.
   * @param emailVerified Whether the token says the user proved they own the email.
   * @returns The found or newly created AppUser.
   * @throws UnauthorizedException if the email belongs to another account and is not verified.
   * @throws Error if Prisma operations fail.
   */
  async findOrCreate(
    auth0UserId: string,
    email: string,
    emailVerified: boolean,
  ): Promise<AppUser> {
    this.logger.debug(
      `Attempting to find or create user for Auth0 ID: ${auth0UserId}, Email: ${email}`,
    );

    // First, try to find the user by Auth0 ID
    let user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });

    if (user) {
      // User already exists with this Auth0 ID
      this.logger.debug(
        `Found existing user with Auth0 ID: ${user.auth0_user_id}`,
      );
      return user;
    }

    // User doesn't exist with this Auth0 ID, try to create them
    this.logger.debug(
      `Creating new user with Auth0 ID: ${auth0UserId}, Email: ${email}`,
    );

    try {
      const newUser = await this.prisma.appUser.create({
        data: {
          auth0_user_id: auth0UserId,
          email: email,
        },
      });

      this.logger.debug(
        `Successfully created new user with Auth0 ID: ${newUser.auth0_user_id}`,
      );

      // User was just created, attempt to grant welcome bonus asynchronously
      // Fire and forget - don't await to not slow down the login process
      // The WelcomeBonusService has its own idempotency checks
      this.welcomeBonusService
        .grantWelcomeBonusIfEligible(auth0UserId)
        .catch((error) => {
          // Error is already logged in WelcomeBonusService, but log here too for context
          this.logger.error(
            `Failed to grant welcome bonus in findOrCreate for ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        });

      return newUser;
    } catch (createError) {
      // Handle race condition or email conflict
      if (
        createError instanceof Prisma.PrismaClientKnownRequestError &&
        createError.code === 'P2002' // Unique constraint violation
      ) {
        // Prisma 7's pg adapter reports no `meta.target`, so don't ask which
        // field conflicted: a concurrent request that won the race has the
        // Auth0 id, an existing account has the email.
        user = await this.prisma.appUser.findUnique({
          where: { auth0_user_id: auth0UserId },
        });

        if (user) {
          // Auth0 ID conflict - race condition
          this.logger.debug(
            `Race condition detected during create for Auth0 ID ${auth0UserId}, fetching existing user`,
          );
          // Don't call bonus service here - the request that created the user will handle it
          return user;
        }

        user = await this.prisma.appUser.findUnique({
          where: { email: email },
        });

        if (user) {
          // Anyone can sign up with someone else's address: without proof of
          // ownership the account stays closed to this login.
          if (!emailVerified) {
            this.logger.warn(
              `Refused Auth0 ID ${auth0UserId}: its email matches an existing account and is not verified`,
            );
            throw new UnauthorizedException(
              'Verify your email address, then sign in again.',
            );
          }
          // Email already exists - user is trying to login with a different auth method
          this.logger.warn(
            `User with email ${email} already exists but with different Auth0 ID. ` +
              `This typically happens when a user switches authentication methods (e.g., email to Google OAuth). ` +
              `Current Auth0 ID: ${auth0UserId}`,
          );
          this.logger.warn(
            `Returning existing user (Auth0 ID: ${user.auth0_user_id}) for new Auth0 ID: ${auth0UserId}. ` +
              `User should link their accounts in Auth0 or use account linking flow.`,
          );
          return user;
        }

        // This shouldn't happen, but if we can't find the user, log and throw
        this.logger.error(
          `Unique constraint violation but user not found for Auth0 ID ${auth0UserId}, Email: ${email}`,
        );
      }

      // If it's not a handled case, log and re-throw
      this.logger.error(
        `Error creating user for Auth0 ID ${auth0UserId}: ${createError instanceof Error ? createError.message : String(createError)}`,
        createError instanceof Error ? createError.stack : undefined,
      );
      throw createError;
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

  /**
   * Records user consent to Terms and Privacy Policy (GDPR compliance).
   * @param auth0UserId The Auth0 ID of the user.
   */
  async recordConsent(auth0UserId: string): Promise<void> {
    this.logger.log(`Recording consent for Auth0 User ID: ${auth0UserId}`);
    try {
      await this.prisma.appUser.update({
        where: { auth0_user_id: auth0UserId },
        data: {
          terms_accepted_at: new Date(),
          privacy_accepted_at: new Date(),
        },
      });
      this.logger.log(`Consent recorded for Auth0 User ID: ${auth0UserId}`);
    } catch (error) {
      this.logger.error(
        `Error recording consent for Auth0 User ID ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Checks if user has accepted consent.
   * @param auth0UserId The Auth0 ID of the user.
   * @returns True if user has accepted both terms and privacy policy.
   */
  async hasAcceptedConsent(auth0UserId: string): Promise<boolean> {
    try {
      const user = await this.prisma.appUser.findUnique({
        where: { auth0_user_id: auth0UserId },
        select: {
          terms_accepted_at: true,
          privacy_accepted_at: true,
        },
      });

      return !!(user?.terms_accepted_at && user?.privacy_accepted_at);
    } catch (error) {
      this.logger.error(
        `Error checking consent for Auth0 User ID ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /** A stored photo as a data URI, or null when it cannot be read: one bad file must not fail the whole export. */
  private async readPhoto(key: string | null): Promise<string | null> {
    if (!key) return null;
    try {
      return `data:image/jpeg;base64,${(await this.storage.read(key)).toString('base64')}`;
    } catch (error) {
      this.logger.warn(
        `Could not read photo ${key} for the data export: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  /**
   * Exports all user data (GDPR compliance).
   * @param auth0UserId The Auth0 ID of the user.
   * @returns Object containing all user data.
   */
  async exportUserData(auth0UserId: string): Promise<Record<string, unknown>> {
    this.logger.log(`Exporting data for Auth0 User ID: ${auth0UserId}`);
    try {
      // Get user info
      const user = await this.prisma.appUser.findUnique({
        where: { auth0_user_id: auth0UserId },
      });

      if (!user) {
        throw new NotFoundException(`User not found: ${auth0UserId}`);
      }

      // Get all profile data
      const profileVersions = await this.prisma.profileItemVersion.findMany({
        where: { auth0_user_id: auth0UserId },
      });
      // Old versions moved to the archive are the user's profile data too
      const profileArchive =
        await this.prisma.profileItemVersionArchive.findMany({
          where: { auth0_user_id: auth0UserId },
          orderBy: { archived_at: 'desc' },
        });

      // Get all CVs
      const cvs = await this.prisma.cvMetadata.findMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Get job applications, with or without a CV, each with its status
      // history oldest first ("added" first when two changes share a time)
      const applications = await this.prisma.cvApplication.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: [{ application_date: 'desc' }, { created_at: 'desc' }],
        include: {
          events: {
            orderBy: [
              { created_at: 'asc' },
              { from_status: { sort: 'asc', nulls: 'first' } },
            ],
          },
        },
      });

      // Get chat history
      const chatSessions = await this.prisma.chatSession.findMany({
        where: { auth0_user_id: auth0UserId },
        include: {
          chat_history: {
            orderBy: { timestamp: 'asc' },
          },
        },
      });

      // Get subscription info
      const subscription = await this.prisma.subscription.findFirst({
        where: { auth0_user_id: auth0UserId },
      });

      // Get billing transactions
      const transactions = await this.prisma.transaction.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: { created_at: 'desc' },
      });

      // Get usage counters
      const usageCounters = await this.prisma.usageCounter.findMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Get Jobs For You data (job_postings, the provider query log and the
      // phrase embedding cache hold no user data and are not exported)
      const savedJobSearches = await this.prisma.savedJobSearch.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: { updated_at: 'desc' },
      });
      const jobsUserSettings = await this.prisma.jobsUserSettings.findUnique({
        where: { auth0_user_id: auth0UserId },
      });
      const jobSearchRuns = await this.prisma.jobSearchRun.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: { created_at: 'desc' },
      });
      const jobMatchRuns = await this.prisma.jobMatchRun.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: { created_at: 'desc' },
      });
      const userJobStates = await this.prisma.userJobState.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: { first_found_at: 'desc' },
        include: {
          posting: {
            select: {
              source: true,
              external_id: true,
              title: true,
              company: true,
              url: true,
            },
          },
        },
      });
      // The description of a job the user pasted is their own text; other
      // postings' descriptions are public and left out.
      const pastedDescriptions = new Map(
        (
          await this.prisma.userJobState.findMany({
            where: {
              auth0_user_id: auth0UserId,
              posting: { source: MANUAL_POSTING_SOURCE },
            },
            select: {
              posting_id: true,
              posting: { select: { description: true } },
            },
          })
        ).map((row) => [row.posting_id, row.posting.description]),
      );
      const jobsFreeMatchClaim =
        await this.prisma.jobsFreeMatchClaim.findUnique({
          where: { auth0_user_id: auth0UserId },
        });
      const photo = await this.readPhoto(user.photo_storage_key);
      // Each photo key the CVs use, once, as a data URI
      const cvPhotos: Record<string, string | null> = {};
      for (const key of new Set(cvs.map((cv) => cv.photo_storage_key))) {
        if (key) cvPhotos[key] = await this.readPhoto(key);
      }

      return {
        exportDate: new Date().toISOString(),
        user: {
          auth0UserId: user.auth0_user_id,
          email: user.email,
          createdAt: user.created_at,
          preferences: user.preferences,
          termsAcceptedAt: user.terms_accepted_at,
          privacyAcceptedAt: user.privacy_accepted_at,
          photo,
          photoFocus: user.photo_focus,
        },
        profile: profileVersions,
        profileArchive: profileArchive,
        cvs: cvs,
        cvPhotos,
        applications: applications,
        chatHistory: chatSessions,
        subscription: subscription,
        transactions: transactions,
        usage: usageCounters,
        jobs: {
          savedSearches: savedJobSearches,
          settings: jobsUserSettings,
          searchRuns: jobSearchRuns,
          matchRuns: jobMatchRuns,
          jobStates: userJobStates.map(({ posting, ...state }) => ({
            ...state,
            posting: {
              source: posting.source,
              externalId: posting.external_id,
              title: posting.title,
              company: posting.company,
              url: posting.url,
              ...(pastedDescriptions.has(state.posting_id)
                ? { description: pastedDescriptions.get(state.posting_id) }
                : {}),
            },
          })),
          freeMatchClaim: jobsFreeMatchClaim,
        },
      };
    } catch (error) {
      this.logger.error(
        `Error exporting data for Auth0 User ID ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Deletes a user account permanently (GDPR compliance).
   * This will delete all user data including profile, CVs, chat history, etc.
   * Billing records are anonymized but kept for legal compliance.
   * @param auth0UserId The Auth0 ID of the user.
   */
  async deleteUser(auth0UserId: string): Promise<void> {
    this.logger.log(`Deleting account for Auth0 User ID: ${auth0UserId}`);
    try {
      // Cancel the Lemon Squeezy subscriptions first: the rows below are the
      // only link to them, so once they are gone the user would keep paying.
      // A failed cancel throws here with everything still in place, and a
      // retry cancels the rest (a cancelled one is marked, so it is skipped).
      const subscriptions = await this.prisma.subscription.findMany({
        where: {
          auth0_user_id: auth0UserId,
          status: { not: 'CANCELED' },
          cancel_at_period_end: false,
        },
        select: { subscription_id: true },
      });
      for (const { subscription_id } of subscriptions) {
        if (!subscription_id) continue;
        await this.lemonSqueezyService.cancelSubscription(subscription_id);
        await this.prisma.subscription.updateMany({
          where: { subscription_id },
          data: { cancel_at_period_end: true, canceled_at: new Date() },
        });
      }

      // Delete in order to respect foreign key constraints

      // The photo keys go first, on the user and on every CV: a later failure
      // then never leaves a key whose file is gone.
      await this.prisma.appUser.update({
        where: { auth0_user_id: auth0UserId },
        data: { photo_storage_key: null },
      });
      await this.prisma.cvMetadata.updateMany({
        where: { auth0_user_id: auth0UserId },
        data: { photo_storage_key: null, photo_focus: Prisma.DbNull },
      });

      // Delete every stored file of the user, under all three prefixes: the
      // photo and the exported PDFs (users/), the CV thumbnails, which hold the
      // photo (thumbnails/), and the files attached in chat (chat-attachments/).
      // A failure stops the delete with every row still there (only the photo
      // key is cleared), so a retry lists the remaining files again.
      const storageId = sanitizeUserIdForStorage(auth0UserId);
      for (const prefix of [
        `users/${storageId}/`,
        `thumbnails/${storageId}/`,
        `${CHAT_ATTACHMENTS_PREFIX}/${storageId}/`,
      ]) {
        const files = await this.storage.listFiles(prefix);
        for (const url of files) {
          await this.storage.delete(this.storage.getPathFromUrl(url));
        }
      }

      // Delete the LangGraph conversations (thread_id = session id, or curri:<session id>). The
      // checkpoint tables have no key to the session rows and no owner, so
      // they would outlive the account; the ids are read before the sessions
      // go (child sessions carry the user's id too). A failure stops the
      // delete with every row still there, so a retry finds the ids again.
      const sessions = await this.prisma.chatSession.findMany({
        where: { auth0_user_id: auth0UserId },
        select: { id: true },
      });
      if (sessions.length > 0) {
        const checkpointer = await this.checkpointer.getCheckpointer();
        for (const { id } of sessions) {
          await checkpointer.deleteThread(id);
          await checkpointer.deleteThread(`curri:${id}`);
        }
      }

      // Delete the shared event log of the user's chat runs. It has no foreign
      // key to the task rows, so nothing else removes it.
      await this.prisma.$executeRaw`
        DELETE FROM user_content.agent_task_events
        WHERE task_id IN (
          SELECT id FROM user_content.agent_tasks
          WHERE auth0_user_id = ${auth0UserId})`;

      // Delete the chat runs. Their session key restricts, so they go before
      // the sessions, or every user who has chatted cannot be deleted.
      await this.prisma.agentTask.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Delete chat history
      await this.prisma.chatHistory.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Delete chat sessions
      await this.prisma.chatSession.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Delete job applications (with their events), with or without a CV
      await this.prisma.cvApplication.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Delete CVs
      await this.prisma.cvMetadata.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Delete profile versions, and the old versions moved to the archive
      // (the archive has no relation to app_users, so nothing cascades to it)
      await this.prisma.profileItemVersion.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });
      await this.prisma.profileItemVersionArchive.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Delete templates (user-created ones)
      await this.prisma.template.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Delete tutorial events
      await this.prisma.tutorialEvent.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Delete usage counters
      await this.prisma.usageCounter.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Delete Jobs For You data. These tables also cascade from app_users;
      // deleting them here removes them even if a later step fails. Runs go
      // first: a worker writes job states only after its run row passes the
      // status/lease guard, so once the runs are gone no worker can re-insert
      // job states behind this delete. The jobs the user pasted are their
      // own text: those postings go before the job states that find them
      // (their state rows cascade). Every other posting and the provider
      // query log hold no user data and are left untouched.
      await this.prisma.jobSearchRun.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });
      await this.prisma.jobMatchRun.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });
      // Only the user who pasted a posting has a state row for it.
      await this.prisma.jobPosting.deleteMany({
        where: {
          source: MANUAL_POSTING_SOURCE,
          user_states: { some: { auth0_user_id: auth0UserId } },
        },
      });
      await this.prisma.userJobState.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });
      await this.prisma.jobsUserSettings.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });
      await this.prisma.savedJobSearch.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });
      await this.prisma.jobsFreeMatchClaim.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Anonymize transactions (keep for legal compliance)
      await this.prisma.transaction.updateMany({
        where: { auth0_user_id: auth0UserId },
        data: {
          auth0_user_id: `deleted_${Date.now()}`,
        },
      });

      // Delete subscription
      await this.prisma.subscription.deleteMany({
        where: { auth0_user_id: auth0UserId },
      });

      // Finally, delete the user
      await this.prisma.appUser.delete({
        where: { auth0_user_id: auth0UserId },
      });

      this.logger.log(
        `Successfully deleted account for Auth0 User ID: ${auth0UserId}`,
      );
    } catch (error) {
      this.logger.error(
        `Error deleting account for Auth0 User ID ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }
}
