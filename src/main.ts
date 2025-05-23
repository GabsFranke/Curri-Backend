import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import * as winston from 'winston';
import { transports, format } from 'winston';

async function bootstrap() {
  const logger = winston.createLogger({
    level: 'info',
    format: format.combine(
      format.timestamp(),
      format.printf(
        (info) => `${info.timestamp} ${info.level}: ${info.message}`,
      ),
    ),
    transports: [new transports.Console()],
  });

  const app = await NestFactory.create(AppModule, {
    // Pass the Winston logger instance to NestJS
    logger: {
      log: (message: string, context?: string) =>
        logger.info(message, { context }),
      error: (message: string, trace?: string, context?: string) =>
        logger.error(message, { trace, context }),
      warn: (message: string, context?: string) =>
        logger.warn(message, { context }),
      debug: (message: string, context?: string) =>
        logger.debug(message, { context }),
      verbose: (message: string, context?: string) =>
        logger.verbose(message, { context }),
    },
  });

  // Enable CORS
  app.enableCors({
    origin: 'http://localhost:3000', // Allow requests from your frontend origin
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS', // Specify allowed methods
    allowedHeaders: 'Content-Type, Accept, Authorization', // Specify allowed headers, including Authorization for your token
    credentials: true, // Important if your frontend needs to send cookies or Authorization headers
  });

  const httpAdapterHost = app.get(HttpAdapterHost);
  app.useGlobalFilters(new AllExceptionsFilter(httpAdapterHost));

  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
