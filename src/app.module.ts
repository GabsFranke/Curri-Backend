import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import appConfig from './config/app.config';
import llmConfig from './models-config/llm.config';
import paddleConfig from './config/paddle.config';
import lemonSqueezyConfig from './config/lemon-squeezy.config';
import billingConfig from './config/billing.config';
import subscriptionConfig from './config/subscription.config';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import type { Response } from 'express';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './database/database.module';
import { LoggerModule } from './logger/logger.module';
import { StorageModule } from './storage/storage.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { ProfileDataModule } from './profile-data/profile-data.module';
import { CvModule } from './cv/cv.module';
import { PaddleIntegrationModule } from './paddle-integration/paddle-integration.module';
import { LemonSqueezyIntegrationModule } from './lemon-squeezy-integration/lemon-squeezy-integration.module';
import { SubscriptionModule } from './subscription/subscription.module';
import { UsageTrackingModule } from './usage-tracking/usage-tracking.module';
import { LlmProxyModule } from './llm-proxy/llm-proxy.module';
import { TestModule } from './test/test.module';
import { ProfileImportAgentModule } from './agent/profile-importer/profile-import-agent.module';
import { AgentStreamingModule } from './agent/agent-streaming/agent-streaming.module';
import { ModelsConfigModule } from './models-config/models-config.module';
import { UiActionQueueModule } from './agent/agent-streaming/services/ui-action-queue.module';
import { TestingModule } from './agent/testing/testing.module';
import { WaitlistModule } from './waitlist/waitlist.module';
import { CustomThrottlerGuard } from './common/guards/throttle.guard';
import { RequestContextModule } from './common/request-context/request-context.module';
import { RequestContextInterceptor } from './common/request-context/request-context.interceptor';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        appConfig,
        llmConfig,
        paddleConfig,
        lemonSqueezyConfig,
        billingConfig,
        subscriptionConfig,
      ],
    }),
    // Rate limiting configuration
    ThrottlerModule.forRoot([
      {
        name: 'short',
        ttl: 1000, // 1 second
        limit: 30, // 30 requests per second
      },
      {
        name: 'medium',
        ttl: 10000, // 10 seconds
        limit: 100, // 100 requests per 10 seconds
      },
      {
        name: 'long',
        ttl: 60000, // 1 minute
        limit: 200, // 200 requests per minute
      },
    ]),
    ServeStaticModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => {
        const localStoragePath = configService.get<string>(
          'LOCAL_STORAGE_PATH',
          'uploads',
        );
        const localStoragePublicUrl = configService.get<string>(
          'LOCAL_STORAGE_PUBLIC_URL',
          '/static',
        );

        const serveRoot = localStoragePublicUrl.startsWith('/')
          ? localStoragePublicUrl
          : `/${localStoragePublicUrl}`;

        return [
          {
            rootPath: join(__dirname, '..', localStoragePath),
            serveRoot: serveRoot,
            serveStaticOptions: {
              index: false,
              maxAge: '1d', // Cache static files for 1 day
              etag: true, // Enable ETag for conditional requests
              lastModified: true, // Enable Last-Modified header
              setHeaders: (res: Response) => {
                // Ensure proper cache control
                res.setHeader('Cache-Control', 'public, max-age=86400');
              },
            },
          },
        ];
      },
      inject: [ConfigService],
    }),
    UiActionQueueModule,
    RequestContextModule,
    DatabaseModule,
    StorageModule,
    AuthModule,
    UsersModule,
    ProfileDataModule,
    CvModule,
    PaddleIntegrationModule,
    LemonSqueezyIntegrationModule,
    SubscriptionModule,
    UsageTrackingModule,
    LlmProxyModule,
    TestModule,
    AgentStreamingModule,
    ModelsConfigModule,
    ProfileImportAgentModule,
    TestingModule,
    WaitlistModule,
    LoggerModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Global rate limiting guard (user-based for authenticated requests)
    {
      provide: APP_GUARD,
      useClass: CustomThrottlerGuard,
    },
    // Global request context interceptor (runs after guards, so user is available)
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestContextInterceptor,
    },
  ],
})
export class AppModule {}
