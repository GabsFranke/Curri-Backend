import { Module } from '@nestjs/common';
import { LlmProxyModule } from '../llm-proxy/llm-proxy.module';
import { DatabaseModule } from '../database/database.module';
import { ProfileDataModule } from '../profile-data/profile-data.module';
import { JobCacheService } from './shared/cache/job-cache.service';
import { RequirementExtractorService } from './shared/extraction/requirement-extractor.service';
import { SkillMatcherService } from './shared/matching/skill-matcher.service';
import { MatchingService } from './shared/matching/matching.service';

@Module({
  imports: [LlmProxyModule, DatabaseModule, ProfileDataModule],
  providers: [
    JobCacheService,
    RequirementExtractorService,
    SkillMatcherService,
    MatchingService,
  ],
  exports: [
    RequirementExtractorService,
    JobCacheService,
    SkillMatcherService,
    MatchingService,
  ],
})
export class JobsModule {}
