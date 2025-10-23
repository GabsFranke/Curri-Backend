import { Command, Positional } from 'nestjs-command';
import { Injectable } from '@nestjs/common';
import { LangGraphCheckpointerService } from 'src/agent/services/langgraph-checkpointer.service';

@Injectable()
export class GetCheckpointCommand {
  constructor(
    private readonly checkpointerService: LangGraphCheckpointerService,
  ) {}

  @Command({
    command: 'get-checkpoint <sessionId>',
    describe: 'Get the latest checkpoint for a session',
  })
  async exec(
    @Positional({
      name: 'sessionId',
      describe: 'the session id',
      type: 'string',
    })
    sessionId: string,
  ) {
    const checkpointer = await this.checkpointerService.getCheckpointer();
    const checkpoint = await checkpointer.get({
      configurable: { thread_id: sessionId },
    });

    if (checkpoint) {
      console.log(JSON.stringify(checkpoint, null, 2));
    } else {
      console.log(`No checkpoint found for session ${sessionId}`);
    }
  }
}
