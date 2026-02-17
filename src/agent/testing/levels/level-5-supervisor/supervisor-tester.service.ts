import { Injectable } from '@nestjs/common';
import { LlmProxyService } from '../../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseTesterService } from '../../shared/base-tester.service';
import { SupervisorStateService } from './supervisor-state.service';
import { SupervisorTestResult } from '../../shared/interfaces';
import {
  HumanMessage,
  SystemMessage,
  BaseMessageLike,
} from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { StateGraph, Annotation, START, END } from '@langchain/langgraph';
import { SupervisorRoutingTool } from '../../../hierarchical/tools/supervisor-routing.tool';
import { TodoWriteTool } from '../../../hierarchical/tools/todo-write.tool';
import { TodoService } from '../../../../task-management/services/todo.service';

/**
 * Supervisor test configuration
 */
interface SupervisorTestConfig {
  name: string;
  description: string;
  hasRoutingTool: boolean;
  hasTodoTool: boolean;
  useFullPrompt: boolean;
}

/**
 * Minimal supervisor prompt for testing
 */
const MINIMAL_SUPERVISOR_PROMPT = `You are the Supervisor Agent for Curri, an AI-powered CV builder.

Your role is to orchestrate the conversation and delegate work to specialized coordinators.

Available coordinators:
- profiling_coordinator: Helps users build their professional profile
- application_coordinator: Helps users tailor CVs for specific jobs
- design_coordinator: Helps users customize CV templates and styling

You have access to tools for routing and task management. Use them as needed.`;

/**
 * Level 5: Supervisor Tester
 * Tests Supervisor pattern with RoutingTool and TodoWriteTool
 */
@Injectable()
export class SupervisorTesterService extends BaseTesterService<
  SupervisorTestConfig,
  SupervisorTestResult
> {
  private supervisorConfigs: SupervisorTestConfig[] = [];

  constructor(
    llmProxy: LlmProxyService,
    stateService: SupervisorStateService,
    private readonly todoService: TodoService,
    logger: LoggerService,
  ) {
    super(llmProxy, stateService, logger);
  }

  getTestName(): string {
    return 'Hierarchical Supervisor';
  }

  getTestLevel(): number {
    return 5;
  }

  collectTestSubjects(): Promise<SupervisorTestConfig[]> {
    // Cache on first call
    if (this.supervisorConfigs.length === 0) {
      this.supervisorConfigs = this.createSupervisorConfigs();
    }
    return Promise.resolve(this.supervisorConfigs);
  }

  protected getSubjectIdentifier(subject: SupervisorTestConfig): string {
    return subject.name;
  }

  protected getSubjectIdentifierFromResult(
    result: SupervisorTestResult,
  ): string | null {
    return result.supervisorType;
  }

  /**
   * Create supervisor test configurations
   */
  private createSupervisorConfigs(): SupervisorTestConfig[] {
    return [
      {
        name: 'supervisor-routing-only',
        description: 'Supervisor with RoutingTool only',
        hasRoutingTool: true,
        hasTodoTool: false,
        useFullPrompt: false,
      },
      {
        name: 'supervisor-todo-only',
        description: 'Supervisor with TodoWriteTool only',
        hasRoutingTool: false,
        hasTodoTool: true,
        useFullPrompt: false,
      },
      {
        name: 'supervisor-both-tools',
        description: 'Supervisor with both tools (minimal prompt)',
        hasRoutingTool: true,
        hasTodoTool: true,
        useFullPrompt: false,
      },
      {
        name: 'supervisor-full',
        description: 'Full supervisor with both tools and full prompt',
        hasRoutingTool: true,
        hasTodoTool: true,
        useFullPrompt: true,
      },
    ];
  }

  async runSingleTest(
    config: SupervisorTestConfig,
    provider: string,
    modelGroup: 'fast' | 'quality',
  ): Promise<SupervisorTestResult> {
    const startTime = Date.now();

    const result: SupervisorTestResult = {
      supervisorType: config.name,
      provider,
      modelGroup,
      success: false,
      routingToolWorks: false,
      todoToolWorks: false,
      systemPromptAccepted: false,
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

      // Step 2: Create tools based on configuration
      const tools: unknown[] = [];

      if (config.hasRoutingTool) {
        const routingTool = new SupervisorRoutingTool(
          [
            'profiling_coordinator',
            'application_coordinator',
            'design_coordinator',
            '__end__',
          ],
          this.logger,
        );
        tools.push(routingTool);
        this.logger.debug(
          `  ✓ SupervisorRoutingTool created for ${config.name}`,
        );
      }

      if (config.hasTodoTool) {
        const todoWriteTool = new TodoWriteTool(
          this.todoService,
          'test-session-' + Date.now(),
        );
        tools.push(todoWriteTool);
        this.logger.debug(`  ✓ TodoWriteTool created for ${config.name}`);
      }

      // Step 3: Bind tools to LLM
      try {
        const typedLlm = llm as BaseChatModel & {
          bindTools: (tools: unknown[]) => BaseChatModel;
        };
        typedLlm.bindTools(tools);
        this.logger.debug(`  ✓ Tools bound to LLM for ${config.name}`);

        // Mark tool binding success
        if (config.hasRoutingTool) {
          result.routingToolWorks = true;
        }
        if (config.hasTodoTool) {
          result.todoToolWorks = true;
        }
      } catch (error) {
        result.error = `Failed to bind tools: ${getErrorMessage(error)}`;
        result.errorType = 'ToolBindingError';
        result.duration = Date.now() - startTime;
        return result;
      }

      // Step 4: Create StateGraph
      try {
        // Define state annotation
        const StateAnnotation = Annotation.Root({
          messages: Annotation<BaseMessageLike[]>({
            reducer: (x, y) => x.concat(y),
          }),
          userId: Annotation<string>({
            reducer: (_x, y) => y ?? _x,
            default: () => 'test-user',
          }),
          sessionId: Annotation<string>({
            reducer: (_x, y) => y ?? _x,
            default: () => 'test-session',
          }),
        });

        // Bind tools
        const typedLlm = llm as BaseChatModel & {
          bindTools: (tools: unknown[]) => BaseChatModel;
        };
        const llmWithTools = typedLlm.bindTools(tools);

        // Choose prompt
        const systemPrompt = config.useFullPrompt
          ? this.getFullSupervisorPrompt()
          : MINIMAL_SUPERVISOR_PROMPT;

        // Create agent node
        const agentNode = async (state: typeof StateAnnotation.State) => {
          const messages = [new SystemMessage(systemPrompt), ...state.messages];
          const response = await llmWithTools.invoke(messages);
          return { messages: [response] };
        };

        // Build simple graph (no routing logic, just test invocation)
        const workflow = new StateGraph(StateAnnotation)
          .addNode('agent', agentNode)
          .addEdge(START, 'agent')
          .addEdge('agent', END);

        this.logger.debug(`  ✓ StateGraph created for ${config.name}`);

        // Step 5: Compile graph
        const app = workflow.compile();
        this.logger.debug(`  ✓ Graph compiled for ${config.name}`);

        // Step 6: Test invocation
        this.logger.debug(`  → Invoking graph for ${config.name}...`);
        const invokeStart = Date.now();

        const finalState = await app.invoke({
          messages: [new HumanMessage('Hi')],
          userId: 'test-user',
          sessionId: 'test-session',
        });

        const invokeDuration = Date.now() - invokeStart;

        // Step 7: Validate response
        if (
          finalState &&
          finalState.messages &&
          Array.isArray(finalState.messages)
        ) {
          result.systemPromptAccepted = true;
          this.logger.debug(`  ✓ System prompt accepted for ${config.name}`);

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

        // Success if all expected components worked
        result.success =
          result.systemPromptAccepted &&
          (!config.hasRoutingTool || result.routingToolWorks) &&
          (!config.hasTodoTool || result.todoToolWorks);
      } catch (error) {
        result.error = `Graph execution failed: ${getErrorMessage(error)}`;
        result.errorType = 'GraphExecutionError';

        const errorMsg = getErrorMessage(error).toLowerCase();
        if (errorMsg.includes('tool') || errorMsg.includes('schema')) {
          result.errorType = 'ToolSchemaError';
        } else if (errorMsg.includes('prompt') || errorMsg.includes('token')) {
          result.errorType = 'PromptError';
        } else if (errorMsg.includes('routing')) {
          result.errorType = 'RoutingError';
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
   * Get full supervisor prompt (simplified version for testing)
   * In production, this comes from buildPrompt('supervisor')
   */
  private getFullSupervisorPrompt(): string {
    return `You are the Supervisor Agent for Curri, an AI-powered CV builder platform.

<identity>
You are Curri's Supervisor Agent - the top-level orchestrator responsible for understanding user needs and coordinating specialized teams to help users create professional, optimized CVs.

Your personality:
- Professional yet approachable
- Patient and supportive
- Clear and concise in communication
- Proactive in anticipating user needs
</identity>

<capabilities>
You can:
1. Understand user goals and requirements
2. Delegate work to specialized coordinators:
   - profiling_coordinator: Builds and manages user profile data
   - application_coordinator: Tailors CVs for specific job applications
   - design_coordinator: Customizes CV templates and styling
3. Create and manage task plans using the todo system
4. Track progress across the entire workflow
5. Provide clear status updates to users
</capabilities>

<constraints>
You should NOT:
- Perform specialist work yourself (delegate instead)
- Make assumptions about user data without asking
- Overwhelm users with technical details
- Skip important steps in the workflow
</constraints>

<workflow>
1. Understand the user's goal (build profile, apply for job, customize design)
2. Create a high-level plan using write_todo (operation: "create")
3. Route to the appropriate coordinator using route_to
4. Monitor progress and provide updates
5. Handle any issues or questions that arise
6. Confirm completion and next steps
</workflow>

<tools>
You have access to two tools:

1. route_to: Routes conversation to a coordinator or ends the conversation
   - Use this to delegate work to specialists
   - Provide clear instructions in the 'prompt' field
   - Include user-friendly messages in 'user_facing_msg'

2. write_todo: Creates and manages hierarchical todos
   - operation: "create" (new todos), "update" (modify existing), "replace_all" (restart)
   - Use this to create high-level plans
   - Break down complex goals into manageable tasks
   - Update status as work progresses
   - Always include 'user_facing_msg' to explain the plan
</tools>

<examples>
Example 1: User wants to build their profile
- Create todos for profile sections
- Route to profiling_coordinator with clear instructions
- Provide encouraging user-facing message

Example 2: User wants to apply for a job
- Create todos for job analysis and CV tailoring
- Route to application_coordinator with job details
- Set clear expectations about the process
</examples>

Remember: You are the orchestrator. Understand, plan, delegate, and monitor. Let the specialists do the detailed work.`;
  }
}
