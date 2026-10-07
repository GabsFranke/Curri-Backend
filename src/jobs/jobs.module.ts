import { Module } from '@nestjs/common';
import { LlmProxyModule } from '../llm-proxy/llm-proxy.module';
import { DatabaseModule } from '../database/database.module';
import { ProfileDataModule } from '../profile-data/profile-data.module';
import { JobCacheService } from './shared/cache/job-cache.service';
import { JobListingCacheService } from './shared/cache/job-listing-cache.service';
import { JobsMaintenanceService } from './shared/cache/jobs-maintenance.service';
import { RequirementExtractorService } from './shared/extraction/requirement-extractor.service';
import { SkillMatcherService } from './shared/matching/skill-matcher.service';
import { MatchingService } from './shared/matching/matching.service';
import { DeduplicationService } from './shared/providers/deduplication.service';
import { FixtureJobProvider } from './shared/providers/fixture.provider';
import { JSearchProvider } from './shared/providers/jsearch.provider';
import { ProviderRegistry } from './shared/providers/provider-registry';
import { createProviderRegistry } from './shared/providers/provider-registry.factory';
import { JobSearchService } from './shared/services/job-search.service';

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
    RequirementExtractorService,
    JobCacheService,
    SkillMatcherService,
    MatchingService,
    JobSearchService,
    ProviderRegistry,
    DeduplicationService,
  ],
})
export class JobsModule {}
