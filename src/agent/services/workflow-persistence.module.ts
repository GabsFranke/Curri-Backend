import { Module } from '@nestjs/common';
import { WorkflowPersistenceService } from './workflow-persistence.service';
import { DatabaseModule } from '../../database/database.module';
import { LoggerModule } from '../../logger/logger.module';

/**
 * Workflow Persistence Module
 *
 * Provides workflow state persistence to the database.
 * Handles loading, saving, completing, and abandoning workflows.
 */
@Module({
  imports: [DatabaseModule, LoggerModule],
  providers: [WorkflowPersistenceService],
  exports: [WorkflowPersistenceService],
})
export class WorkflowPersistenceModule {}
