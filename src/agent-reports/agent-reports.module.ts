import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { AgentReportKeyGuard } from './agent-report-key.guard';
import { AgentReportsController } from './agent-reports.controller';
import { AgentReportsService } from './agent-reports.service';

/** A scheduled agent's report, emailed to the owner with the agent's key. */
@Module({
  imports: [EmailModule],
  controllers: [AgentReportsController],
  providers: [AgentReportsService, AgentReportKeyGuard],
})
export class AgentReportsModule {}
