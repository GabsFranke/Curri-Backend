import { Injectable, LoggerService as NestLoggerService } from '@nestjs/common';
import * as winston from 'winston';
import { transports, format, Logform } from 'winston';
import * as path from 'path';
import * as fs from 'fs';

const prettyJson = format.printf((info: Logform.TransformableInfo) => {
  const { timestamp, level, message, context: ctx, trace, ...meta } = info;
  let log = `${String(timestamp)} [${String(level)}]`;

  if (ctx) {
    log += ` [${typeof ctx === 'string' ? ctx : JSON.stringify(ctx)}]`;
  }
  log += `: ${String(message)}`;
  if (trace) {
    log += `\n${typeof trace === 'string' ? trace : JSON.stringify(trace)}`;
  }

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

  if (Object.keys(filteredMeta).length > 0) {
    log += ` ${JSON.stringify(filteredMeta, null, 2)}`;
  }

  return log;
});

@Injectable()
export class LoggerService implements NestLoggerService {
  private context: string;
  private logPath: string;
  private readonly loggers = new Map<string, winston.Logger>();

  constructor(context?: string) {
    this.context = context || 'Application';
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
    // Sanitize context to prevent invalid filenames
    // Control characters are intentionally matched for sanitization

    const sanitizedContext =
      // eslint-disable-next-line no-control-regex
      context?.replace(/[<>:"|?*\x00-\x1F]/g, '_') || 'default';

    const logDirectory = path.join(
      process.cwd(),
      'logs',
      'current',
      this.logPath || '',
    );

    // Ensure directory path is valid before creating
    try {
      if (!fs.existsSync(logDirectory)) {
        fs.mkdirSync(logDirectory, { recursive: true });
      }
    } catch (error) {
      console.error(`Failed to create log directory: ${logDirectory}`, error);
      // Fallback to base logs directory
      const fallbackDir = path.join(process.cwd(), 'logs', 'current');
      if (!fs.existsSync(fallbackDir)) {
        fs.mkdirSync(fallbackDir, { recursive: true });
      }
    }

    const filename = path.join(logDirectory, `${sanitizedContext}.log`);

    const logger = winston.createLogger({
      level: process.env.LOG_LEVEL || 'info',
      format: format.combine(
        format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        format.errors({ stack: true }),
        format.splat(),
        format.json(),
      ),
      transports: [
        new transports.Console({
          format: format.combine(format.colorize(), prettyJson),
        }),
        new transports.File({
          filename,
          format: prettyJson,
        }),
        new transports.File({
          filename: 'logs/current/error.log',
          level: 'error',
          format: prettyJson,
        }),
        new transports.File({
          filename: 'logs/current/combined.log',
          format: prettyJson,
        }),
        new transports.File({
          filename: 'logs/current/info.log',
          level: 'info',
          format: prettyJson,
        }),
      ],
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
    const loggerContext = context || this.context;

    if (typeof message === 'object' && message !== null) {
      const { message: msg, ...meta } = message as {
        message?: string;
        [key: string]: unknown;
      };
      const logObject: {
        context: string;
        stack?: string;
        [key: string]: unknown;
      } = {
        context: loggerContext,
        ...meta,
      };
      if (trace) {
        logObject.stack = trace;
      }
      this.getLogger(loggerContext)[level](msg || '', logObject);
    } else {
      const logObject: { context: string; stack?: string } = {
        context: loggerContext,
      };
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
