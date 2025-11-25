import { Module } from '@nestjs/common';
import { DesignCoordinatorService } from './design-coordinator.service';
import { LayoutEngineerModule } from '../../specialists/design-domain/layout-engineer/layout-engineer.module';
import { StyleStylistModule } from '../../specialists/design-domain/style-stylist/style-stylist.module';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { LoggerModule } from 'src/logger/logger.module';
import { TaskManagementModule } from 'src/task-management/task-management.module';

@Module({
  imports: [
    LayoutEngineerModule,
    StyleStylistModule,
    LlmProxyModule,
    TaskManagementModule,
    LoggerModule,
  ],
  providers: [DesignCoordinatorService],
  exports: [DesignCoordinatorService],
})
export class DesignCoordinatorModule {}
