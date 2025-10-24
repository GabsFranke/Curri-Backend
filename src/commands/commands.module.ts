import { Module } from '@nestjs/common';
import { CommandModule } from 'nestjs-command';
import { GetCheckpointCommand } from './get-checkpoint.command';
import { LangGraphCheckpointerModule } from 'src/agent/services/langgraph-checkpointer.module';

@Module({
  imports: [CommandModule, LangGraphCheckpointerModule],
  providers: [GetCheckpointCommand],
  exports: [GetCheckpointCommand],
})
export class CommandsModule {}
