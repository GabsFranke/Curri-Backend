import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './database/database.module';
import { StorageModule } from './storage/storage.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { ProfileDataModule } from './profile-data/profile-data.module';
import { AgentOrchestratorModule } from './agent-orchestrator/agent-orchestrator.module';
import { CvModule } from './cv/cv.module';
import { PaddleIntegrationModule } from './paddle-integration/paddle-integration.module';
import { SubscriptionModule } from './subscription/subscription.module';
import { UsageTrackingModule } from './usage-tracking/usage-tracking.module';
import { LlmProxyModule } from './llm-proxy/llm-proxy.module';
import { TestModule } from './test/test.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    DatabaseModule,
    StorageModule,
    AuthModule,
    UsersModule,
    ProfileDataModule,
    AgentOrchestratorModule,
    CvModule,
    PaddleIntegrationModule,
    SubscriptionModule,
    UsageTrackingModule,
    LlmProxyModule,
    TestModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
