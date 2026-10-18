import { Injectable } from '@nestjs/common';
import { LlmProxyService } from '../../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseTesterService } from '../../shared/base-tester.service';
import { CheckpointerStateService } from './checkpointer-state.service';
import { CheckpointerTestResult } from '../../shared/interfaces';
import { HumanMessage, BaseMessageLike } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { pgConnectionString } from '../../../../common/utils/pg-connection.utils';
import { StateGraph, Annotation, START, END } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';

/**
 * Test agent configuration
 */
interface TestAgentConfig {
  name: string;
  description: string;
  tools: unknown[];
}

/**
 * Level 4: Checkpointer Tester
 * Tests StateGraph + PostgreSQL Checkpointer (persistence)
 */
@Injectable()
export class CheckpointerTesterService extends BaseTesterService<
  TestAgentConfig,
  CheckpointerTestResult
> {
  private agentConfigs: TestAgentConfig[] = [];
  private checkpointer: PostgresSaver | null = null;
  private initPromise: Promise<void> | null = null;

  constructor(
    llmProxy: LlmProxyService,
    stateService: CheckpointerStateService,
    logger: LoggerService,
  ) {
    super(llmProxy, stateService, logger);
  }

  /**
   * Initialize PostgreSQL checkpointer
   */
  private async initializeCheckpointer(): Promise<void> {
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.doInitialize();
    return this.initPromise;
  }

  private async doInitialize(): Promise<void> {
    try {
      // Build connection string from env vars
      const databaseUrl = process.env.DATABASE_URL;

      if (!databaseUrl) {
        throw new Error('DATABASE_URL environment variable is not set');
      }

      this.logger.debug('Initializing PostgreSQL checkpointer...');
      this.checkpointer = PostgresSaver.fromConnString(
        pgConnectionString(databaseUrl),
      );

      // Setup tables
      await this.checkpointer.setup();
      this.logger.debug('Checkpointer initialized and tables setup complete');
    } catch (error) {
      this.logger.error(
        `Failed to initialize checkpointer: ${getErrorMessage(error)}`,
      );
      this.initPromise = null;
      throw error;
    }
  }

  getTestName(): string {
    return 'StateGraph + Checkpointer';
  }

  getTestLevel(): number {
    return 4;
  }

  collectTestSubjects(): Promise<TestAgentConfig[]> {
    // Cache on first call
    if (this.agentConfigs.length === 0) {
      this.agentConfigs = this.createTestAgents();
    }
    return Promise.resolve(this.agentConfigs);
  }

  protected getSubjectIdentifier(subject: TestAgentConfig): string {
    return subject.name;
  }

  protected getSubjectIdentifierFromResult(
    result: CheckpointerTestResult,
  ): string | null {
    return result.agentType;
  }

  /**
   * Create test agent configurations
   */
  private createTestAgents(): TestAgentConfig[] {
    // Simple greeting tool
    const greetingTool = tool(
      ({ name }: { name: string }) => {
        return Promise.resolve(`Hello ${name}! Nice to meet you.`);
      },
      {
        name: 'greet_user',
        description: 'Greet the user with a friendly message',
        schema: z.object({
          name: z.string().describe('User name to greet'),
        }),
      },
    );

    return [
      {
        name: 'checkpoint-agent-1-tool',
        description: 'Agent with checkpointer and 1 tool',
        tools: [greetingTool],
      },
    ];
  }

  async runSingleTest(
    agentConfig: TestAgentConfig,
    provider: string,
    modelGroup: 'fast' | 'quality',
  ): Promise<CheckpointerTestResult> {
    const startTime = Date.now();
    const threadId = `test-${provider}-${modelGroup}-${Date.now()}`;

    const result: CheckpointerTestResult = {
      agentType: agentConfig.name,
      provider,
      modelGroup,
      success: false,
      checkpointSaved: false,
      checkpointRestored: false,
      threadId,
      timestamp: new Date().toISOString(),
    };

    try {
      // Step 0: Initialize checkpointer
      await this.initializeCheckpointer();

      if (!this.checkpointer) {
        result.error = 'Checkpointer failed to initialize';
        result.errorType = 'CheckpointerInitError';
        result.duration = Date.now() - startTime;
        return result;
      }

      // Step 1: Get LLM
      let llm: BaseChatModel;
      try {
        llm = this.llmProxy.getChatModel(modelGroup, provider, {
          streaming: false,
        });
        this.logger.debug(`  ✓ LLM instance obtained for ${agentConfig.name}`);
      } catch (error) {
        result.error = `Failed to get LLM: ${getErrorMessage(error)}`;
        result.errorType = 'LLMProviderError';
        result.duration = Date.now() - startTime;
        return result;
      }

      // Step 2: Create StateGraph with checkpointer
      try {
        // Define state annotation
        const StateAnnotation = Annotation.Root({
          messages: Annotation<BaseMessageLike[]>({
            reducer: (x, y) => x.concat(y),
          }),
        });

        // Bind tools to LLM
        const typedLlm = llm as BaseChatModel & {
          bindTools: (tools: unknown[]) => BaseChatModel;
        };
        const llmWithTools = typedLlm.bindTools(agentConfig.tools);

        // Create agent node
        const agentNode = async (state: typeof StateAnnotation.State) => {
          const response = await llmWithTools.invoke(state.messages);
          return { messages: [response] };
        };

        // Create tool node
        const toolNode = new ToolNode(agentConfig.tools as never);

        // Should continue function
        const shouldContinue = (state: typeof StateAnnotation.State) => {
          const lastMessage = state.messages[state.messages.length - 1];
          if (
            lastMessage &&
            typeof lastMessage === 'object' &&
            'tool_calls' in lastMessage &&
            Array.isArray(lastMessage.tool_calls) &&
            lastMessage.tool_calls.length > 0
          ) {
            return 'tools';
          }
          return END;
        };

        // Build graph with checkpointer
        const workflow = new StateGraph(StateAnnotation)
          .addNode('agent', agentNode)
          .addNode('tools', toolNode)
          .addEdge(START, 'agent')
          .addConditionalEdges('agent', shouldContinue, {
            tools: 'tools',
            [END]: END,
          })
          .addEdge('tools', 'agent');

        const app = workflow.compile({ checkpointer: this.checkpointer });
        this.logger.debug(
          `  ✓ Graph compiled with checkpointer for ${agentConfig.name}`,
        );

        // Step 3: First invocation (creates checkpoint)
        this.logger.debug(`  → First invocation for ${agentConfig.name}...`);
        const invokeStart = Date.now();

        await app.invoke(
          {
            messages: [new HumanMessage('Hi')],
          },
          {
            configurable: { thread_id: threadId },
          },
        );

        const invokeDuration = Date.now() - invokeStart;
        this.logger.debug(
          `  ✓ First invocation completed for ${agentConfig.name} (${invokeDuration}ms)`,
        );

        // Step 4: Verify checkpoint was saved
        this.logger.debug(
          `  → Verifying checkpoint for ${agentConfig.name}...`,
        );
        const checkpoint = await this.checkpointer.get({
          configurable: { thread_id: threadId },
        });

        if (checkpoint) {
          result.checkpointSaved = true;
          this.logger.debug(`  ✓ Checkpoint saved for ${agentConfig.name}`);
        } else {
          result.error = 'Checkpoint not found after invocation';
          result.errorType = 'CheckpointSaveError';
          result.duration = Date.now() - startTime;
          return result;
        }

        // Step 5: Second invocation (restores checkpoint)
        this.logger.debug(
          `  → Second invocation (restore) for ${agentConfig.name}...`,
        );
        const restoreStart = Date.now();

        const finalState = await app.invoke(
          {
            messages: [new HumanMessage('How are you?')],
          },
          {
            configurable: { thread_id: threadId },
          },
        );

        const restoreDuration = Date.now() - restoreStart;
        this.logger.debug(
          `  ✓ Second invocation completed for ${agentConfig.name} (${restoreDuration}ms)`,
        );

        // Step 6: Verify state continuity
        if (
          finalState &&
          finalState.messages &&
          finalState.messages.length > 2
        ) {
          result.checkpointRestored = true;
          this.logger.debug(`  ✓ Checkpoint restored for ${agentConfig.name}`);
        }

        result.success = result.checkpointSaved && result.checkpointRestored;
      } catch (error) {
        result.error = `Checkpointer test failed: ${getErrorMessage(error)}`;
        result.errorType = 'CheckpointerError';

        const errorMsg = getErrorMessage(error).toLowerCase();
        if (errorMsg.includes('checkpoint')) {
          result.errorType = 'CheckpointError';
        } else if (
          errorMsg.includes('postgres') ||
          errorMsg.includes('database')
        ) {
          result.errorType = 'DatabaseError';
        } else if (errorMsg.includes('serialize')) {
          result.errorType = 'SerializationError';
        }
      }
    } catch (error) {
      result.error = `Unexpected error: ${getErrorMessage(error)}`;
      result.errorType = 'UnexpectedError';
    }

    result.duration = Date.now() - startTime;
    return result;
  }

  /**
   * Cleanup resources
   */
  async onModuleDestroy(): Promise<void> {
    if (this.checkpointer) {
      try {
        await this.checkpointer.end();
        this.logger.debug('Checkpointer connection closed');
      } catch (error) {
        this.logger.error(
          `Error closing checkpointer: ${getErrorMessage(error)}`,
        );
      }
    }
  }
}
