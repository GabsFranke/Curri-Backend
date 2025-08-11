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
  private static logsCleared = false; // Static flag to ensure logs are only cleared once per application run

  constructor(context?: string) {
    this.context = context || 'Application';
    this.clearLogsInDevelopment();
  }

  setContext(context: string) {
    this.context = context;
  }

  setPath(logPath: string) {
    this.logPath = logPath;
  }

  /**
   * Clears the logs directory in development mode to ensure fresh logs per application run.
   * This method is only executed once per application startup and only in development mode.
   */
  private clearLogsInDevelopment(): void {
    // Only clear logs in development mode and only once per application run
    if (process.env.NODE_ENV !== 'development' || LoggerService.logsCleared) {
      return;
    }

    try {
      const logsDirectory = path.join(process.cwd(), 'logs');

      if (fs.existsSync(logsDirectory)) {
        // Remove all files in the logs directory recursively
        this.removeDirectoryContents(logsDirectory);
        console.log(
          '🧹 Development mode: Cleared logs directory for fresh logs',
        );
      }

      LoggerService.logsCleared = true;
    } catch (error) {
      console.warn('Warning: Could not clear logs directory:', error);
    }
  }

  /**
   * Recursively removes all contents of a directory but keeps the directory itself
   */
  private removeDirectoryContents(dirPath: string): void {
    if (!fs.existsSync(dirPath)) {
      return;
    }

    const files = fs.readdirSync(dirPath);

    for (const file of files) {
      const filePath = path.join(dirPath, file);
      const stat = fs.statSync(filePath);

      if (stat.isDirectory()) {
        // Recursively remove subdirectory contents, then remove the directory
        this.removeDirectoryContents(filePath);
        fs.rmdirSync(filePath);
      } else {
        // Remove file
        fs.unlinkSync(filePath);
      }
    }
  }

  private createLogger(context: string): winston.Logger {
    const logDirectory = path.join(process.cwd(), 'logs', this.logPath || '');
    if (!fs.existsSync(logDirectory)) {
      fs.mkdirSync(logDirectory, { recursive: true });
    }

    const filename = path.join(logDirectory, `${context}.log`);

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
          filename: 'logs/error.log',
          level: 'error',
          format: prettyJson,
        }),
        new transports.File({
          filename: 'logs/combined.log',
          format: prettyJson,
        }),
        new transports.File({
          filename: 'logs/info.log',
          level: 'info',
          format: prettyJson,
        }),
      ],
    });

    this.loggers.set(context, logger);
    return logger;
  }

  private getLogger(context: string): winston.Logger {
    const loggerKey = this.logPath ? `${this.logPath}/${context}` : context;
    if (!this.loggers.has(loggerKey)) {
      return this.createLogger(context);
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
