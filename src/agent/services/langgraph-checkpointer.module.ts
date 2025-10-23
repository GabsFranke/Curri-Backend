import { Module } from '@nestjs/common';
import { LangGraphCheckpointerService } from './langgraph-checkpointer.service';
import { LoggerModule } from 'src/logger/logger.module';

@Module({
  imports: [LoggerModule],
  providers: [LangGraphCheckpointerService],
  exports: [LangGraphCheckpointerService],
})
export class LangGraphCheckpointerModule {}
