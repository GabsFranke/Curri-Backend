import { inspect } from 'util';
import { join } from 'path';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { ResultInterceptor } from './common/interceptors/result.interceptor';
import { LoggerService } from './logger/logger.service';
import { rotateLogs } from './logger/log-rotation.util';

async function bootstrap() {
  // Rotate logs only in local development (cloud environments don't need file logs)
  if (
    process.env.NODE_ENV !== 'production' &&
    process.env.NODE_ENV !== 'staging'
  ) {
    rotateLogs();
  }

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

  // Security: Helmet middleware for security headers
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          scriptSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'https:'],
        },
      },
      crossOriginEmbedderPolicy: false, // Disable for SSE compatibility
      crossOriginResourcePolicy: { policy: 'cross-origin' }, // Allow cross-origin resource loading
    }),
  );

  // Enable CORS with support for Server-Sent Events
  app.enableCors({
    origin: process.env.CORS_ORIGIN || 'http://localhost:3000',
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS', // Specify allowed methods
    allowedHeaders:
      'Content-Type, Accept, Authorization, Cache-Control, X-Requested-With', // Additional headers for SSE
    credentials: true, // Important if your frontend needs to send cookies or Authorization headers
    exposedHeaders: 'Cache-Control', // Expose cache control headers
  });

  // Configure body parser to accept charset parameter and limit request size
  // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment
  const bodyParser = require('body-parser');
  app.use(
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
    bodyParser.json({
      limit: '10mb', // Limit request body size
      // Accept application/json with any charset variation
      type: (req: { headers: { 'content-type'?: string } }) => {
        const contentType = req.headers['content-type'] || '';
        return contentType.includes('application/json');
      },
      verify: (req: Record<string, unknown>, _res: unknown, buf: Buffer) => {
        req.rawBody = buf;
      },
    }),
  );
  app.use(
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
    bodyParser.urlencoded({
      limit: '10mb',
      extended: true,
    }),
  );

  const httpAdapterHost = app.get(HttpAdapterHost);
  app.useGlobalFilters(new AllExceptionsFilter(httpAdapterHost));
  app.useGlobalInterceptors(new ResultInterceptor());

  // Security: Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // Strip properties that don't have decorators
      forbidNonWhitelisted: true, // Throw error if non-whitelisted properties are present
      transform: true, // Automatically transform payloads to DTO instances
      transformOptions: {
        enableImplicitConversion: true, // Allow implicit type conversion
      },
    }),
  );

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
