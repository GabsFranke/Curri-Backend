/**
 * Real-database check of deleting an account. `deleteUser` runs in a fixed order
 * against foreign keys the mocked spec cannot see, and it removes the user's
 * stored files before any row, so a key that blocks it costs the user their files
 * and leaves the account in place.
 *
 * Not part of the default suite (the file name does not end in `.spec.ts`), and
 * run by its own CI step. Run it against the throwaway database only:
 *
 *   USERS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest --testRegex='users\.delete-account\.db-spec\.ts$' --coverage=false --runInBand
 *
 * Every row it writes belongs to its own random user, and is deleted with it.
 */
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import { UsersService } from './users.service';

jest.setTimeout(60_000);

const DB_URL = process.env.USERS_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set USERS_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

describe('deleteUser (real database)', () => {
  const client = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as LoggerService;
  const storage = {
    listFiles: jest.fn().mockResolvedValue([]),
    delete: jest.fn(),
    getPathFromUrl: (url: string) => url,
  };
  const deleteThread = jest.fn();
  const cancelSubscription = jest.fn().mockResolvedValue({});
  const service = new UsersService(
    client as unknown as PrismaService,
    logger,
    {} as never,
    { cancelSubscription } as never,
    {} as never,
    { getCheckpointer: () => Promise.resolve({ deleteThread }) } as never,
    storage as never,
  );

  afterAll(async () => {
    await client.$disconnect();
  });

  it('deletes a user who has chatted, with the tasks and their events', async () => {
    const userId = `delete-test|${randomUUID()}`;
    await client.appUser.create({
      data: { auth0_user_id: userId, email: `${randomUUID()}@example.test` },
    });
    const session = await client.chatSession.create({
      data: { auth0_user_id: userId },
    });
    await client.chatHistory.create({
      data: {
        auth0_user_id: userId,
        session_id: session.id,
        role: 'USER',
        content: 'hello',
      },
    });
    const task = await client.agentTask.create({
      data: {
        auth0_user_id: userId,
        session_id: session.id,
        status: 'completed',
      },
    });
    await client.agentTaskEvent.create({
      data: {
        task_id: task.id,
        first_seq: 1,
        last_seq: 1,
        events: '["{}"]',
      },
    });

    await service.deleteUser(userId);

    const where = { auth0_user_id: userId };
    await expect(client.appUser.count({ where })).resolves.toBe(0);
    await expect(client.chatSession.count({ where })).resolves.toBe(0);
    await expect(client.chatHistory.count({ where })).resolves.toBe(0);
    await expect(client.agentTask.count({ where })).resolves.toBe(0);
    await expect(
      client.agentTaskEvent.count({ where: { task_id: task.id } }),
    ).resolves.toBe(0);
    expect(deleteThread).toHaveBeenCalledWith(`curri:${session.id}`);
  });

  it('deletes a paying user: cancels the subscription and keeps the transactions anonymized', async () => {
    const userId = `delete-test|${randomUUID()}`;
    const subscriptionId = `ls-${randomUUID()}`;
    await client.appUser.create({
      data: { auth0_user_id: userId, email: `${randomUUID()}@example.test` },
    });
    await client.subscription.create({
      data: {
        auth0_user_id: userId,
        subscription_id: subscriptionId,
        status: 'ACTIVE',
        tier: 'BASIC',
        current_period_start: new Date(),
        current_period_end: new Date(Date.now() + 30 * 86_400_000),
      },
    });
    const transaction = await client.transaction.create({
      data: {
        auth0_user_id: userId,
        type: 'PROMOTIONAL_CREDIT',
        amount_cents: 500,
        balance_after_cents: 500,
      },
    });

    await service.deleteUser(userId);

    const where = { auth0_user_id: userId };
    expect(cancelSubscription).toHaveBeenCalledWith(subscriptionId);
    await expect(client.appUser.count({ where })).resolves.toBe(0);
    await expect(client.subscription.count({ where })).resolves.toBe(0);
    // Kept for the books, with no link to the deleted user
    const kept = await client.transaction.findUnique({
      where: { id: transaction.id },
    });
    expect(kept?.auth0_user_id).toMatch(/^deleted_\d+$/);
    await client.transaction.delete({ where: { id: transaction.id } });
  });
});
