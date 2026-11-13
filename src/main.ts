import { inspect } from 'util';
import { join } from 'path';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { ResultInterceptor } from './common/interceptors/result.interceptor';
import { renderBodyLimit } from './common/middleware/render-body-limit';
import { BoundedValidationPipe } from './common/pipes/bounded-validation.pipe';
import { LoggerService } from './logger/logger.service';
import { rotateLogs } from './logger/log-rotation.util';
import { trustProxyHops } from './common/utils/trust-proxy.utils';
import { productionConfigErrors } from './common/utils/production-config.utils';

/**
 * Validate Lemon Squeezy configuration at startup
 * Ensures all required environment variables are present and valid
 */
function validateLemonSqueezyConfiguration(logger: LoggerService): void {
  const requiredVars = [
    'LEMON_SQUEEZY_API_KEY',
    'LEMON_SQUEEZY_SIGNING_SECRET',
    'LEMON_SQUEEZY_STORE_ID',
  ];

  const missingVars: string[] = [];

  for (const varName of requiredVars) {
    if (!process.env[varName]) {
      missingVars.push(varName);
    }
  }

  if (missingVars.length > 0) {
    const errorMessage = `Missing required Lemon Squeezy environment variables: ${missingVars.join(', ')}. Please configure these variables in your .env file.`;
    logger.error(errorMessage);
    throw new Error(errorMessage);
  }

  // Validate variant configurations are parseable
  const oneTimeVariants = process.env.LEMON_SQUEEZY_ONETIME_VARIANTS;
  const subscriptionVariants = process.env.LEMON_SQUEEZY_SUBSCRIPTION_VARIANTS;

  if (oneTimeVariants) {
    try {
      // Basic validation - check format
      const variants = oneTimeVariants.split(',');
      for (const variant of variants) {
        const parts = variant.split(':');
        if (parts.length !== 3) {
          throw new Error(
            `Invalid one-time variant format: ${variant}. Expected format: variantId:amountCents:displayOrder`,
          );
        }
      }
    } catch (error) {
      const errorMessage = `Invalid LEMON_SQUEEZY_ONETIME_VARIANTS format: ${error instanceof Error ? error.message : String(error)}`;
      logger.error(errorMessage);
      throw new Error(errorMessage, { cause: error });
    }
  }

  if (subscriptionVariants) {
    try {
      // Basic validation - check format
      const variants = subscriptionVariants.split(',');
      for (const variant of variants) {
        const parts = variant.split(':');
        if (parts.length !== 6) {
          throw new Error(
            `Invalid subscription variant format: ${variant}. Expected format: variantId:tier:creditsCents:price:billingIntervalMonths:displayOrder`,
          );
        }
      }
    } catch (error) {
      const errorMessage = `Invalid LEMON_SQUEEZY_SUBSCRIPTION_VARIANTS format: ${error instanceof Error ? error.message : String(error)}`;
      logger.error(errorMessage);
      throw new Error(errorMessage, { cause: error });
    }
  }

  logger.log('✓ Lemon Squeezy configuration validated successfully');
}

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

  // SIGTERM (Cloud Run deploys and scale-in) runs the shutdown hooks before
  // the process ends: JobRunScheduler starts no new run worker, the match
  // queue sweeper and the jobs cleanup stop their cron, the HTTP server
  // closes. Running workers are not aborted: their run leases settle them.
  app.enableShutdownHooks();

  // Validate Lemon Squeezy configuration at startup
  validateLemonSqueezyConfiguration(logger);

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

  // Behind a proxy (Cloud Run), req.ip is the visitor's address only when
  // Express trusts that many hops: per-IP throttling and the job sites that
  // need the end user read it.
  const hops = trustProxyHops(process.env.TRUST_PROXY_HOPS);
  if (hops !== undefined) {
    app.set('trust proxy', hops);
  }

  // Production settings whose absence fails silently (trust proxy, the SSR
  // key): one error each, without the values; the app starts anyway.
  for (const error of productionConfigErrors(process.env)) {
    logger.error(error);
  }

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

  // The global prefix is applied below; the render route's limit needs it now
  const globalPrefix = process.env.GLOBAL_PREFIX || 'api/v1'; // Default global prefix

  // A smaller limit for the template render route. It goes first: a request the
  // global parser would read is already read when it gets there.
  app
    .getHttpAdapter()
    .post(
      `/${globalPrefix.replace(/^\/+|\/+$/g, '')}/templates/:templateId/render`,
      renderBodyLimit,
    );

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
    new BoundedValidationPipe({
      whitelist: true, // Strip properties that don't have decorators
      forbidNonWhitelisted: true, // Throw error if non-whitelisted properties are present
      transform: true, // Automatically transform payloads to DTO instances
      transformOptions: {
        enableImplicitConversion: true, // Allow implicit type conversion
      },
    }),
  );

  const port = process.env.PORT || 3001; // Default to 3001 if not set
  app.setGlobalPrefix(globalPrefix);

  // Serve static files from uploads directory (must be after setGlobalPrefix to exclude from prefix)
  // __dirname points to dist/ after compilation, so we need to go up two levels to reach project root
  app.useStaticAssets(join(__dirname, '..', '..', 'uploads'), {
    prefix: '/static/',
  });

  // Swagger (OpenAPI) docs list every route: served outside production only
  const serveDocs = process.env.NODE_ENV !== 'production';
  if (serveDocs) {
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
  }

  await app.listen(port);
  logger.setContext('Main');
  logger.log(
    `🚀 Application is running on: http://localhost:${port}/${globalPrefix}`,
  );
  if (serveDocs) {
    logger.log(
      `📄 Swagger UI is available on: http://localhost:${port}/${globalPrefix}/docs`,
    );
  }
}

bootstrap().catch((error) => {
  console.error('Failed to bootstrap the application:', error);
  process.exit(1);
});
