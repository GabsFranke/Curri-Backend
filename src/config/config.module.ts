import { Module } from '@nestjs/common';
import {
  ConfigModule as NestConfigModule,
  ConfigService,
} from '@nestjs/config';
import * as Joi from 'joi';
import appConfig from './app.config';
import llmConfig from '../models-config/llm.config';
import databaseConfig from './database.config';
import paddleConfig from './paddle.config';
import billingConfig from './billing.config';

@Module({
  imports: [
    NestConfigModule.forRoot({
      isGlobal: true, // Makes the configuration module global
      envFilePath: ['.env.development.local', '.env.development', '.env'], // Load .env files
      load: [appConfig, llmConfig, databaseConfig, paddleConfig, billingConfig], // Load custom configuration files
      validationSchema: Joi.object({
        NODE_ENV: Joi.string()
          .valid('development', 'production', 'test', 'provision')
          .default('development'),
        PORT: Joi.number().default(3001),
        // Add other environment variables that need validation here
        // Example for LLM costs (optional, as they have defaults in llm.config.ts)
        OPENAI_API_KEY: Joi.string().optional(),
        OPENAI_GPT_3_5_TURBO_PROMPT_TOKENS_PER_DOLLAR: Joi.number().optional(),
        OPENAI_GPT_3_5_TURBO_COMPLETION_TOKENS_PER_DOLLAR:
          Joi.number().optional(),
        OPENAI_GPT_4_PROMPT_TOKENS_PER_DOLLAR: Joi.number().optional(),
        OPENAI_GPT_4_COMPLETION_TOKENS_PER_DOLLAR: Joi.number().optional(),
        OPENAI_GPT_4_TURBO_PROMPT_TOKENS_PER_DOLLAR: Joi.number().optional(),
        OPENAI_GPT_4_TURBO_COMPLETION_TOKENS_PER_DOLLAR:
          Joi.number().optional(),
        GEMINI_API_KEY: Joi.string().optional(),
        GEMINI_PRO_PROMPT_TOKENS_PER_DOLLAR: Joi.number().optional(),
        GEMINI_PRO_COMPLETION_TOKENS_PER_DOLLAR: Joi.number().optional(),
        // Database configuration
        DATABASE_URL: Joi.string()
          .uri()
          .when('NODE_ENV', {
            is: 'test',
            then: Joi.optional().default(
              'postgresql://test:test@localhost:5432/test_db',
            ),
            otherwise: Joi.required(),
          }),
        DB_MAX_CONNECTIONS: Joi.number().optional(),
        DB_CONNECTION_TIMEOUT: Joi.number().optional(),
        // Paddle configuration
        PADDLE_API_KEY: Joi.string().optional(),
        PADDLE_WEBHOOK_SECRET: Joi.string().optional(),
        PADDLE_ENVIRONMENT: Joi.string()
          .valid('sandbox', 'production')
          .default('sandbox'),
        PADDLE_PRICE_ID_3USD: Joi.string().optional(),
        PADDLE_PRICE_ID_6USD: Joi.string().optional(),
        PADDLE_PRICE_ID_10USD: Joi.string().optional(),
        PADDLE_PRICE_ID_25USD: Joi.string().optional(),
        // Billing configuration
        BILLING_MARKUP_PERCENTAGE: Joi.number().default(20),
        LOW_BALANCE_THRESHOLD_CENTS: Joi.number().default(300),
      }),
      validationOptions: {
        allowUnknown: true, // Allow environment variables not defined in schema
        abortEarly: false, // Report all errors not just the first one
      },
      cache: true, // Enable configuration caching
    }),
  ],
  providers: [ConfigService], // Export ConfigService to be injectable
  exports: [ConfigService], // Export ConfigService to be injectable
})
export class ConfigModule {}
