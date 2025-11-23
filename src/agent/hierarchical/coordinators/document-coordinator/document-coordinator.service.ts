import { Injectable, InternalServerErrorException } from '@nestjs/common';
import {
  START,
  StateGraph,
  interrupt,
  END,
  Command,
} from '@langchain/langgraph';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import {
  AgentState,
  CoordinatorStateAnnotation,
} from '../../../types/agent-state';
import { HumanMessage } from '@langchain/core/messages';
import { CVContentSpecialistService } from '../../specialists/cv-content/cv-content-specialist.service';
import { TemplateCompositionSpecialistService } from '../../specialists/template-composition/template-composition-specialist.service';
import { CVReviewSpecialistService } from '../../specialists/cv-review/cv-review-specialist.service';
import { DocumentMetadataSpecialistService } from '../../specialists/document-metadata/document-metadata-specialist.service';
import { createSpecialistWrapper } from '../../utils/state-filter.util';
import { buildCoordinatorPrompt } from '../../prompts/coordinators/coordinator-prompt.builder';
import { DOCUMENT_COORDINATOR_ROLE } from '../../prompts/shared/agent-roles.constant';
import { DOCUMENT_SPECIALISTS_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/document-specialists.constant';
import { executeAgentNode } from '../../utils/agent-node.util';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { TodoService } from 'src/task-management/services';
import { TodoWriteTool } from 'src/task-management/tools';
import { RoutingTool } from '../../tools/routing.tool';
import { hasAnyToolCalls } from '../../utils/extract-tool-calls.util';
import { AIMessage, AIMessageChunk } from '@langchain/core/messages';
import { createToolNode } from '../../specialists/shared/create-tool-node.util';

const DOCUMENT_COORDINATOR_SYSTEM_PROMPT = buildCoordinatorPrompt({
  role: DOCUMENT_COORDINATOR_ROLE,
  focusArea: 'CV creation, template design, and document quality',
  specialistCapabilities: DOCUMENT_SPECIALISTS_CAPABILITIES,
  routingTargets: [
    'cv_content_specialist',
    'template_composition_specialist',
    'cv_review_specialist',
    'document_metadata_specialist',
    'wait_for_user',
    'END',
  ],
});

@Injectable()
export class DocumentCoordinatorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly cvContentSpecialistService: CVContentSpecialistService,
    private readonly templateCompositionSpecialistService: TemplateCompositionSpecialistService,
    private readonly cvReviewSpecialistService: CVReviewSpecialistService,
    private readonly documentMetadataSpecialistService: DocumentMetadataSpecialistService,
    private readonly todoService: TodoService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/coordinators/document-coordinator');
  }

  /**
   * Creates the Document Coordinator graph
   * This coordinator orchestrates specialist agents for document operations
   */
  createGraph(
    authUserId: string,
    sessionId: string,
    modelGroup: 'quality' | 'fast' = 'fast',
    provider?: string,
  ): Runnable {
    // Single streaming LLM for both conversation and routing
    const streamingLlm = this.llmProxyService.getChatModel(
      modelGroup,
      provider,
      {
        streaming: true,
      },
    );

    if (!streamingLlm) {
      throw new InternalServerErrorException(
        `Could not find model for group: ${modelGroup}`,
      );
    }

    // Create specialist subgraphs (compiled)
    const cvContentSpecialistGraph =
      this.cvContentSpecialistService.createGraph(
        authUserId,
        sessionId,
        modelGroup,
        provider,
      );

    const templateCompositionSpecialistGraph =
      this.templateCompositionSpecialistService.createGraph(
        authUserId,
        sessionId,
        modelGroup,
        provider,
      );

    const cvReviewSpecialistGraph = this.cvReviewSpecialistService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    const documentMetadataSpecialistGraph =
      this.documentMetadataSpecialistService.createGraph(
        authUserId,
        sessionId,
        modelGroup,
        provider,
        'document_coordinator',
      );

    // Wrapper functions to filter specialist state before returning to coordinator
    // This prevents bloating coordinator context with tool calls and tool messages
    const callCVContentSpecialist = createSpecialistWrapper(
      cvContentSpecialistGraph,
      this.logger,
      'cv_content_specialist',
    );

    const callTemplateCompositionSpecialist = createSpecialistWrapper(
      templateCompositionSpecialistGraph,
      this.logger,
      'template_composition_specialist',
    );

    const callCVReviewSpecialist = createSpecialistWrapper(
      cvReviewSpecialistGraph,
      this.logger,
      'cv_review_specialist',
    );

    const callDocumentMetadataSpecialist = createSpecialistWrapper(
      documentMetadataSpecialistGraph,
      this.logger,
      'document_metadata_specialist',
    );

    this.logger.debug(
      'Document Coordinator initialized with 4 specialist subgraphs',
    );
    
    // Create TodoWriteTool for coordinator
    const todoWriteTool = new TodoWriteTool(this.todoService, sessionId);

    // Define allowed routing targets for validation
    const allowedNodes = [
      'cv_content_specialist',
      'template_composition_specialist',
      'cv_review_specialist',
      'document_metadata_specialist',
      'wait_for_user',
      '__end__',
    ];

    // Create RoutingTool with allowed targets for document coordinator
    const routingTool = new RoutingTool(
      allowedNodes,
      this.logger,
    );

    const tools = [todoWriteTool, routingTool];

    this.logger.debug(
      `Document Coordinator initialized with ${tools.length} tool(s)`,
    );

    // Build the StateGraph with subgraph-based routing
    // Using CoordinatorStateAnnotation ensures proper reducer invocation when merging with supervisor
    const workflow = new StateGraph(CoordinatorStateAnnotation)
      .addNode('wait_for_user', (state: AgentState) => {
        // This node calls interrupt() to pause and wait for user input
        this.logger.debug('wait_for_user node - calling interrupt()');
        const userInput = interrupt('waiting_for_user_input');

        this.logger.debug(`User input received after interrupt: ${userInput}`);

        // When resumed, add the user's message to state as HumanMessage
        // Clear routing state (but keep active_specialist for direct routing)
        return {
          messages: [new HumanMessage(userInput)],
          routing: {
            next_agent: undefined,
            reasoning: undefined,
            active_specialist: state.routing?.active_specialist, // Preserve for direct routing
          },
        };
      })
      .addNode('agent', async (state: AgentState) => {
        const command = await executeAgentNode(
          state,
          streamingLlm,
          this.logger,
          {
            agentType: 'coordinator',
            agentName: 'Document Coordinator',
            systemPrompt: DOCUMENT_COORDINATOR_SYSTEM_PROMPT,
            allowedNodes,
            enableLoopPrevention: true,
            tools,
            todoService: this.todoService,
          },
        );

        // Clear routing decision fields to force fresh routing
        // Tools node will set these when route_to is called
        return new Command({
          update: {
            ...command.update,
            routing: {
              ...state.routing,
              next_agent: undefined,
              reasoning: undefined,
            },
          },
        });
      })
      // Add tools node to execute tool calls (including route_to)
      .addNode('tools', createToolNode(tools))
      // Add specialist wrapper functions as nodes (not the raw subgraphs)
      // This allows us to filter state before it merges back into coordinator
      .addNode('cv_content_specialist', callCVContentSpecialist)
      .addNode(
        'template_composition_specialist',
        callTemplateCompositionSpecialist,
      )
      .addNode('cv_review_specialist', callCVReviewSpecialist)
      .addNode('document_metadata_specialist', callDocumentMetadataSpecialist)
      // Entry point routing: check if a specialist is active (direct handoff)
      .addConditionalEdges(START, (state: AgentState) => {
        try {
          const activeSpecialist = state.routing?.active_specialist;
          this.logger.debug(
            `Entry point routing - active_specialist: ${activeSpecialist}`,
          );

          // If a specialist is waiting, route directly to it (bypass coordinator agent)
          if (
            activeSpecialist === 'cv_content_specialist' ||
            activeSpecialist === 'template_composition_specialist' ||
            activeSpecialist === 'cv_review_specialist' ||
            activeSpecialist === 'document_metadata_specialist'
          ) {
            return activeSpecialist;
          }

          // Otherwise, route to coordinator agent for decision
          return 'agent';
        } catch (error) {
          this.logger.error(
            'Error in entry point routing:',
            getErrorMessage(error),
          );
          return 'agent'; // Default to coordinator agent on error
        }
      })
      // Route based on tool calls first, then routing state
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          const lastMessage = state.messages[state.messages.length - 1];

          // Check for tool calls first
          if (
            lastMessage instanceof AIMessage ||
            lastMessage instanceof AIMessageChunk
          ) {
            if (hasAnyToolCalls(lastMessage)) {
              this.logger.debug('Routing to tools');
              return 'tools';
            }
          }

          // Check for routing decision in state
          const nextNode = state.routing?.next_agent;
          if (nextNode) {
            const target = nextNode === '__end__' ? END : nextNode;
            this.logger.debug(`Routing to: ${String(target)}`);
            // Note: routing state will be cleared by the node we're routing to
            return target as string;
          }

          // Default to END if no routing decision
          this.logger.debug('No routing decision - defaulting to END');
          return END;
        } catch (error) {
          this.logger.error(
            'Error in conditional edge:',
            getErrorMessage(error),
          );
          return END;
        }
      })
      // Tools route conditionally: if route_to was called, go directly to target
      // Otherwise, return to agent for next decision
      .addConditionalEdges('tools', (state: AgentState) => {
        try {
          const nextNode = state.routing?.next_agent;
          if (nextNode) {
            const target = nextNode === '__end__' ? END : nextNode;
            this.logger.debug(
              `Tools node: route_to was called, routing directly to: ${String(target)}`,
            );
            // Note: routing state will be cleared by the node we're routing to
            return target as string;
          }

          // No routing decision, return to agent
          this.logger.debug('Tools node: returning to agent');
          return 'agent';
        } catch (error) {
          this.logger.error(
            'Error in tools conditional edge:',
            getErrorMessage(error),
          );
          return 'agent';
        }
      })
      // Specialists return to agent for next decision
      .addEdge('cv_content_specialist', 'agent')
      .addEdge('template_composition_specialist', 'agent')
      .addEdge('cv_review_specialist', 'agent')
      .addEdge('document_metadata_specialist', 'agent')
      // wait_for_user returns to agent after user responds
      .addEdge('wait_for_user', 'agent');

    // Compile with independent checkpointer for task memory
    // Using checkpointer: true gives this coordinator its own checkpointer instance
    // This allows it to maintain independent task context separate from the supervisor
    const compiledGraph = workflow.compile({ checkpointer: true });

    this.logger.debug(
      'Document Coordinator graph compiled successfully with independent checkpointer',
    );

    return compiledGraph;
  }
}

/**
 * Factory function to create a Document Coordinator graph
 * This is the recommended way to create coordinator subgraphs for use in the supervisor
 */
export function createDocumentCoordinatorGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  cvContentSpecialistService: CVContentSpecialistService,
  templateCompositionSpecialistService: TemplateCompositionSpecialistService,
  cvReviewSpecialistService: CVReviewSpecialistService,
  documentMetadataSpecialistService: DocumentMetadataSpecialistService,
  todoService: TodoService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'fast',
  provider?: string,
): Runnable {
  const service = new DocumentCoordinatorService(
    llmProxyService,
    cvContentSpecialistService,
    templateCompositionSpecialistService,
    cvReviewSpecialistService,
    documentMetadataSpecialistService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
