import { Module } from '@nestjs/common';
import { BillingModule } from '../../../billing/billing.module';
import { DatabaseModule } from '../../../database/database.module';
import { LlmProxyModule } from '../../../llm-proxy/llm-proxy.module';
import { JobsSharedModule } from '../../shared/jobs-shared.module';
import { JobsBillingService } from '../jobs-billing.service';
import { JobsUserStateService } from '../jobs-user-state.service';
import { QueryBuilderService } from '../query-builder.service';
import { ProfileFingerprintService } from './profile-fingerprint.service';

/**
 * Per-user services shared by every Jobs For You dashboard module: user
 * state (free match claim, preferences, billed-operation lock), billing,
 * query building and the profile fingerprint. One instance each for the app.
 */
@Module({
  imports: [JobsSharedModule, BillingModule, LlmProxyModule, DatabaseModule],
  providers: [
    JobsUserStateService,
    JobsBillingService,
    QueryBuilderService,
    ProfileFingerprintService,
  ],
  exports: [
    JobsUserStateService,
    JobsBillingService,
    QueryBuilderService,
    ProfileFingerprintService,
  ],
})
export class JobsDashboardCoreModule {}
