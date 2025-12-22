import { Module } from '@nestjs/common';
import { CvOperationQueueService } from './cv-operation-queue.service';
import { LoggerModule } from 'src/logger/logger.module';

/**
 * Agent Services Module
 *
 * Provides shared services used by agent modules
 */
@Module({
  imports: [LoggerModule],
  providers: [CvOperationQueueService],
  exports: [CvOperationQueueService],
})
export class AgentServicesModule {}
