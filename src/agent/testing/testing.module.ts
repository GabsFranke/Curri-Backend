import { Module } from '@nestjs/common';
import { TestOrchestratorService } from './shared/test-orchestrator.service';
import { ToolBindingModule } from './levels/level-1-tool-binding/tool-binding.module';
import { ToolkitBindingModule } from './levels/level-2-toolkit-binding/toolkit-binding.module';
import { StateGraphModule } from './levels/level-3-stategraph/stategraph.module';
import { CheckpointerModule } from './levels/level-4-checkpointer/checkpointer.module';
import { SupervisorModule } from './levels/level-5-supervisor/supervisor.module';
import { CoordinatorModule } from './levels/level-6-coordinator/coordinator.module';
import { SpecialistModule } from './levels/level-7-specialist/specialist.module';
import { HierarchyModule } from './levels/level-8-hierarchy/hierarchy.module';

@Module({
  imports: [
    ToolBindingModule,
    ToolkitBindingModule,
    StateGraphModule,
    CheckpointerModule,
    SupervisorModule,
    CoordinatorModule,
    SpecialistModule,
    HierarchyModule,
  ],
  providers: [TestOrchestratorService],
  exports: [TestOrchestratorService],
})
export class TestingModule {}
