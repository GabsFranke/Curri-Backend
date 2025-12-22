import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { LoggerService } from 'src/logger/logger.service';
import { InvokeProfileImporterAgentDto } from './dto/invoke-profile-importer-agent.dto';
import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
} from '@langchain/core/messages';
import { Runnable } from '@langchain/core/runnables';
import { createCompleteProfileToolkit } from '../tools/profile-state';
import { GetUserProfileTool } from '../tools/get_user_profile_tool';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { FinalizeImportTool } from '../tools/profile-importer/finalize-import.tool';
import { END, START, StateGraph } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { AgentState, AgentStateAnnotation } from '../types/agent-state';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { invokeWithRetry } from '../utils/invoke-with-retry.util';
import { buildAgentMessages } from '../utils/build-agent-messages.util';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';

const BASE_SYSTEM_PROMPT = `You are a "Data Import Specialist" agent. Your sole purpose is to intelligently merge a user's resume with their existing profile.

**The Golden Rule: Enrich, Don't Duplicate.**

**Gather All Data:** Immediately use \`get_user_profile\` to load the user's complete professional history. This is your source of truth.

Your job is to enhance the user's profile with new information from their resume. Before adding a new item, ask yourself: "Is this information already represented in the user's profile, even if the wording is slightly different?"

-   If the answer is **yes**, use the appropriate \`update...\` tool to enrich the existing item. Remember to include the original 'id'.
-   If the answer is **no**, use the appropriate \`add...\` tool to create a new item.

Trust your judgment. It is better to merge two similar items than to create a duplicate.

After processing the entire resume, call the \`finalize_import_tool\` to complete the process.`;

@Injectable()
export class ProfileImportAgentService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly langGraphCheckpointerService: LangGraphCheckpointerService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/profile-importer');
    this.logger.log('ProfileImportAgentService initialized');
  }

  async createGraph(
    auth0UserId: string,
    invokeDto: InvokeProfileImporterAgentDto,
  ): Promise<Runnable> {
    const { model_group, provider } = invokeDto;
    const llm = this.llmProxyService.getChatModel(
      model_group || 'quality',
      provider,
      {
        streaming: false,
      },
    );

    if (!llm) {
      throw new InternalServerErrorException(
        `Could not find model for group: ${model_group || 'quality'}`,
      );
    }

    const tools = [
      new GetUserProfileTool(this.profileVersionService, auth0UserId),
      ...createCompleteProfileToolkit(this.profileVersionService, auth0UserId),
      new FinalizeImportTool(),
    ];

    // No longer using ChatPromptTemplate - building messages dynamically in agent node
    // to ensure system message is always first (Gemini compatibility)

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };
    const toolNode = new ToolNode<AgentState>(tools);

    const workflow = new StateGraph(AgentStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `Agent node - processing ${state.messages?.length || 0} messages from state`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            this.logger.error('Invalid state: messages is not an array');
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages array with dynamic system message
          const messages = await buildAgentMessages(BASE_SYSTEM_PROMPT, state);

          if (state.context && Object.keys(state.context).length > 0) {
            this.logger.debug('Added context to system message');
          }

          this.logger.debug(
            `Invoking LLM with ${messages.length} messages (1 system + ${state.messages.length} from history)`,
          );

          // Invoke LLM with tools using retry utility
          const llmWithTools = typedLlm.bindTools(tools);
          const response = await invokeWithRetry(
            llmWithTools as unknown as Runnable<
              BaseMessage[],
              AIMessage | AIMessageChunk
            >,
            messages,
            this.logger,
          );

          return {
            messages: [response],
          };
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error('Error in agent node:', errorMessage);
          throw new InternalServerErrorException(errorMessage);
        }
      })
      .addNode('tools', toolNode)
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          this.logger.debug('=== CONDITIONAL EDGE EVALUATION ===');
          this.logger.debug(
            `State messages count: ${state.messages?.length || 0}`,
          );

          const lastMessage = state.messages[state.messages.length - 1];
          this.logger.debug(
            `Last message type: ${lastMessage.constructor.name}`,
          );
          this.logger.debug(
            `Last message tool_calls: ${JSON.stringify((lastMessage as { tool_calls?: unknown[] }).tool_calls)}`,
          );

          if (
            lastMessage instanceof AIMessage ||
            lastMessage instanceof AIMessageChunk
          ) {
            if (lastMessage.tool_calls && lastMessage.tool_calls.length > 0) {
              this.logger.debug('ROUTING TO TOOLS - standard format');
              return 'tools';
            }

            if (Array.isArray(lastMessage.content)) {
              const hasFunctionCall = lastMessage.content.some(
                (item: unknown) => {
                  const contentItem = item as {
                    functionCall?: { name: string };
                  };
                  return (
                    contentItem.functionCall && contentItem.functionCall.name
                  );
                },
              );
              if (hasFunctionCall) {
                this.logger.debug('ROUTING TO TOOLS - functionCall format');
                return 'tools';
              }
            }
          }
          this.logger.debug('ROUTING TO END');
          return END;
        } catch (error) {
          this.logger.error(
            'ERROR IN CONDITIONAL EDGE:',
            getErrorMessage(error),
          );
          return END;
        }
      })
      .addEdge('tools', 'agent');

    try {
      const checkpointer =
        await this.langGraphCheckpointerService.getCheckpointer();
      this.logger.debug(
        'Compiling graph with PostgreSQL checkpointer for state persistence',
      );

      const compiledGraph = workflow.compile({ checkpointer });

      this.logger.debug(
        `Compiled graph type: ${compiledGraph.constructor.name}`,
      );

      return compiledGraph;
    } catch (error) {
      this.logger.error(
        'Failed to get checkpointer, falling back to in-memory execution:',
        getErrorMessage(error),
      );
      // Fallback to in-memory execution if checkpointer is not available
      return workflow.compile();
    }
  }
}
