import { Module } from '@nestjs/common';
import { LlmProxyModule } from '../../llm-proxy/llm-proxy.module';
import { DatabaseModule } from '../../database/database.module';
import { ProfileDataModule } from '../../profile-data/profile-data.module';
import { JobCacheService } from './cache/job-cache.service';
import { JobsMaintenanceService } from './cache/jobs-maintenance.service';
import { RequirementExtractorService } from './extraction/requirement-extractor.service';
import { SkillMatcherService } from './matching/skill-matcher.service';
import { MatchingService } from './matching/matching.service';
import { JobPostingsService } from './postings/job-postings.service';
import { PostingBackfillService } from './postings/posting-backfill.service';
import { ProviderQueryLogService } from './postings/provider-query-log.service';
import { DeduplicationService } from './providers/deduplication.service';
import { FixtureJobProvider } from './providers/fixture.provider';
import { HimalayasProvider } from './providers/himalayas.provider';
import { JobicyProvider } from './providers/jobicy.provider';
import { ProviderRegistry } from './providers/provider-registry';
import { createProviderRegistry } from './providers/provider-registry.factory';
import { JobSearchService } from './services/job-search.service';

/**
 * Providers, the shared posting store and query log, caches, extraction,
 * matching and search shared by the public and dashboard jobs modules.
 * Imported by each of them, so every service here is a single instance for
 * the whole app.
 */
@Module({
  imports: [LlmProxyModule, DatabaseModule, ProfileDataModule],
  providers: [
    JobCacheService,
    JobsMaintenanceService,
    RequirementExtractorService,
    SkillMatcherService,
    MatchingService,
    JobPostingsService,
    PostingBackfillService,
    ProviderQueryLogService,
    DeduplicationService,
    HimalayasProvider,
    JobicyProvider,
    FixtureJobProvider,
    {
      // Registration rules (env-driven, ordered) live in the factory.
      provide: ProviderRegistry,
      useFactory: (
        himalayasProvider: HimalayasProvider,
        jobicyProvider: JobicyProvider,
        fixtureProvider: FixtureJobProvider,
      ) =>
        createProviderRegistry(
          himalayasProvider,
          jobicyProvider,
          fixtureProvider,
        ),
      inject: [HimalayasProvider, JobicyProvider, FixtureJobProvider],
    },
    JobSearchService,
  ],
  exports: [
    JobCacheService,
    JobsMaintenanceService,
    RequirementExtractorService,
    SkillMatcherService,
    MatchingService,
    JobPostingsService,
    ProviderQueryLogService,
    DeduplicationService,
    ProviderRegistry,
    JobSearchService,
  ],
})
export class JobsSharedModule {}
