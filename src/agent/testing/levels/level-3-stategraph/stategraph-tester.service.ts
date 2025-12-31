import { Injectable } from '@nestjs/common';
import { LlmProxyService } from '../../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseTesterService } from '../../shared/base-tester.service';
import { StateGraphStateService } from './stategraph-state.service';
import { StateGraphTestResult } from '../../shared/interfaces';
import { HumanMessage, BaseMessageLike } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { StateGraph, Annotation, START, END } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';

/**
 * Simple test agent configuration
 */
interface TestAgentConfig {
  name: string;
  description: string;
  tools: unknown[];
}

/**
 * Level 3: StateGraph Tester
 * Tests StateGraph + ToolNode pattern (our actual architecture)
 */
@Injectable()
export class StateGraphTesterService extends BaseTesterService<
  TestAgentConfig,
  StateGraphTestResult
> {
  private agentConfigs: TestAgentConfig[] = [];

  constructor(
    llmProxy: LlmProxyService,
    stateService: StateGraphStateService,
    logger: LoggerService,
  ) {
    super(llmProxy, stateService, logger);
    this.logger.setPath('agent/testing/level-3');
  }

  getTestName(): string {
    return 'StateGraph + ToolNode';
  }

  getTestLevel(): number {
    return 3;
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
    result: StateGraphTestResult,
  ): string | null {
    return result.agentType;
  }

  /**
   * Create test agent configurations
   * These mimic our actual agent patterns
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

    // Simple calculation tool
    const calculatorTool = tool(
      ({ operation, a, b }: { operation: string; a: number; b: number }) => {
        switch (operation) {
          case 'add':
            return Promise.resolve(`${a + b}`);
          case 'subtract':
            return Promise.resolve(`${a - b}`);
          case 'multiply':
            return Promise.resolve(`${a * b}`);
          case 'divide':
            return Promise.resolve(
              b !== 0 ? `${a / b}` : 'Error: Division by zero',
            );
          default:
            return Promise.resolve('Unknown operation');
        }
      },
      {
        name: 'calculate',
        description: 'Perform a simple calculation',
        schema: z.object({
          operation: z.enum(['add', 'subtract', 'multiply', 'divide']),
          a: z.number(),
          b: z.number(),
        }),
      },
    );

    // Simple info tool
    const infoTool = tool(
      ({ topic }: { topic: string }) => {
        return Promise.resolve(`Here is information about ${topic}.`);
      },
      {
        name: 'get_info',
        description: 'Get information about a topic',
        schema: z.object({
          topic: z.string().describe('Topic to get info about'),
        }),
      },
    );

    return [
      {
        name: 'simple-agent-1-tool',
        description: 'Agent with 1 tool',
        tools: [greetingTool],
      },
      {
        name: 'simple-agent-2-tools',
        description: 'Agent with 2 tools',
        tools: [greetingTool, calculatorTool],
      },
      {
        name: 'simple-agent-3-tools',
        description: 'Agent with 3 tools',
        tools: [greetingTool, calculatorTool, infoTool],
      },
    ];
  }

  async runSingleTest(
    agentConfig: TestAgentConfig,
    provider: string,
    modelGroup: 'fast' | 'quality',
  ): Promise<StateGraphTestResult> {
    const startTime = Date.now();
    const result: StateGraphTestResult = {
      agentType: agentConfig.name,
      provider,
      modelGroup,
      success: false,
      graphCompiled: false,
      stateValid: false,
      conditionalEdgesWork: false,
      timestamp: new Date().toISOString(),
    };

    try {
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

      // Step 2: Create StateGraph with our exact pattern
      try {
        // Define state annotation (our pattern)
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

        // Build graph (our exact pattern)
        const workflow = new StateGraph(StateAnnotation)
          .addNode('agent', agentNode)
          .addNode('tools', toolNode)
          .addEdge(START, 'agent')
          .addConditionalEdges('agent', shouldContinue, {
            tools: 'tools',
            [END]: END,
          })
          .addEdge('tools', 'agent');

        this.logger.debug(`  ✓ StateGraph created for ${agentConfig.name}`);

        // Step 3: Compile graph
        const app = workflow.compile();
        result.graphCompiled = true;
        this.logger.debug(`  ✓ Graph compiled for ${agentConfig.name}`);

        // Step 4: Test invocation
        this.logger.debug(`  → Invoking graph for ${agentConfig.name}...`);
        const invokeStart = Date.now();

        const finalState = await app.invoke({
          messages: [new HumanMessage('Hi')],
        });

        const invokeDuration = Date.now() - invokeStart;

        // Step 5: Validate state
        if (
          finalState &&
          finalState.messages &&
          Array.isArray(finalState.messages)
        ) {
          result.stateValid = true;
          this.logger.debug(`  ✓ State valid for ${agentConfig.name}`);

          // Capture response
          const lastMessage =
            finalState.messages[finalState.messages.length - 1];
          if (
            lastMessage &&
            typeof lastMessage === 'object' &&
            'content' in lastMessage
          ) {
            result.llmResponse =
              typeof lastMessage.content === 'string'
                ? lastMessage.content
                : JSON.stringify(lastMessage.content);
          }
        }

        // Step 6: Check conditional edges worked
        if (finalState.messages.length > 1) {
          result.conditionalEdgesWork = true;
          this.logger.debug(
            `  ✓ Conditional edges worked for ${agentConfig.name}`,
          );
        }

        this.logger.debug(
          `  ✓ Invocation completed for ${agentConfig.name} (${invokeDuration}ms)`,
        );

        result.success = result.graphCompiled && result.stateValid;
      } catch (error) {
        result.error = `Graph execution failed: ${getErrorMessage(error)}`;
        result.errorType = 'GraphExecutionError';

        const errorMsg = getErrorMessage(error).toLowerCase();
        if (errorMsg.includes('compile')) {
          result.errorType = 'GraphCompilationError';
        } else if (errorMsg.includes('state')) {
          result.errorType = 'StateError';
        } else if (errorMsg.includes('tool')) {
          result.errorType = 'ToolNodeError';
        }
      }
    } catch (error) {
      result.error = `Unexpected error: ${getErrorMessage(error)}`;
      result.errorType = 'UnexpectedError';
    }

    result.duration = Date.now() - startTime;
    return result;
  }
}
