import { Injectable } from '@nestjs/common';
import { LlmProxyService } from '../../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseTesterService } from '../../shared/base-tester.service';
import { CoordinatorStateService } from './coordinator-state.service';
import { CoordinatorTestResult } from '../../shared/interfaces';
import {
  HumanMessage,
  SystemMessage,
  BaseMessageLike,
} from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import {
  StateGraph,
  Annotation,
  START,
  END,
  Command,
  interrupt,
} from '@langchain/langgraph';
import { RoutingTool } from '../../../hierarchical/tools/routing.tool';
import { TodoWriteTool } from '../../../hierarchical/tools/todo-write.tool';
import { TodoService } from '../../../../task-management/services/todo.service';

/**
 * Coordinator test configuration
 */
interface CoordinatorTestConfig {
  name: string;
  description: string;
  testCommand: boolean;
  testInterrupt: boolean;
  testSend: boolean;
}

/**
 * Minimal coordinator prompt for testing
 */
const MINIMAL_COORDINATOR_PROMPT = `You are a Coordinator Agent for Curri.

Your role is to coordinate work between specialist agents and manage user interactions.

Available specialists:
- specialist_a: Handles task A
- specialist_b: Handles task B

You have access to routing and task management tools. Use them as needed.`;

/**
 * Level 6: Coordinator Tester
 * Tests Coordinator pattern with Command, interrupt, and Send
 */
@Injectable()
export class CoordinatorTesterService extends BaseTesterService<
  CoordinatorTestConfig,
  CoordinatorTestResult
> {
  private coordinatorConfigs: CoordinatorTestConfig[] = [];

  constructor(
    llmProxy: LlmProxyService,
    stateService: CoordinatorStateService,
    private readonly todoService: TodoService,
    logger: LoggerService,
  ) {
    super(llmProxy, stateService, logger);
    this.logger.setPath('agent/testing/level-6');
  }

  getTestName(): string {
    return 'Coordinator with Send';
  }

  getTestLevel(): number {
    return 6;
  }

  collectTestSubjects(): Promise<CoordinatorTestConfig[]> {
    // Cache on first call
    if (this.coordinatorConfigs.length === 0) {
      this.coordinatorConfigs = this.createCoordinatorConfigs();
    }
    return Promise.resolve(this.coordinatorConfigs);
  }

  protected getSubjectIdentifier(subject: CoordinatorTestConfig): string {
    return subject.name;
  }

  protected getSubjectIdentifierFromResult(
    result: CoordinatorTestResult,
  ): string | null {
    return result.coordinatorType;
  }

  /**
   * Create coordinator test configurations
   */
  private createCoordinatorConfigs(): CoordinatorTestConfig[] {
    return [
      {
        name: 'coordinator-command',
        description: 'Coordinator with Command pattern',
        testCommand: true,
        testInterrupt: false,
        testSend: false,
      },
      {
        name: 'coordinator-interrupt',
        description: 'Coordinator with interrupt (wait_for_user)',
        testCommand: false,
        testInterrupt: true,
        testSend: false,
      },
      {
        name: 'coordinator-send',
        description: 'Coordinator with Send to specialist',
        testCommand: false,
        testInterrupt: false,
        testSend: true,
      },
    ];
  }

  async runSingleTest(
    config: CoordinatorTestConfig,
    provider: string,
    modelGroup: 'fast' | 'quality',
  ): Promise<CoordinatorTestResult> {
    const startTime = Date.now();

    const result: CoordinatorTestResult = {
      coordinatorType: config.name,
      provider,
      modelGroup,
      success: false,
      sendCommandWorks: false,
      interruptWorks: false,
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
      const routingTool = new RoutingTool(
        ['specialist_a', 'specialist_b', 'wait_for_user', '__end__'],
        this.logger,
      );
      const todoWriteTool = new TodoWriteTool(
        this.todoService,
        'test-session-' + Date.now(),
      );
      const tools = [routingTool, todoWriteTool];

      // Step 3: Bind tools to LLM
      const typedLlm = llm as BaseChatModel & {
        bindTools: (tools: unknown[]) => BaseChatModel;
      };
      const llmWithTools = typedLlm.bindTools(tools);
      this.logger.debug(`  ✓ Tools bound to LLM for ${config.name}`);

      // Step 4: Create StateGraph based on test type
      if (config.testCommand) {
        await this.testCommandPattern(llmWithTools, config, result);
      } else if (config.testInterrupt) {
        await this.testInterruptPattern(llmWithTools, config, result);
      } else if (config.testSend) {
        await this.testSendPattern(llmWithTools, config, result);
      }
    } catch (error) {
      result.error = `Unexpected error: ${getErrorMessage(error)}`;
      result.errorType = 'UnexpectedError';
    }

    result.duration = Date.now() - startTime;
    return result;
  }

  /**
   * Test Command pattern (coordinator returns Command with update)
   */
  private async testCommandPattern(
    llmWithTools: unknown,
    config: CoordinatorTestConfig,
    result: CoordinatorTestResult,
  ): Promise<void> {
    try {
      // Define state annotation
      const StateAnnotation = Annotation.Root({
        messages: Annotation<BaseMessageLike[]>({
          reducer: (x, y) => x.concat(y),
        }),
      });

      // Create agent node that returns Command
      const agentNode = async (state: typeof StateAnnotation.State) => {
        const messages = [
          new SystemMessage(MINIMAL_COORDINATOR_PROMPT),
          ...state.messages,
        ];
        const response = await (llmWithTools as BaseChatModel).invoke(messages);

        // Return Command with update (coordinator pattern)
        return new Command({
          update: { messages: [response] },
        });
      };

      // Build simple graph
      const workflow = new StateGraph(StateAnnotation)
        .addNode('agent', agentNode)
        .addEdge(START, 'agent')
        .addEdge('agent', END);

      this.logger.debug(`  ✓ StateGraph created for ${config.name}`);

      // Compile graph
      const app = workflow.compile();
      this.logger.debug(`  ✓ Graph compiled for ${config.name}`);

      // Test invocation
      this.logger.debug(`  → Invoking graph for ${config.name}...`);
      const invokeStart = Date.now();

      const finalState = await app.invoke({
        messages: [new HumanMessage('Hi')],
      });

      const invokeDuration = Date.now() - invokeStart;

      // Validate response
      if (
        finalState &&
        finalState.messages &&
        Array.isArray(finalState.messages)
      ) {
        result.sendCommandWorks = true;
        this.logger.debug(`  ✓ Command pattern works for ${config.name}`);

        // Capture response
        const lastMessage = finalState.messages[finalState.messages.length - 1];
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

      result.success = result.sendCommandWorks;
    } catch (error) {
      result.error = `Command pattern test failed: ${getErrorMessage(error)}`;
      result.errorType = 'CommandPatternError';
    }
  }

  /**
   * Test interrupt pattern (wait_for_user node)
   */
  private async testInterruptPattern(
    _llmWithTools: unknown,
    config: CoordinatorTestConfig,
    result: CoordinatorTestResult,
  ): Promise<void> {
    try {
      // Define state annotation
      const StateAnnotation = Annotation.Root({
        messages: Annotation<unknown[]>({
          reducer: (x, y) => x.concat(y),
        }),
      });

      // Create wait_for_user node that calls interrupt()
      const waitForUserNode = () => {
        this.logger.debug('  → wait_for_user node - calling interrupt()');
        const userInput: unknown = interrupt('waiting_for_user_input');
        const userInputStr =
          typeof userInput === 'string' ? userInput : String(userInput);

        return {
          messages: [new HumanMessage(userInputStr)],
        };
      };

      // Build graph with interrupt
      const workflow = new StateGraph(StateAnnotation)
        .addNode('wait_for_user', waitForUserNode)
        .addEdge(START, 'wait_for_user')
        .addEdge('wait_for_user', END);

      this.logger.debug(`  ✓ StateGraph created for ${config.name}`);

      // Compile graph
      const app = workflow.compile();
      this.logger.debug(`  ✓ Graph compiled for ${config.name}`);

      // Test invocation (will be interrupted)
      this.logger.debug(`  → Invoking graph for ${config.name}...`);
      const invokeStart = Date.now();

      try {
        // This should throw an interrupt
        await app.invoke({
          messages: [new HumanMessage('Hi')],
        });

        // If we get here without interrupt, that's unexpected
        this.logger.debug(`  ⚠ No interrupt thrown (unexpected)`);
      } catch (error) {
        // Check if it's an interrupt (expected)
        const errorMsg = getErrorMessage(error);
        if (errorMsg.includes('interrupt') || errorMsg.includes('waiting')) {
          result.interruptWorks = true;
          this.logger.debug(`  ✓ Interrupt works for ${config.name}`);
        } else {
          throw error; // Re-throw if it's not an interrupt
        }
      }

      const invokeDuration = Date.now() - invokeStart;
      this.logger.debug(
        `  ✓ Invocation completed for ${config.name} (${invokeDuration}ms)`,
      );

      result.success = result.interruptWorks;
    } catch (error) {
      result.error = `Interrupt pattern test failed: ${getErrorMessage(error)}`;
      result.errorType = 'InterruptPatternError';
    }
  }

  /**
   * Test Send pattern (simplified - just test Command with goto)
   */
  private async testSendPattern(
    llmWithTools: unknown,
    config: CoordinatorTestConfig,
    result: CoordinatorTestResult,
  ): Promise<void> {
    try {
      // Define state annotation
      const StateAnnotation = Annotation.Root({
        messages: Annotation<BaseMessageLike[]>({
          reducer: (x, y) => x.concat(y),
        }),
      });

      // Create coordinator node that uses Command with goto
      const coordinatorNode = async (state: typeof StateAnnotation.State) => {
        const messages = [
          new SystemMessage(MINIMAL_COORDINATOR_PROMPT),
          ...state.messages,
        ];
        const response = await (llmWithTools as BaseChatModel).invoke(messages);

        // Return Command with goto (Send pattern)
        return new Command({
          update: { messages: [response] },
          goto: 'specialist_a', // Route to specialist
        });
      };

      // Create simple specialist node
      const specialistNode = () => {
        return Promise.resolve({
          messages: [new HumanMessage('Specialist A processed the request')],
        });
      };

      // Build graph with Send pattern
      const workflow = new StateGraph(StateAnnotation)
        .addNode('coordinator', coordinatorNode)
        .addNode('specialist_a', specialistNode)
        .addEdge(START, 'coordinator')
        .addEdge('specialist_a', END);

      this.logger.debug(`  ✓ StateGraph created for ${config.name}`);

      // Compile graph
      const app = workflow.compile();
      this.logger.debug(`  ✓ Graph compiled for ${config.name}`);

      // Test invocation
      this.logger.debug(`  → Invoking graph for ${config.name}...`);
      const invokeStart = Date.now();

      const finalState = await app.invoke({
        messages: [new HumanMessage('Hi')],
      });

      const invokeDuration = Date.now() - invokeStart;

      // Validate that we reached the specialist
      if (
        finalState &&
        finalState.messages &&
        Array.isArray(finalState.messages)
      ) {
        // Check if specialist message is in the state
        const hasSpecialistMessage = finalState.messages.some(
          (msg: unknown) =>
            msg &&
            typeof msg === 'object' &&
            'content' in msg &&
            typeof msg.content === 'string' &&
            msg.content.includes('Specialist A processed'),
        );

        if (hasSpecialistMessage) {
          result.sendCommandWorks = true;
          this.logger.debug(`  ✓ Send pattern works for ${config.name}`);
        }

        // Capture response
        const lastMessage = finalState.messages[finalState.messages.length - 1];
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

      result.success = result.sendCommandWorks;
    } catch (error) {
      result.error = `Send pattern test failed: ${getErrorMessage(error)}`;
      result.errorType = 'SendPatternError';
    }
  }
}
