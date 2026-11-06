import { Module } from '@nestjs/common';
import { TaskManagementService } from './task-management.service';
import { TaskEventLogService } from './task-event-log.service';
import { DatabaseModule } from 'src/database/database.module';
import { LoggerModule } from 'src/logger/logger.module';
import { TodoRepository } from './repositories';
import { TodoService } from './services';

@Module({
  imports: [DatabaseModule, LoggerModule],
  providers: [
    TaskManagementService,
    TaskEventLogService,
    TodoRepository,
    TodoService,
  ],
  exports: [
    TaskManagementService,
    TaskEventLogService,
    TodoRepository,
    TodoService,
  ],
})
export class TaskManagementModule {}
