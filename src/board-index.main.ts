import { NestFactory } from '@nestjs/core';
import { BoardIndexJobModule } from './jobs/shared/boards/board-index-job.module';
import {
  BOARD_JOB_EXIT_FAILED,
  BoardIndexJob,
} from './jobs/shared/boards/board-index.job';
import { LoggerService } from './logger/logger.service';

/**
 * Entrypoint of the board index job: one run, then exit (`node
 * dist/src/board-index.main.js` in the Cloud Run Job, `npm run
 * jobs:board-index` locally, against the `DATABASE_URL` of the shell or
 * `.env`). Builds {@link BoardIndexJobModule} without the web service,
 * runs {@link BoardIndexJob.run} and exits with its code; SIGTERM aborts
 * the run, which then releases its lease. A start that fails (database
 * unreachable) exits 1.
 */
async function main(): Promise<number> {
  const app = await NestFactory.createApplicationContext(BoardIndexJobModule, {
    bufferLogs: true,
    abortOnError: false,
  });
  app.useLogger(new LoggerService('BoardIndexJob'));
  const stop = new AbortController();
  const onSigterm = (): void => stop.abort();
  process.once('SIGTERM', onSigterm);
  try {
    return await app.get(BoardIndexJob).run(stop.signal);
  } finally {
    process.removeListener('SIGTERM', onSigterm);
    await app.close();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    new LoggerService('BoardIndexJob').error(
      `Board index job could not run (exit 1): ${error instanceof Error ? error.message : String(error)}`,
      error instanceof Error ? error.stack : undefined,
    );
    process.exitCode = BOARD_JOB_EXIT_FAILED;
  },
);
