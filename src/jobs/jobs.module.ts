import { Module } from '@nestjs/common';
import { LlmProxyModule } from '../llm-proxy/llm-proxy.module';
import { DatabaseModule } from '../database/database.module';
import { JobCacheService } from './shared/cache/job-cache.service';
import { RequirementExtractorService } from './shared/extraction/requirement-extractor.service';
import { SkillMatcherService } from './shared/matching/skill-matcher.service';

@Module({
  imports: [LlmProxyModule, DatabaseModule],
  providers: [
    JobCacheService,
    RequirementExtractorService,
    SkillMatcherService,
  ],
  exports: [RequirementExtractorService, JobCacheService, SkillMatcherService],
})
export class JobsModule {}
