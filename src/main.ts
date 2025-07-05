import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger'; // Added for Swagger
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { ResultInterceptor } from './common/interceptors/result.interceptor';
import * as winston from 'winston';
import { transports, format, Logform } from 'winston'; // Import Logform

async function bootstrap() {
  const baseLogger = winston.createLogger({
    // Renamed to baseLogger to avoid conflict with NestJS logger interface
    level: process.env.LOG_LEVEL || 'info', // Use environment variable for log level
    format: format.combine(
      format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }), // Standardized timestamp format
      format.errors({ stack: true }), // Log stack traces
      format.splat(),
      format.json(), // More structured logging format
      // Or use a custom printf for console
      // format.printf(
      //   (info: Logform.TransformableInfo) => `${info.timestamp} ${info.level}: ${info.message} ${info.stack ? info.stack : ''}`,
      // ),
    ),
    transports: [
      new transports.Console({
        format: format.combine(
          format.colorize(),
          format.printf((info: Logform.TransformableInfo) => {
            const { timestamp, level, message, context, trace, ...meta } = info;
            // Ensure basic parts are strings for the template literal
            let log = `${String(timestamp)} [${String(level)}]`;

            if (context) {
              // If context is an object, stringify it. Otherwise, use as is.
              log += ` [${typeof context === 'string' ? context : JSON.stringify(context)}]`;
            }
            log += `: ${String(message)}`;
            if (trace) {
              // If trace is an object (less common, but possible), stringify it.
              log += `\n${typeof trace === 'string' ? trace : JSON.stringify(trace)}`;
            }
            // Log additional metadata if any
            if (
              Object.keys(meta).length &&
              Object.keys(meta).filter(
                (k) =>
                  k !== 'level' &&
                  k !== 'message' &&
                  k !== 'timestamp' &&
                  k !== 'context' &&
                  k !== 'trace',
              ).length > 0
            ) {
              // Filter out keys already handled to avoid duplication
              const filteredMeta = Object.entries(meta).reduce<
                Record<string, unknown>
              >((acc, [key, value]) => {
                if (
                  ![
                    'level',
                    'message',
                    'timestamp',
                    'context',
                    'trace',
                  ].includes(key)
                ) {
                  acc[key] = value;
                }
                return acc;
              }, {});
              if (Object.keys(filteredMeta).length > 0) {
                log += ` ${JSON.stringify(filteredMeta)}`;
              }
            }
            return log;
          }),
        ),
      }),
      // Add other transports like File transport if needed
      new transports.File({ filename: 'logs/error.log', level: 'error' }),
      new transports.File({ filename: 'logs/combined.log' }),
    ],
  });

  const app = await NestFactory.create(AppModule, {
    // Pass the Winston logger instance to NestJS
    // Ensure this logger interface matches NestJS's requirements
    logger: {
      log: (message: string, context?: string) =>
        baseLogger.info(message, { context }),
      error: (message: string, trace?: string, context?: string) =>
        baseLogger.error(message, { trace, context }),
      warn: (message: string, context?: string) =>
        baseLogger.warn(message, { context }),
      debug: (message: string, context?: string) =>
        baseLogger.debug(message, { context }),
      verbose: (message: string, context?: string) =>
        baseLogger.verbose(message, { context }),
      // NestJS 8+ might require these methods:
      // fatal: (message: string, trace?: string, context?: string) =>
      //   baseLogger.crit(message, { trace, context }), // Winston uses 'crit' for fatal
    },
  });

  // Enable CORS with support for Server-Sent Events
  app.enableCors({
    origin: 'http://localhost:3000', // Allow requests from your frontend origin
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS', // Specify allowed methods
    allowedHeaders:
      'Content-Type, Accept, Authorization, Cache-Control, X-Requested-With', // Additional headers for SSE
    credentials: true, // Important if your frontend needs to send cookies or Authorization headers
    exposedHeaders: 'Cache-Control', // Expose cache control headers
  });

  const httpAdapterHost = app.get(HttpAdapterHost);
  app.useGlobalFilters(new AllExceptionsFilter(httpAdapterHost));
  app.useGlobalInterceptors(new ResultInterceptor());

  const port = process.env.PORT || 3001; // Default to 3001 if not set
  const globalPrefix = process.env.GLOBAL_PREFIX || 'api/v1'; // Default global prefix

  app.setGlobalPrefix(globalPrefix);

  // Swagger (OpenAPI) setup
  const swaggerConfig = new DocumentBuilder()
    .setTitle('TalentCV API')
    .setDescription('API documentation for the TalentCV application backend.')
    .setVersion('1.0') // Corresponds to v1 in /api/v1
    .addTag('api', 'Main API endpoints')
    .addBearerAuth() // If you use Bearer token authentication
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup(`${globalPrefix}/docs`, app, document, {
    jsonDocumentUrl: `${globalPrefix}/docs/json`,
    yamlDocumentUrl: `${globalPrefix}/docs/yaml`,
  });

  await app.listen(port);
  baseLogger.info(
    `🚀 Application is running on: http://localhost:${port}/${globalPrefix}`,
  );
  baseLogger.info(
    `📄 Swagger UI is available on: http://localhost:${port}/${globalPrefix}/docs`,
  );
}

bootstrap().catch((error) => {
  // Use a simple console.error for bootstrap errors as the logger might not be fully initialized
  console.error('Failed to bootstrap the application:', error);
  process.exit(1);
});
