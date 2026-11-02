import { Module } from '@nestjs/common';
import { TestOrchestratorService } from './shared/test-orchestrator.service';
import { ToolBindingModule } from './levels/level-1-tool-binding/tool-binding.module';
import { ToolkitBindingModule } from './levels/level-2-toolkit-binding/toolkit-binding.module';
import { StateGraphModule } from './levels/level-3-stategraph/stategraph.module';
import { CheckpointerModule } from './levels/level-4-checkpointer/checkpointer.module';

@Module({
  imports: [
    ToolBindingModule,
    ToolkitBindingModule,
    StateGraphModule,
    CheckpointerModule,
  ],
  providers: [TestOrchestratorService],
  exports: [TestOrchestratorService],
})
export class TestingModule {}
