import { json } from 'body-parser';
import type { RequestHandler } from 'express';

/**
 * The body parser for POST /templates/:id/render, with a limit well under the
 * global 10 MB one. A long test CV is 31 KB, so 512 KB stays generous; a
 * bigger body would only make the render slower. It parses what it accepts, so
 * the global parser skips the request after it. Register it before that one.
 */
export const renderBodyLimit = json({
  limit: '512kb',
  // The same check as the global parser: any charset on application/json
  type: (req) =>
    (req.headers['content-type'] || '').includes('application/json'),
}) as unknown as RequestHandler;
