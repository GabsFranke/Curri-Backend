import { Module } from '@nestjs/common';
import { LlmProxyModule } from '../llm-proxy/llm-proxy.module';
import { DatabaseModule } from '../database/database.module';
import { JobCacheService } from './shared/cache/job-cache.service';
import { RequirementExtractorService } from './shared/extraction/requirement-extractor.service';
import { SkillMatcherService } from './shared/matching/skill-matcher.service';
import { DeduplicationService } from './shared/providers/deduplication.service';
import { JSearchProvider } from './shared/providers/jsearch.provider';
import { ProviderRegistry } from './shared/providers/provider-registry';
import { JobSearchService } from './shared/services/job-search.service';

@Module({
  imports: [LlmProxyModule, DatabaseModule],
  providers: [
    JobCacheService,
    RequirementExtractorService,
    SkillMatcherService,
    DeduplicationService,
    JSearchProvider,
    {
      // Providers are registered explicitly rather than auto-discovered so the
      // fan-out order — which also decides deduplication precedence — is
      // readable in one place.
      provide: ProviderRegistry,
      useFactory: (jsearchProvider: JSearchProvider) => {
        const registry = new ProviderRegistry();
        registry.register(jsearchProvider);
        return registry;
      },
      inject: [JSearchProvider],
    },
    JobSearchService,
  ],
  exports: [
    RequirementExtractorService,
    JobCacheService,
    SkillMatcherService,
    JobSearchService,
    ProviderRegistry,
    DeduplicationService,
  ],
})
export class JobsModule {}
