import {
  Injectable,
  InternalServerErrorException,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { Pool } from 'pg';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from '../../common/utils/error.utils';
import { pgConnectionString } from '../../common/utils/pg-connection.utils';

/** The schema the saver's tables live in (the saver's own default). */
const CHECKPOINT_SCHEMA = 'public';

/**
 * Per (thread, namespace), the newest checkpoint is the one `getTuple` reads:
 * the highest `checkpoint_id`. Each statement keeps it and removes the rest
 * of its kind. The blobs go last, once only the kept checkpoints are left:
 * a blob is one channel value at one version, which a checkpoint names in
 * `channel_versions`.
 */
const PRUNE_SQL = [
  `DELETE FROM "${CHECKPOINT_SCHEMA}".checkpoint_writes w
   WHERE w.thread_id = $1
     AND w.checkpoint_id < (
       SELECT max(c.checkpoint_id) FROM "${CHECKPOINT_SCHEMA}".checkpoints c
       WHERE c.thread_id = w.thread_id AND c.checkpoint_ns = w.checkpoint_ns)`,
  `DELETE FROM "${CHECKPOINT_SCHEMA}".checkpoints c
   WHERE c.thread_id = $1
     AND c.checkpoint_id < (
       SELECT max(k.checkpoint_id) FROM "${CHECKPOINT_SCHEMA}".checkpoints k
       WHERE k.thread_id = c.thread_id AND k.checkpoint_ns = c.checkpoint_ns)`,
  `DELETE FROM "${CHECKPOINT_SCHEMA}".checkpoint_blobs b
   WHERE b.thread_id = $1
     AND NOT EXISTS (
       SELECT 1
       FROM "${CHECKPOINT_SCHEMA}".checkpoints c,
         jsonb_each_text(c.checkpoint -> 'channel_versions') v
       WHERE c.thread_id = b.thread_id
         AND c.checkpoint_ns = b.checkpoint_ns
         AND v.key = b.channel
         AND v.value = b.version)`,
];

/**
 * The LangGraph Postgres checkpointer (its own `pg` pool), set up on first
 * use. The pool ends in {@link onApplicationShutdown}, not
 * `onModuleDestroy`: Nest 11's `app.close()` (and SIGTERM through
 * `app.enableShutdownHooks()` in `main.ts`) runs the destroy hooks before
 * it closes the HTTP server, which waits for the requests still being
 * served, and the shutdown hooks after. An agent chat stream still running
 * during a deploy can write its checkpoints until it ends.
 */
@Injectable()
export class LangGraphCheckpointerService implements OnApplicationShutdown {
  private checkpointer: PostgresSaver | null = null;
  private pool: Pool | null = null;
  private initializationPromise: Promise<void> | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  private async initializeCheckpointer(): Promise<void> {
    if (this.initializationPromise) {
      return this.initializationPromise;
    }

    this.initializationPromise = this.doInitialize();
    return this.initializationPromise;
  }

  private async doInitialize(): Promise<void> {
    try {
      // Get DATABASE_URL directly from environment or config
      const databaseUrl = this.configService.get<string>('DATABASE_URL');

      if (!databaseUrl) {
        this.logger.error('DATABASE_URL environment variable is not set');
        throw new InternalServerErrorException(
          'DATABASE_URL is not configured',
        );
      }

      this.logger.log(`Initializing LangGraph PostgreSQL checkpointer...`);
      // fromConnString would take pg's default of 10 connections per instance
      this.pool = new Pool({
        connectionString: pgConnectionString(databaseUrl),
        max: 5,
      });
      this.checkpointer = new PostgresSaver(this.pool, undefined, {
        schema: CHECKPOINT_SCHEMA,
      });

      // Setup the checkpointer tables if they don't exist
      await this.checkpointer.setup();
      this.logger.log('LangGraph checkpointer initialized successfully');
    } catch (error) {
      this.logger.error(
        'Failed to initialize LangGraph checkpointer:',
        getErrorMessage(error),
      );
      this.initializationPromise = null; // Reset so we can retry
      throw error;
    }
  }

  /** After the HTTP server closed: no request is left to use the pool. */
  async onApplicationShutdown() {
    if (this.checkpointer) {
      try {
        // Close the checkpointer connection
        await this.checkpointer.end();
        this.logger.log('LangGraph checkpointer connection closed');
      } catch (error) {
        this.logger.error(
          'Error closing checkpointer connection:',
          getErrorMessage(error),
        );
      }
    }
  }

  async getCheckpointer(): Promise<PostgresSaver> {
    await this.initializeCheckpointer();

    if (!this.checkpointer) {
      throw new InternalServerErrorException(
        'Checkpointer failed to initialize',
      );
    }
    return this.checkpointer;
  }

  /**
   * Keeps the newest checkpoint of the thread, in each namespace, and deletes
   * the older ones with their writes and the blobs no kept checkpoint names.
   * The app reads only the latest state, and a run cut off mid-way resumes
   * from it with its pending writes, which stay. Call it when a run on the
   * thread has ended: every step saves the whole message history again, and
   * nothing else removes the old copies.
   */
  async pruneThread(threadId: string): Promise<void> {
    await this.getCheckpointer();
    // Set with the checkpointer, which getCheckpointer just made sure of
    const client = await (this.pool as Pool).connect();
    try {
      await client.query('BEGIN');
      for (const sql of PRUNE_SQL) {
        await client.query(sql, [threadId]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Check if the checkpointer is ready for use
   */
  isReady(): boolean {
    return this.checkpointer !== null;
  }
}
