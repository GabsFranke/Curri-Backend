import { Module } from '@nestjs/common';
import { TaskManagementService } from './task-management.service';
import { DatabaseModule } from 'src/database/database.module';

@Module({
  imports: [DatabaseModule],
  providers: [TaskManagementService],
  exports: [TaskManagementService],
})
export class TaskManagementModule {}
