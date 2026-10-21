import { Module } from '@nestjs/common';
import { LlmProxyModule } from '../../llm-proxy/llm-proxy.module';
import { DatabaseModule } from '../../database/database.module';
import { ProfileDataModule } from '../../profile-data/profile-data.module';
import { BoardIndexSearchService } from './boards/board-index-search.service';
import { JobCacheService } from './cache/job-cache.service';
import { JobsMaintenanceCron } from './cache/jobs-maintenance.cron';
import { JobsMaintenanceService } from './cache/jobs-maintenance.service';
import { ExchangeRatesService } from './currency/exchange-rates.service';
import { RequirementExtractorService } from './extraction/requirement-extractor.service';
import { MatchJudgeService } from './matching/match-judge.service';
import { MatchingService } from './matching/matching.service';
import { JobPostingsService } from './postings/job-postings.service';
import { PostingBackfillService } from './postings/posting-backfill.service';
import { ProviderQueryLogService } from './postings/provider-query-log.service';
import { AshbyProvider } from './providers/ats/ashby.provider';
import { GreenhouseProvider } from './providers/ats/greenhouse.provider';
import { LeverProvider } from './providers/ats/lever.provider';
import { SmartRecruitersProvider } from './providers/ats/smartrecruiters.provider';
import { CareerjetProvider } from './providers/careerjet.provider';
import { DeduplicationService } from './providers/deduplication.service';
import { FantasticJobsProvider } from './providers/deprecated/fantastic-jobs.provider';
import { FixtureJobProvider } from './providers/fixture.provider';
import { HimalayasProvider } from './providers/himalayas.provider';
import { JobicyProvider } from './providers/jobicy.provider';
import { JobvenProvider } from './providers/jobven.provider';
import { BingJobsProvider } from './providers/openwebninja/bing-jobs.provider';
import { GlassdoorProvider } from './providers/openwebninja/glassdoor.provider';
import { GoogleJobsProvider } from './providers/openwebninja/google-jobs.provider';
import { IndeedProvider } from './providers/openwebninja/indeed.provider';
import { LinkedInProvider } from './providers/openwebninja/linkedin.provider';
import { MonsterProvider } from './providers/openwebninja/monster.provider';
import { ZipRecruiterProvider } from './providers/openwebninja/ziprecruiter.provider';
import { ProviderRegistry } from './providers/provider-registry';
import { createProviderRegistry } from './providers/provider-registry.factory';
import { ReedProvider } from './providers/reed.provider';
import { RemoteOkProvider } from './providers/remoteok.provider';
import { SerpApiProvider } from './providers/serpapi.provider';
import { TheirStackProvider } from './providers/theirstack.provider';
import { WorkableProvider } from './providers/workable.provider';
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
    ExchangeRatesService,
    JobCacheService,
    JobsMaintenanceService,
    // The web service's 03:15 run of the cleanup; never in the board index
    // job's module, which runs the cleanup at the end of each run.
    JobsMaintenanceCron,
    RequirementExtractorService,
    MatchJudgeService,
    MatchingService,
    JobPostingsService,
    PostingBackfillService,
    ProviderQueryLogService,
    DeduplicationService,
    // The board index's search side, for the four board providers; the
    // board index job's own module never imports this one.
    BoardIndexSearchService,
    GreenhouseProvider,
    LeverProvider,
    AshbyProvider,
    SmartRecruitersProvider,
    HimalayasProvider,
    JobicyProvider,
    RemoteOkProvider,
    WorkableProvider,
    TheirStackProvider,
    CareerjetProvider,
    JobvenProvider,
    ReedProvider,
    SerpApiProvider,
    IndeedProvider,
    LinkedInProvider,
    GoogleJobsProvider,
    BingJobsProvider,
    MonsterProvider,
    GlassdoorProvider,
    ZipRecruiterProvider,
    FantasticJobsProvider,
    FixtureJobProvider,
    {
      // Registration rules (env-driven, ordered) live in the factory.
      provide: ProviderRegistry,
      useFactory: (
        greenhouse: GreenhouseProvider,
        lever: LeverProvider,
        ashby: AshbyProvider,
        smartRecruiters: SmartRecruitersProvider,
        himalayas: HimalayasProvider,
        jobicy: JobicyProvider,
        remoteOk: RemoteOkProvider,
        workable: WorkableProvider,
        theirStack: TheirStackProvider,
        careerjet: CareerjetProvider,
        jobven: JobvenProvider,
        reed: ReedProvider,
        serpApi: SerpApiProvider,
        indeed: IndeedProvider,
        linkedIn: LinkedInProvider,
        googleJobs: GoogleJobsProvider,
        bingJobs: BingJobsProvider,
        monster: MonsterProvider,
        glassdoor: GlassdoorProvider,
        zipRecruiter: ZipRecruiterProvider,
        fantastic: FantasticJobsProvider,
        fixture: FixtureJobProvider,
      ) =>
        createProviderRegistry({
          greenhouse,
          lever,
          ashby,
          smartRecruiters,
          himalayas,
          jobicy,
          remoteOk,
          workable,
          theirStack,
          careerjet,
          jobven,
          reed,
          serpApi,
          indeed,
          linkedIn,
          googleJobs,
          bingJobs,
          monster,
          glassdoor,
          zipRecruiter,
          fantastic,
          fixture,
        }),
      inject: [
        GreenhouseProvider,
        LeverProvider,
        AshbyProvider,
        SmartRecruitersProvider,
        HimalayasProvider,
        JobicyProvider,
        RemoteOkProvider,
        WorkableProvider,
        TheirStackProvider,
        CareerjetProvider,
        JobvenProvider,
        ReedProvider,
        SerpApiProvider,
        IndeedProvider,
        LinkedInProvider,
        GoogleJobsProvider,
        BingJobsProvider,
        MonsterProvider,
        GlassdoorProvider,
        ZipRecruiterProvider,
        FantasticJobsProvider,
        FixtureJobProvider,
      ],
    },
    JobSearchService,
  ],
  exports: [
    ExchangeRatesService,
    JobCacheService,
    JobsMaintenanceService,
    RequirementExtractorService,
    MatchingService,
    JobPostingsService,
    ProviderQueryLogService,
    DeduplicationService,
    ProviderRegistry,
    JobSearchService,
  ],
})
export class JobsSharedModule {}
