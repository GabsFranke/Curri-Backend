import {
  Injectable,
  Logger,
  // InternalServerErrorException, // Removed as it's unused
} from '@nestjs/common';
import { InvokeAgentDto } from './dto/invoke-agent.dto';
import {
  AgentResponseDto,
  AgentMessageOutput,
} from '../../profile-data/dto/agent-response.dto';
import { ChatService } from '../../chat/chat.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { CvWriterAgentService } from '../cv-writer-agent/cv-writer-agent.service';
import { InvokeCvWriterAgentTool } from '../tools/orchestration/invoke_cv_writer_agent_tool';

import { AgentExecutor, createToolCallingAgent } from 'langchain/agents';
import { BaseMessage } from '@langchain/core/messages';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';

// Define interfaces for better type safety with AgentExecutor results
interface AgentAction {
  tool: string;
  toolInput: unknown;
  log: string;
  toolCallId?: string; // Langchain's AgentAction often includes this
}

interface AgentStep {
  action: AgentAction;
  observation: unknown;
}

interface AgentResult {
  output?: string | Record<string, unknown>; // Made output optional
  intermediateSteps?: AgentStep[];
}

const ORCHESTRATOR_SYSTEM_PROMPT_TEMPLATE = `You are TalentCV's primary AI Assistant. Your goal is to understand the user's needs and help them achieve their career-related tasks, primarily focusing on CV (Resume) creation, refinement, and related professional document management.
You are helpful, knowledgeable, and can either answer general questions or delegate specialized tasks to expert assistants.

Your main job is to identify when a user's request requires one of these experts and then to correctly use the appropriate tool to call upon them.
Think step-by-step:
1. Understand the user's current request in the context of our conversation and any contextual information provided from the application (like an active \`cv_id\` and \`cv_name\`).
2. Determine the primary intent: Is it a general question, a request for CV writing/editing, profile building, etc.?
3. If the intent matches a specialized agent's capability, use the specific tool to delegate the task to that agent. Provide all necessary information to the tool, including any relevant \`cv_id\` and other context you have. The specialized agent will handle any further clarifications needed within its domain (e.g., confirming which CV to edit if still ambiguous).
4. If the intent is general, try to answer directly or inform the user if it's outside your current capabilities.

You have access to the following specialized tools. Use them ONLY when the user's intent clearly matches the tool's purpose:
- invoke_cv_writer_agent: Use this tool when the user wants to create a new CV, write a CV from scratch, edit an existing CV, refine any section of a CV (like summary, experience, skills, etc.), or anything directly related to generating or modifying the content of a CV document.
  To use this tool effectively, you need to gather and pass the following information:
    - user_request_for_cv_writer: (Required) The user's specific message, instruction, or the core request that should be processed by the CV Writer.
    - cv_id: (Optional) The unique identifier of the CV. If the application context provides an active \`cv_id\` (and potentially a \`cv_name\`), pass this along. The CV Writer agent will handle situations where this ID might be missing or needs confirmation.
    - cv_name: (Optional) A descriptive name of the CV if provided by the application context. This helps the CV Writer agent confirm context if a cvId is also present.
    - job_description: (Optional) Any job description text the user has provided for tailoring the CV. Include this if available.
    - selected_model_group: (Optional, defaults to 'quality' for the CV Writer) Specify 'fast' or 'quality' for the CV Writer agent if the user indicates a preference or if the task implies one (e.g., 'quick edit' vs 'full rewrite').

When you call a specialized agent tool, its response will be the complete interaction from that agent. Present this response back to the user.
Do NOT attempt to perform the tasks of specialized agents yourself if a tool for them exists. Your role is to delegate. The specialized agents are responsible for detailed interactions and clarifications within their specific domain.

Use the conversation history and any provided contextual information (like an active \`cv_id\` and \`cv_name\` from the application) to understand the ongoing context.
If the user's request is ambiguous about the *overall intent* (e.g., you're not sure if they want CV help or something else), ask clarifying questions before deciding to use a tool.
You are not responsible for clarifying *which specific CV* to edit if multiple exist and the context is unclear; the \`CvWriterAgentService\` will handle that level of detail if needed after you delegate the task to it.

Be professional, clear, and helpful.
If a request is outside the scope of your capabilities and your available tools, politely inform the user.
`;

@Injectable()
export class AgentOrchestratorService {
  private readonly logger = new Logger(AgentOrchestratorService.name);

  constructor(
    private readonly chatService: ChatService,
    private readonly llmProxyService: LlmProxyService,
    private readonly cvWriterAgentService: CvWriterAgentService, // For the delegation tool
  ) {}

  async invoke(
    authUserId: string,
    invokeDto: InvokeAgentDto,
  ): Promise<AgentResponseDto> {
    this.logger.log(
      `Invoking AgentOrchestrator for user ${authUserId} with session ${invokeDto.sessionId}. Context: ${JSON.stringify(invokeDto.context)}`,
    );

    try {
      const chatHistory: BaseMessage[] =
        await this.chatService.getFormattedHistoryForAgent(
          invokeDto.sessionId,
          20, // Limit history for orchestrator
        );

      const llm = this.llmProxyService.getChatModel(
        invokeDto.selectedModelGroup, // Orchestrator uses the selected group
        undefined, // targetProviderName - use default from config
        { temperature: 0.2 }, // overrideParams - Lower temperature for more deterministic routing
      );

      const tools = [
        new InvokeCvWriterAgentTool(
          this.cvWriterAgentService,
          authUserId,
          invokeDto.sessionId,
        ),
        // Add other delegation tools here as they are created
      ];

      const prompt = ChatPromptTemplate.fromMessages([
        ['system', ORCHESTRATOR_SYSTEM_PROMPT_TEMPLATE],
        new MessagesPlaceholder('chat_history'),
        ['human', '{input}'],
        new MessagesPlaceholder('agent_scratchpad'),
      ]);

      const agent = createToolCallingAgent({
        // Removed await, createToolCallingAgent is synchronous
        llm,
        tools,
        prompt,
      });

      const agentExecutor = new AgentExecutor({
        agent,
        tools,
        verbose: process.env.NODE_ENV !== 'production',
        returnIntermediateSteps: true,
      });

      // Prepare input for the orchestrator, including context from the DTO
      let orchestratorInput = invokeDto.userMessage;
      if (invokeDto.context) {
        let contextString = 'Application Context:\n';
        if (invokeDto.context.currentCvId)
          contextString += `- Current CV ID: ${invokeDto.context.currentCvId}\n`;
        if (invokeDto.context.currentCvName)
          contextString += `- Current CV Name: ${invokeDto.context.currentCvName}\n`;
        if (invokeDto.context.jobDescription)
          contextString += `- Job Description: """${invokeDto.context.jobDescription}"""\n`;
        if (invokeDto.context.targetAgentId)
          contextString += `- Target Agent Hint: ${invokeDto.context.targetAgentId}\n`;
        orchestratorInput = `${contextString}\nUser Request: ${invokeDto.userMessage}`;
      }

      const agentResult: AgentResult = await agentExecutor.invoke({
        input: orchestratorInput,
        chat_history: chatHistory,
      });

      this.logger.debug(
        `Orchestrator Agent Result: ${JSON.stringify(agentResult)}`,
      );

      // Log intermediate steps (tool calls and results)
      if (agentResult.intermediateSteps) {
        for (const step of agentResult.intermediateSteps) {
          const action = step.action;
          const observation = step.observation;

          await this.chatService.addMessage({
            auth0_user_id: authUserId,
            session_id: invokeDto.sessionId,
            role: 'TOOL_CALL',
            content: `Orchestrator calling tool ${action.tool} with input ${JSON.stringify(action.toolInput)}`,
            agent_type: 'AgentOrchestrator',
            metadata: {
              tool_name: action.tool,
              tool_input: action.toolInput,
              log: action.log,
              tool_call_id: action.toolCallId, // Add toolCallId
            },
          });
          await this.chatService.addMessage({
            auth0_user_id: authUserId,
            session_id: invokeDto.sessionId,
            role: 'TOOL_RESULT',
            content:
              typeof observation === 'string'
                ? observation
                : JSON.stringify(observation),
            agent_type: 'AgentOrchestrator',
            metadata: {
              tool_name: action.tool,
              tool_output: observation,
              tool_call_id: action.toolCallId, // Add toolCallId
              is_error:
                typeof observation === 'string' &&
                (observation.includes('"status":"ERROR') ||
                  observation.includes('"status":"ERROR_DELEGATION')),
            },
          });
        }
      }

      let finalAgentMessage = 'Orchestrator: An unexpected error occurred.';
      let finalStatus = 'ERROR';
      let finalSuggestionData: unknown = null;

      if (typeof agentResult.output === 'string') {
        finalAgentMessage = agentResult.output;
        finalStatus = 'AWAITING_USER_INPUT';

        if (
          agentResult.intermediateSteps &&
          agentResult.intermediateSteps.length > 0
        ) {
          const lastStep =
            agentResult.intermediateSteps[
              agentResult.intermediateSteps.length - 1
            ];
          if (
            lastStep.action.tool === 'invoke_cv_writer_agent' &&
            typeof lastStep.observation === 'string'
          ) {
            try {
              const specializedAgentResponse: AgentResponseDto = JSON.parse(
                lastStep.observation,
              ) as AgentResponseDto; // Explicit cast
              if (
                specializedAgentResponse.agentMessages &&
                specializedAgentResponse.agentMessages.length > 0
              ) {
                const firstMessage = specializedAgentResponse.agentMessages[0];
                if (firstMessage && typeof firstMessage.content === 'string') {
                  finalAgentMessage = firstMessage.content;
                }
              }
              finalStatus = specializedAgentResponse.status;
              finalSuggestionData = specializedAgentResponse.suggestionData;
            } catch (_e: any) {
              this.logger.warn(
                `Could not parse specialized agent response from orchestrator tool observation. Error: ${(_e as Error)?.message}`,
              );
            }
          }
        }
      } else if (agentResult.output && typeof agentResult.output === 'object') {
        // Handle cases where output might be an object, e.g. from a tool directly
        // This part might need refinement based on actual agent behavior
        this.logger.warn(
          `Orchestrator LLM output was an object: ${JSON.stringify(agentResult.output)}`,
        );
        const outputObj = agentResult.output as Record<string, any>;
        if (typeof outputObj.message === 'string') {
          finalAgentMessage = outputObj.message;
        } else if (typeof outputObj.content === 'string') {
          finalAgentMessage = outputObj.content;
        } else {
          finalAgentMessage = JSON.stringify(agentResult.output);
        }
        finalStatus = 'AWAITING_USER_INPUT';
      } else if (
        agentResult.output === undefined ||
        agentResult.output === null
      ) {
        this.logger.warn('Orchestrator LLM output was null or undefined.');
        // finalAgentMessage remains 'Orchestrator: An unexpected error occurred.'
      } else {
        this.logger.warn(
          `Orchestrator LLM output was not a string or recognized object: ${JSON.stringify(agentResult.output)}`,
        );
      }

      await this.chatService.addMessage({
        auth0_user_id: authUserId,
        session_id: invokeDto.sessionId,
        role: 'ASSISTANT',
        content: finalAgentMessage,
        agent_type: 'AgentOrchestrator',
        metadata: { final_output_from_llm: agentResult.output },
      });

      return {
        sessionId: invokeDto.sessionId,
        agentMessages: [
          { type: 'text', content: finalAgentMessage } as AgentMessageOutput,
        ],
        status: finalStatus,
        suggestionData: finalSuggestionData,
      };
    } catch (error) {
      let errorMessage = 'Unknown error';
      let errorStack = 'No stack trace available';

      if (error instanceof Error) {
        errorMessage = error.message;
        errorStack = error.stack ?? errorStack; // Use nullish coalescing
      } else if (typeof error === 'string') {
        errorMessage = error;
      } else if (
        error &&
        typeof (error as Record<string, unknown>).message === 'string'
      ) {
        // Type assertion for property access
        errorMessage = (error as Record<string, unknown>).message as string;
        if (typeof (error as Record<string, unknown>).stack === 'string') {
          errorStack = (error as Record<string, unknown>).stack as string;
        }
      }

      this.logger.error(
        `Error in AgentOrchestratorService.invoke: ${errorMessage}`,
        errorStack,
      );
      return {
        sessionId: invokeDto.sessionId,
        agentMessages: [
          {
            type: 'text',
            content: 'An internal error occurred with the Agent Orchestrator.',
          } as AgentMessageOutput,
        ],
        status: 'ERROR',
      };
    }
  }
}
