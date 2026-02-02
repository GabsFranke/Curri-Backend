import { Injectable, LoggerService as NestLoggerService } from '@nestjs/common';
import * as winston from 'winston';
import { transports, format, Logform } from 'winston';
import * as path from 'path';
import * as fs from 'fs';
import { RequestContextService } from '../common/request-context/request-context.service';

const prettyJson = format.printf((info: Logform.TransformableInfo) => {
  const {
    timestamp,
    level,
    message,
    context: ctx,
    trace,
    userId,
    requestId,
    traceId,
    ...meta
  } = info;
  let log = `${String(timestamp)} [${String(level)}]`;

  if (ctx) {
    log += ` [${typeof ctx === 'string' ? ctx : JSON.stringify(ctx)}]`;
  }

  // Add userId if available (full ID, not truncated)
  if (userId) {
    log += ` [user:${typeof userId === 'string' ? userId : JSON.stringify(userId)}]`;
  }

  log += `: ${String(message)}`;

  if (trace) {
    log += `\n${typeof trace === 'string' ? trace : JSON.stringify(trace)}`;
  }

  // Build metadata object with requestId and traceId
  const contextMeta: Record<string, unknown> = {};
  if (requestId) contextMeta.requestId = requestId;
  if (traceId) contextMeta.traceId = traceId;

  const filteredMeta = Object.entries(meta).reduce<Record<string, unknown>>(
    (acc, [key, value]) => {
      if (
        ![
          'level',
          'message',
          'timestamp',
          'context',
          'trace',
          'stack',
          'userId',
          'requestId',
          'traceId',
        ].includes(key) &&
        value !== undefined &&
        value !== null
      ) {
        acc[key] = value;
      }
      return acc;
    },
    {},
  );

  // Combine context metadata with other metadata
  const allMeta = { ...contextMeta, ...filteredMeta };

  if (Object.keys(allMeta).length > 0) {
    log += ` ${JSON.stringify(allMeta)}`;
  }

  return log;
});

@Injectable()
export class LoggerService implements NestLoggerService {
  private context: string;
  private logPath: string;
  private readonly loggers = new Map<string, winston.Logger>();
  private requestContextService?: RequestContextService;

  // Shared transports created once and reused across all loggers
  private static sharedTransports: {
    console?: winston.transport;
    error?: winston.transport;
    combined?: winston.transport;
    info?: winston.transport;
  } = {};

  constructor(context?: string) {
    this.context = context || 'Application';
  }

  setRequestContextService(service: RequestContextService) {
    this.requestContextService = service;
  }

  setContext(context: string) {
    this.context = context;
  }

  setPath(logPath: string) {
    // Sanitize path to prevent invalid directory names
    // Control characters are intentionally matched for sanitization
    // eslint-disable-next-line no-control-regex
    this.logPath = logPath?.replace(/[<>:"|?*\x00-\x1F]/g, '_') || '';
  }

  private createLogger(context: string): winston.Logger {
    const sanitizedContext =
      // eslint-disable-next-line no-control-regex
      context?.replace(/[<>:"|?*\x00-\x1F]/g, '_') || 'default';

    const isProduction = process.env.NODE_ENV === 'production';
    const isStaging = process.env.NODE_ENV === 'staging';
    const isCloudEnvironment = isProduction || isStaging;

    const loggerTransports: winston.transport[] = [];

    if (isCloudEnvironment) {
      // Cloud environments: structured JSON to stdout only
      // Cloud platforms (Azure, GCP) capture stdout and parse JSON automatically
      // No timestamp needed - cloud platforms add their own

      // Reuse shared console transport
      if (!LoggerService.sharedTransports.console) {
        LoggerService.sharedTransports.console = new transports.Console({
          format: format.combine(format.errors({ stack: true }), format.json()),
        });
        // Increase max listeners to unlimited (0) since this transport is shared across many loggers
        LoggerService.sharedTransports.console.setMaxListeners(0);
      }
      loggerTransports.push(LoggerService.sharedTransports.console);
    } else {
      // Local development: pretty console + file rotation
      const logDirectory = path.join(
        process.cwd(),
        'logs',
        'current',
        this.logPath || '',
      );

      try {
        if (!fs.existsSync(logDirectory)) {
          fs.mkdirSync(logDirectory, { recursive: true });
        }
      } catch (error) {
        console.error(`Failed to create log directory: ${logDirectory}`, error);
        const fallbackDir = path.join(process.cwd(), 'logs', 'current');
        if (!fs.existsSync(fallbackDir)) {
          fs.mkdirSync(fallbackDir, { recursive: true });
        }
      }

      const filename = path.join(logDirectory, `${sanitizedContext}.log`);

      // Create shared transports once (reused across all loggers)
      if (!LoggerService.sharedTransports.console) {
        LoggerService.sharedTransports.console = new transports.Console({
          format: format.combine(format.colorize(), prettyJson),
        });
        // Increase max listeners to unlimited (0) since this transport is shared across many loggers
        LoggerService.sharedTransports.console.setMaxListeners(0);
      }

      if (!LoggerService.sharedTransports.error) {
        LoggerService.sharedTransports.error = new transports.File({
          filename: 'logs/current/error.log',
          level: 'error',
          format: prettyJson,
        });
        LoggerService.sharedTransports.error.setMaxListeners(0);
      }

      if (!LoggerService.sharedTransports.combined) {
        LoggerService.sharedTransports.combined = new transports.File({
          filename: 'logs/current/combined.log',
          format: prettyJson,
        });
        LoggerService.sharedTransports.combined.setMaxListeners(0);
      }

      if (!LoggerService.sharedTransports.info) {
        LoggerService.sharedTransports.info = new transports.File({
          filename: 'logs/current/info.log',
          level: 'info',
          format: prettyJson,
        });
        LoggerService.sharedTransports.info.setMaxListeners(0);
      }

      // Add shared transports
      loggerTransports.push(
        LoggerService.sharedTransports.console,
        LoggerService.sharedTransports.error,
        LoggerService.sharedTransports.combined,
        LoggerService.sharedTransports.info,
      );

      // Add context-specific file transport (unique per logger)
      loggerTransports.push(
        new transports.File({
          filename,
          format: prettyJson,
        }),
      );
    }

    const logger = winston.createLogger({
      level: process.env.LOG_LEVEL || 'info',
      format: format.combine(
        format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        format.errors({ stack: true }),
        format.splat(),
        format.json(),
      ),
      transports: loggerTransports,
    });

    this.loggers.set(context, logger);
    return logger;
  }

  private getLogger(context: string): winston.Logger {
    // Sanitize context before using it
    // Control characters are intentionally matched for sanitization

    const sanitizedContext =
      // eslint-disable-next-line no-control-regex
      context?.replace(/[<>:"|?*\x00-\x1F]/g, '_') || 'default';
    const loggerKey = this.logPath
      ? `${this.logPath}/${sanitizedContext}`
      : sanitizedContext;
    if (!this.loggers.has(loggerKey)) {
      return this.createLogger(sanitizedContext);
    }
    return this.loggers.get(loggerKey)!;
  }

  private logMessage(
    level: 'info' | 'error' | 'warn' | 'debug' | 'verbose',
    message: unknown,
    context?: string,
    trace?: string,
  ) {
    // Only use context if it's actually a string, otherwise use default
    // This prevents objects/errors passed as second param from creating new log files
    const loggerContext =
      (typeof context === 'string' ? context : null) || this.context;

    // Get request context if available
    const requestContext = this.requestContextService?.get();

    if (typeof message === 'object' && message !== null) {
      const { message: msg, ...meta } = message as {
        message?: string;
        [key: string]: unknown;
      };
      const logObject: {
        context: string;
        userId?: string;
        requestId?: string;
        traceId?: string;
        stack?: string;
        [key: string]: unknown;
      } = {
        context: loggerContext,
        ...meta,
      };

      // Add request context if available
      if (requestContext?.userId) {
        logObject.userId = requestContext.userId;
      }
      if (requestContext?.requestId) {
        logObject.requestId = requestContext.requestId;
      }
      if (requestContext?.traceId) {
        logObject.traceId = requestContext.traceId;
      }
      if (trace) {
        logObject.stack = trace;
      }

      this.getLogger(loggerContext)[level](msg || '', logObject);
    } else {
      const logObject: {
        context: string;
        userId?: string;
        requestId?: string;
        traceId?: string;
        stack?: string;
      } = {
        context: loggerContext,
      };

      // Add request context if available
      if (requestContext?.userId) {
        logObject.userId = requestContext.userId;
      }
      if (requestContext?.requestId) {
        logObject.requestId = requestContext.requestId;
      }
      if (requestContext?.traceId) {
        logObject.traceId = requestContext.traceId;
      }
      if (trace) {
        logObject.stack = trace;
      }

      this.getLogger(loggerContext)[level](message as string, logObject);
    }
  }

  log(message: unknown, context?: string): void {
    this.logMessage('info', message, context);
  }

  error(message: unknown, trace?: string, context?: string): void {
    if (message instanceof Error) {
      const { name, message: msg, stack, ...meta } = message;
      this.logMessage(
        'error',
        { message: msg, name, ...meta },
        context,
        trace || stack,
      );
    } else {
      this.logMessage('error', message, context, trace);
    }
  }

  warn(message: unknown, context?: string): void {
    this.logMessage('warn', message, context);
  }

  debug(message: unknown, context?: string): void {
    this.logMessage('debug', message, context);
  }

  verbose(message: unknown, context?: string): void {
    this.logMessage('verbose', message, context);
  }
}
