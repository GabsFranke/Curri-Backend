import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger'; // Added for Swagger
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { ResultInterceptor } from './common/interceptors/result.interceptor';
import { LoggerService } from './logger/logger.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
  });

  app.useLogger(await app.resolve(LoggerService));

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
  const logger = await app.resolve(LoggerService);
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
