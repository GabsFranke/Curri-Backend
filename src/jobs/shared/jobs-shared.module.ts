import { Module } from '@nestjs/common';
import { LlmProxyModule } from '../../llm-proxy/llm-proxy.module';
import { DatabaseModule } from '../../database/database.module';
import { ProfileDataModule } from '../../profile-data/profile-data.module';
import { JobCacheService } from './cache/job-cache.service';
import { JobListingCacheService } from './cache/job-listing-cache.service';
import { JobsMaintenanceService } from './cache/jobs-maintenance.service';
import { RequirementExtractorService } from './extraction/requirement-extractor.service';
import { SkillMatcherService } from './matching/skill-matcher.service';
import { MatchingService } from './matching/matching.service';
import { DeduplicationService } from './providers/deduplication.service';
import { FixtureJobProvider } from './providers/fixture.provider';
import { JSearchProvider } from './providers/jsearch.provider';
import { ProviderRegistry } from './providers/provider-registry';
import { createProviderRegistry } from './providers/provider-registry.factory';
import { JobSearchService } from './services/job-search.service';

/**
 * Providers, caches, extraction, matching and search shared by the public and
 * dashboard jobs modules. Imported by each of them, so every service here is
 * a single instance for the whole app.
 */
@Module({
  imports: [LlmProxyModule, DatabaseModule, ProfileDataModule],
  providers: [
    JobCacheService,
    JobListingCacheService,
    JobsMaintenanceService,
    RequirementExtractorService,
    SkillMatcherService,
    MatchingService,
    DeduplicationService,
    JSearchProvider,
    FixtureJobProvider,
    {
      // Registration rules (env-driven, ordered) live in the factory.
      provide: ProviderRegistry,
      useFactory: (
        jsearchProvider: JSearchProvider,
        fixtureProvider: FixtureJobProvider,
      ) => createProviderRegistry(jsearchProvider, fixtureProvider),
      inject: [JSearchProvider, FixtureJobProvider],
    },
    JobSearchService,
  ],
  exports: [
    JobCacheService,
    JobListingCacheService,
    JobsMaintenanceService,
    RequirementExtractorService,
    SkillMatcherService,
    MatchingService,
    DeduplicationService,
    ProviderRegistry,
    JobSearchService,
  ],
})
export class JobsSharedModule {}
