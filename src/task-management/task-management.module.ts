import { Module } from '@nestjs/common';
import { TaskManagementService } from './task-management.service';
import { DatabaseModule } from 'src/database/database.module';
import { LoggerModule } from 'src/logger/logger.module';

@Module({
  imports: [DatabaseModule, LoggerModule],
  providers: [TaskManagementService],
  exports: [TaskManagementService],
})
export class TaskManagementModule {}
