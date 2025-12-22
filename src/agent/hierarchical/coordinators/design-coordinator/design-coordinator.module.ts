import { Module } from '@nestjs/common';
import { DesignCoordinatorService } from './design-coordinator.service';
import { DesignDirectorModule } from '../../specialists/design-domain/design-director/design-director.module';
import { TemplateEngineerModule } from '../../specialists/design-domain/template-engineer/template-engineer.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

@Module({
  imports: [
    DesignDirectorModule,
    TemplateEngineerModule,
    LlmProxyModule,
    TaskManagementModule,
    LoggerModule,
  ],
  providers: [DesignCoordinatorService],
  exports: [DesignCoordinatorService],
})
export class DesignCoordinatorModule {}
