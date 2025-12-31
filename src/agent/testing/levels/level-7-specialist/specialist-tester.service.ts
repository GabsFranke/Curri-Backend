import { Injectable } from '@nestjs/common';
import { LlmProxyService } from '../../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseTesterService } from '../../shared/base-tester.service';
import { SpecialistStateService } from './specialist-state.service';
import { SpecialistTestResult } from '../../shared/interfaces';
import {
  HumanMessage,
  SystemMessage,
  BaseMessageLike,
} from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { StateGraph, Annotation, START, END } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';

/**
 * Specialist test configuration
 */
interface SpecialistTestConfig {
  name: string;
  description: string;
  toolCount: number;
  interactive: boolean;
}

/**
 * Minimal specialist prompt for testing
 */
const MINIMAL_SPECIALIST_PROMPT = `You are a Specialist Agent for Curri.

Your role is to perform specific tasks using the tools available to you.

Use the tools to complete your assigned work.`;

/**
 * Level 7: Specialist Tester
 * Tests Specialist pattern with ToolNode
 */
@Injectable()
export class SpecialistTesterService extends BaseTesterService<
  SpecialistTestConfig,
  SpecialistTestResult
> {
  private specialistConfigs: SpecialistTestConfig[] = [];

  constructor(
    llmProxy: LlmProxyService,
    stateService: SpecialistStateService,
    logger: LoggerService,
  ) {
    super(llmProxy, stateService, logger);
    this.logger.setPath('agent/testing/level-7');
  }

  getTestName(): string {
    return 'Specialist with ToolNode';
  }

  getTestLevel(): number {
    return 7;
  }

  collectTestSubjects(): Promise<SpecialistTestConfig[]> {
    // Cache on first call
    if (this.specialistConfigs.length === 0) {
      this.specialistConfigs = this.createSpecialistConfigs();
    }
    return Promise.resolve(this.specialistConfigs);
  }

  protected getSubjectIdentifier(subject: SpecialistTestConfig): string {
    return subject.name;
  }

  protected getSubjectIdentifierFromResult(
    result: SpecialistTestResult,
  ): string | null {
    return result.specialistType;
  }

  /**
   * Create specialist test configurations
   */
  private createSpecialistConfigs(): SpecialistTestConfig[] {
    return [
      {
        name: 'specialist-1-tool',
        description: 'Non-interactive specialist with 1 tool',
        toolCount: 1,
        interactive: false,
      },
      {
        name: 'specialist-3-tools',
        description: 'Non-interactive specialist with 3 tools',
        toolCount: 3,
        interactive: false,
      },
      {
        name: 'specialist-5-tools',
        description: 'Non-interactive specialist with 5 tools',
        toolCount: 5,
        interactive: false,
      },
    ];
  }

  /**
   * Create test tools
   */
  private createTestTools(count: number): unknown[] {
    const tools: unknown[] = [];

    // Tool 1: Simple greeting
    if (count >= 1) {
      tools.push(
        tool(
          ({ name }: { name: string }) => Promise.resolve(`Hello ${name}!`),
          {
            name: 'greet',
            description: 'Greet someone',
            schema: z.object({
              name: z.string().describe('Name to greet'),
            }),
          },
        ),
      );
    }

    // Tool 2: Calculate
    if (count >= 2) {
      tools.push(
        tool(
          ({ a, b }: { a: number; b: number }) => Promise.resolve(`${a + b}`),
          {
            name: 'add',
            description: 'Add two numbers',
            schema: z.object({
              a: z.number(),
              b: z.number(),
            }),
          },
        ),
      );
    }

    // Tool 3: Get info
    if (count >= 3) {
      tools.push(
        tool(
          ({ topic }: { topic: string }) =>
            Promise.resolve(`Information about ${topic}`),
          {
            name: 'get_info',
            description: 'Get information about a topic',
            schema: z.object({
              topic: z.string(),
            }),
          },
        ),
      );
    }

    // Tool 4: Format text
    if (count >= 4) {
      tools.push(
        tool(
          ({ text }: { text: string }) => Promise.resolve(text.toUpperCase()),
          {
            name: 'format_text',
            description: 'Format text to uppercase',
            schema: z.object({
              text: z.string(),
            }),
          },
        ),
      );
    }

    // Tool 5: Count words
    if (count >= 5) {
      tools.push(
        tool(
          ({ text }: { text: string }) =>
            Promise.resolve(`${text.split(' ').length} words`),
          {
            name: 'count_words',
            description: 'Count words in text',
            schema: z.object({
              text: z.string(),
            }),
          },
        ),
      );
    }

    return tools;
  }

  async runSingleTest(
    config: SpecialistTestConfig,
    provider: string,
    modelGroup: 'fast' | 'quality',
  ): Promise<SpecialistTestResult> {
    const startTime = Date.now();

    const result: SpecialistTestResult = {
      specialistType: config.name,
      provider,
      modelGroup,
      success: false,
      toolCount: config.toolCount,
      toolNodeWorks: false,
      timestamp: new Date().toISOString(),
    };

    try {
      // Step 1: Get LLM
      let llm: BaseChatModel;
      try {
        llm = this.llmProxy.getChatModel(modelGroup, provider, {
          streaming: false,
        });
        this.logger.debug(`  ✓ LLM instance obtained for ${config.name}`);
      } catch (error) {
        result.error = `Failed to get LLM: ${getErrorMessage(error)}`;
        result.errorType = 'LLMProviderError';
        result.duration = Date.now() - startTime;
        return result;
      }

      // Step 2: Create tools
      const tools = this.createTestTools(config.toolCount);
      this.logger.debug(`  ✓ Created ${tools.length} tools for ${config.name}`);

      // Step 3: Bind tools to LLM
      try {
        const typedLlm = llm as BaseChatModel & {
          bindTools: (tools: unknown[]) => BaseChatModel;
        };
        const llmWithTools = typedLlm.bindTools(tools);
        this.logger.debug(`  ✓ Tools bound to LLM for ${config.name}`);

        // Step 4: Create StateGraph with ToolNode
        const StateAnnotation = Annotation.Root({
          messages: Annotation<BaseMessageLike[]>({
            reducer: (x, y) => x.concat(y),
          }),
        });

        // Create agent node
        const agentNode = async (state: typeof StateAnnotation.State) => {
          const messages = [
            new SystemMessage(MINIMAL_SPECIALIST_PROMPT),
            ...state.messages,
          ];
          const response = await llmWithTools.invoke(messages);
          return { messages: [response] };
        };

        // Create tool node
        const toolNode = new ToolNode(tools as never);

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

        // Build graph
        const workflow = new StateGraph(StateAnnotation)
          .addNode('agent', agentNode)
          .addNode('tools', toolNode)
          .addEdge(START, 'agent')
          .addConditionalEdges('agent', shouldContinue, {
            tools: 'tools',
            [END]: END,
          })
          .addEdge('tools', 'agent');

        this.logger.debug(`  ✓ StateGraph created for ${config.name}`);

        // Step 5: Compile graph
        const app = workflow.compile();
        this.logger.debug(`  ✓ Graph compiled for ${config.name}`);

        // Step 6: Test invocation
        this.logger.debug(`  → Invoking graph for ${config.name}...`);
        const invokeStart = Date.now();

        const finalState = await app.invoke({
          messages: [new HumanMessage('Hi')],
        });

        const invokeDuration = Date.now() - invokeStart;

        // Step 7: Validate response
        if (
          finalState &&
          finalState.messages &&
          Array.isArray(finalState.messages)
        ) {
          result.toolNodeWorks = true;
          this.logger.debug(`  ✓ ToolNode works for ${config.name}`);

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

        this.logger.debug(
          `  ✓ Invocation completed for ${config.name} (${invokeDuration}ms)`,
        );

        result.success = result.toolNodeWorks;
      } catch (error) {
        result.error = `Graph execution failed: ${getErrorMessage(error)}`;
        result.errorType = 'GraphExecutionError';

        const errorMsg = getErrorMessage(error).toLowerCase();
        if (errorMsg.includes('tool')) {
          result.errorType = 'ToolNodeError';
        } else if (errorMsg.includes('compile')) {
          result.errorType = 'GraphCompilationError';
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
