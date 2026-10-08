import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';

/**
 * Runs search and match run workers in the background, in process: the
 * request that started a run gets its 202 at once and the worker starts on
 * a later turn of the event loop. A worker that rejects is logged; its run
 * row is left to the worker's own failure handling or, when the process
 * dies, to lease recovery. Injectable so tests can run workers inline.
 *
 * Cloud Run note: background work that outlives its request needs CPU
 * always allocated (`--no-cpu-throttling`) or a task queue. With
 * request-based CPU allocation the worker is throttled once the response
 * is sent, its lease expires and the next read marks the run
 * `INTERRUPTED`. The deploy configuration is deliberately not changed here.
 *
 * Throttle note: clients poll an active run every 2 s, and the public jobs
 * routes (like every unauthenticated request) are throttled by `req.ip`.
 * Express sets `req.ip` from `X-Forwarded-For` only with `trust proxy`; the
 * app does not set it, so behind a proxy `req.ip` is the connecting peer and
 * visitors can share one rate-limit bucket. Set `trust proxy` to the proxy
 * hop count when deploying behind one.
 */
@Injectable()
export class JobRunScheduler {
  constructor(private readonly logger: LoggerService) {}

  /**
   * Starts `work` on a later turn of the event loop (`setImmediate`).
   *
   * @param label - names the work in the failure log, e.g. `Match run <id>`
   */
  schedule(label: string, work: () => Promise<void>): void {
    setImmediate(() => {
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
}
