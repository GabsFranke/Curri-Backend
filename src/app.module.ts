import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config'; // Import ConfigService
import appConfig from './config/app.config';
import llmConfig from './models-config/llm.config';
import paddleConfig from './config/paddle.config';
import billingConfig from './config/billing.config';
import subscriptionConfig from './config/subscription.config';
import { ServeStaticModule } from '@nestjs/serve-static'; // Import ServeStaticModule
import { join } from 'path'; // Import join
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
import { SubscriptionModule } from './subscription/subscription.module';
import { UsageTrackingModule } from './usage-tracking/usage-tracking.module';
import { LlmProxyModule } from './llm-proxy/llm-proxy.module';
import { TestModule } from './test/test.module';
import { ProfileImportAgentModule } from './agent/profile-importer/profile-import-agent.module';
import { AgentStreamingModule } from './agent/agent-streaming/agent-streaming.module';
import { AgentRouterModule } from './agent/agent-router/agent-router.module';
import { ModelsConfigModule } from './models-config/models-config.module';
import { TestingModule } from './testing/testing.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        appConfig,
        llmConfig,
        paddleConfig,
        billingConfig,
        subscriptionConfig,
        // Add other custom config loaders here if you have them
      ],
    }),
    ServeStaticModule.forRootAsync({
      imports: [ConfigModule], // ConfigModule is already global, but explicit import is fine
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
              index: false, // Don't serve index.html by default from the uploads folder
            },
          },
        ];
      },
      inject: [ConfigService],
    }),
    DatabaseModule,
    StorageModule,
    AuthModule,
    UsersModule,
    ProfileDataModule,
    CvModule,
    PaddleIntegrationModule,
    SubscriptionModule,
    UsageTrackingModule,
    LlmProxyModule,
    TestModule,
    AgentStreamingModule,
    AgentRouterModule,
    ModelsConfigModule,
    ProfileImportAgentModule,
    LoggerModule,
    ...(process.env.NODE_ENV !== 'production' ? [TestingModule] : []),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
