import { Logger } from '@nestjs/common';
import { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import { Serialized } from '@langchain/core/load/serializable';
import { AgentAction, AgentFinish } from '@langchain/core/agents';

export class AgentLogger extends BaseCallbackHandler {
  private logger: Logger;
  name = 'agent_logger';

  constructor(serviceName: string) {
    super();
    this.logger = new Logger(serviceName);
  }

  handleLLMStart(llm: Serialized, prompts: string[]) {
    this.logger.debug(
      `[LLM Start] Entering LLM with prompts: ${prompts.join(', ')}`,
    );
  }

  handleChainStart(chain: Serialized) {
    this.logger.debug(`[Chain Start] Entering chain: ${chain.id.join(' -> ')}`);
  }

  handleAgentAction(action: AgentAction) {
    this.logger.debug(
      `[Agent Action] Agent is taking action: ${JSON.stringify(action)}`,
    );
  }

  handleToolStart(tool: Serialized, input: string) {
    this.logger.debug(
      `[Tool Start] Entering tool: ${tool.id.at(-1)} with input: ${input}`,
    );
  }

  handleToolEnd(output: string) {
    this.logger.debug(`[Tool End] Tool finished with output: ${output}`);
  }

  handleAgentEnd(finish: AgentFinish) {
    this.logger.debug(
      `[Agent End] Agent finished with return values: ${JSON.stringify(finish.returnValues)}`,
    );
  }
}
