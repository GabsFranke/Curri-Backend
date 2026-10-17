import { Module } from '@nestjs/common';
import { ProfileVersionController } from './profile-version.controller';
import { ProfileVersionService } from './profile-version.service';
import { ProfileEmbeddingService } from './services/profile-embedding.service';
import { ProfileSemanticSearchService } from './services/profile-semantic-search.service';
import { ProfileChunkGeneratorService } from './services/profile-chunk-generator.service';
import { ProfileChunkBackfillService } from './services/profile-chunk-backfill.service';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { ConfigModule as NestConfigModule } from '@nestjs/config';
import { LoggerModule } from 'src/logger/logger.module';
import { LlmProxyModule } from '../llm-proxy/llm-proxy.module';

@Module({
  imports: [
    AuthModule,
    DatabaseModule,
    NestConfigModule,
    LoggerModule,
    LlmProxyModule,
  ],
  controllers: [ProfileVersionController],
  providers: [
    ProfileVersionService,
    ProfileEmbeddingService,
    ProfileSemanticSearchService,
    ProfileChunkGeneratorService,
    ProfileChunkBackfillService,
  ],
  exports: [
    ProfileVersionService,
    ProfileEmbeddingService,
    ProfileSemanticSearchService,
    ProfileChunkGeneratorService,
  ],
})
export class ProfileDataModule {}
