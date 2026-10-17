import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';

/**
 * Runs search and match run workers in the background, in process: the
 * request that started a run gets its 202 at once and the worker starts on
 * a later turn of the event loop. A worker that rejects is logged; its run
 * row is left to the worker's own failure handling or, when the process
 * dies, to lease recovery. Injectable so tests can run workers inline.
 *
 * Shutdown (SIGTERM through `app.enableShutdownHooks()` in `main.ts`, or
 * `app.close()`): from {@link onModuleDestroy} on, work not started yet is
 * dropped, with one warn each. A dropped match queue pump leaves its lane's
 * runs queued, and the next recovery on any instance (the user's next
 * read, or the queue sweeper once a run waited 30 s) pumps them there. A
 * dropped search run stays queued until its 60 s lease lapses; the user's
 * next read or start then marks it `failed` with `INTERRUPTED`, as when
 * the process dies. Work already running is not aborted: the process ends
 * when the shutdown hooks are done, and its run's lease guard settles it
 * like any worker whose process died. A pump already running claims no
 * further run once {@link isStopping} is set (`MatchQueueService.pump`).
 * The database pools (`PrismaService`, `LangGraphCheckpointerService`)
 * close in `onApplicationShutdown`, after the HTTP server closed, so
 * running work keeps its database until the shutdown hooks run.
 *
 * Cloud Run note: background work that outlives its request needs CPU
 * always allocated (`--no-cpu-throttling`) or a task queue. With
 * request-based CPU allocation the worker is throttled once the response
 * is sent, its lease expires and the next read marks the run
 * `INTERRUPTED`. `cloudbuild.yaml` deploys the service with
 * `--no-cpu-throttling`.
 *
 * Throttle note: clients poll an active run every 2 s, and the public jobs
 * routes (like every unauthenticated request) are throttled by `req.ip`.
 * Express sets `req.ip` from `X-Forwarded-For` only with `trust proxy`,
 * which `main.ts` sets from `TRUST_PROXY_HOPS` (1 on Cloud Run). Unset,
 * no proxy is trusted: behind one, `req.ip` is the connecting peer and
 * visitors share one rate-limit bucket.
 */
@Injectable()
export class JobRunScheduler implements OnModuleDestroy {
  /** Set once the app shuts down; work scheduled from then on never starts. */
  private stopping = false;

  constructor(private readonly logger: LoggerService) {}

  /**
   * Starts `work` on a later turn of the event loop (`setImmediate`),
   * unless the app began to shut down by then: then `work` is dropped with
   * one warn.
   *
   * @param label - names the work in the logs, e.g. `Match run <id>`
   */
  schedule(label: string, work: () => Promise<void>): void {
    setImmediate(() => {
      if (this.stopping) {
        this.logger.warn(`${label} not started: the app is shutting down`);
        return;
      }
      Promise.resolve()
        .then(work)
        .catch((error: unknown) => {
          this.logger.error(
            `${label} failed: ${error instanceof Error ? error.message : String(error)}`,
            error instanceof Error ? error.stack : undefined,
          );
        });
    });
  }

  /**
   * True once the app began to shut down. Loops that claim more work, like
   * a match queue pump between runs, stop claiming when it is set.
   */
  get isStopping(): boolean {
    return this.stopping;
  }

  /** Shutdown: no work scheduled from now on starts; running work goes on. */
  onModuleDestroy(): void {
    this.stopping = true;
  }
}
