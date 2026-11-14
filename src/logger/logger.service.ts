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
  private requestContextService?: RequestContextService;
  private static logger?: winston.Logger;

  constructor(context?: string) {
    this.context = context || 'Application';
  }

  setRequestContextService(service: RequestContextService) {
    this.requestContextService = service;
  }

  setContext(context: string) {
    this.context = context;
  }

  private getLogger(): winston.Logger {
    if (LoggerService.logger) {
      return LoggerService.logger;
    }

    const isProduction = process.env.NODE_ENV === 'production';
    const isStaging = process.env.NODE_ENV === 'staging';
    const isCloudEnvironment = isProduction || isStaging;

    const loggerTransports: winston.transport[] = [];

    if (isCloudEnvironment) {
      // Cloud environments: structured JSON to stdout only
      loggerTransports.push(
        new transports.Console({
          format: format.combine(format.errors({ stack: true }), format.json()),
        }),
      );
    } else {
      // Local development: pretty console + combined log file only
      const logDirectory = path.join(process.cwd(), 'logs', 'current');

      try {
        if (!fs.existsSync(logDirectory)) {
          fs.mkdirSync(logDirectory, { recursive: true });
        }
      } catch (error) {
        console.error(`Failed to create log directory: ${logDirectory}`, error);
      }

      loggerTransports.push(
        new transports.Console({
          format: format.combine(format.colorize(), prettyJson),
        }),
        new transports.File({
          filename: path.join(logDirectory, 'error.log'),
          level: 'error',
          format: prettyJson,
        }),
        new transports.File({
          filename: path.join(logDirectory, 'combined.log'),
          format: prettyJson,
        }),
      );
    }

    LoggerService.logger = winston.createLogger({
      level: process.env.LOG_LEVEL || 'info',
      format: format.combine(
        format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        format.errors({ stack: true }),
        format.splat(),
      ),
      transports: loggerTransports,
    });

    return LoggerService.logger;
  }

  private logMessage(
    level: 'info' | 'error' | 'warn' | 'debug' | 'verbose',
    message: unknown,
    context?: string,
    trace?: string,
  ) {
    // A suppressed level costs nothing: no object is built or formatted
    if (!this.getLogger().isLevelEnabled(level)) return;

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

      this.getLogger()[level](msg || '', logObject);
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

      this.getLogger()[level](message as string, logObject);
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
