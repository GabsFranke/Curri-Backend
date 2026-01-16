import { Module, Global } from '@nestjs/common';
import { UiActionQueueService } from './ui-action-queue.service';
import { LoggerModule } from 'src/logger/logger.module';

/**
 * Global module for UI Action Queue Service
 *
 * This is a global module to avoid circular dependency issues.
 * The service is used by AgentStreamingModule, which has circular
 * dependencies with CvModule and other modules.
 *
 * By making this global, we ensure the service is available everywhere
 * without creating additional circular dependencies.
 */
@Global()
@Module({
  imports: [LoggerModule],
  providers: [UiActionQueueService],
  exports: [UiActionQueueService],
})
export class UiActionQueueModule {}
