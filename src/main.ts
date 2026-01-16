import { inspect } from 'util';
import { join } from 'path';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger'; // Added for Swagger
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { ResultInterceptor } from './common/interceptors/result.interceptor';
import { LoggerService } from './logger/logger.service';
import { rotateLogs } from './logger/log-rotation.util';

async function bootstrap() {
  // Rotate logs before anything else runs
  rotateLogs();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true, // Enable raw body parsing
    bodyParser: true, // Enable body parser with default settings
  });

  const logger = await app.resolve(LoggerService);
  app.useLogger(logger);
  logger.setContext('Process');

  // Add process-level error handlers
  process.on('unhandledRejection', (reason, promise) => {
    const reasonString =
      reason instanceof Error ? reason.stack : String(reason);
    logger.error(
      `Unhandled Rejection at: ${inspect(promise)}, reason: ${reasonString}`,
    );
  });

  process.on('uncaughtException', (error) => {
    logger.error(`Uncaught Exception thrown: ${error.stack}`);
  });

  // Enable CORS with support for Server-Sent Events
  app.enableCors({
    origin: process.env.CORS_ORIGIN || 'http://localhost:3000',
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS', // Specify allowed methods
    allowedHeaders:
      'Content-Type, Accept, Authorization, Cache-Control, X-Requested-With', // Additional headers for SSE
    credentials: true, // Important if your frontend needs to send cookies or Authorization headers
    exposedHeaders: 'Cache-Control', // Expose cache control headers
  });

  // Configure body parser to accept charset parameter
  // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment
  const bodyParser = require('body-parser');
  app.use(
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
    bodyParser.json({
      type: [
        'application/json',
        'application/json; charset=utf-8',
        'application/json; charset=UTF-8',
      ],
      verify: (req: Record<string, unknown>, _res: unknown, buf: Buffer) => {
        req.rawBody = buf;
      },
    }),
  );

  const httpAdapterHost = app.get(HttpAdapterHost);
  app.useGlobalFilters(new AllExceptionsFilter(httpAdapterHost));
  app.useGlobalInterceptors(new ResultInterceptor());

  const port = process.env.PORT || 3001; // Default to 3001 if not set
  const globalPrefix = process.env.GLOBAL_PREFIX || 'api/v1'; // Default global prefix

  app.setGlobalPrefix(globalPrefix);

  // Serve static files from uploads directory (must be after setGlobalPrefix to exclude from prefix)
  // __dirname points to dist/ after compilation, so we need to go up two levels to reach project root
  app.useStaticAssets(join(__dirname, '..', '..', 'uploads'), {
    prefix: '/static/',
  });

  // Swagger (OpenAPI) setup
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Curri API')
    .setDescription('API documentation for the Curri application backend.')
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
  logger.setContext('Main');
  logger.setPath('app');
  logger.log(
    `🚀 Application is running on: http://localhost:${port}/${globalPrefix}`,
  );
  logger.log(
    `📄 Swagger UI is available on: http://localhost:${port}/${globalPrefix}/docs`,
  );
}

bootstrap().catch((error) => {
  console.error('Failed to bootstrap the application:', error);
  process.exit(1);
});
