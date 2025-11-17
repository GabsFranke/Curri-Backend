import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph, interrupt } from '@langchain/langgraph';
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
import { getErrorMessage } from '../../../../common/utils/error.utils';

const DOCUMENT_COORDINATOR_SYSTEM_PROMPT = buildCoordinatorPrompt({
  role: DOCUMENT_COORDINATOR_ROLE,
  focusArea: 'CV creation, template design, and document quality',
  specialistCapabilities: DOCUMENT_SPECIALISTS_CAPABILITIES,
  routingTargets: [
    'cv_content_specialist',
    'template_composition_specialist',
    'cv_review_specialist',
    'document_metadata_specialist',
    'supervisor',
    '__end__',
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
        modelGroup, // Use quality model for content generation
        provider,
      );

    const templateCompositionSpecialistGraph =
      this.templateCompositionSpecialistService.createGraph(
        authUserId,
        sessionId,
        modelGroup, // Use quality model for template design
        provider,
      );

    const cvReviewSpecialistGraph = this.cvReviewSpecialistService.createGraph(
      authUserId,
      sessionId,
      modelGroup, // Use quality model for review
      provider,
    );

    const documentMetadataSpecialistGraph =
      this.documentMetadataSpecialistService.createGraph(
        authUserId,
        sessionId,
        modelGroup, // Use quality model for metadata extraction
        provider,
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

    // Define allowed routing targets for validation
    const allowedNodes = [
      'cv_content_specialist',
      'template_composition_specialist',
      'cv_review_specialist',
      'document_metadata_specialist',
      'supervisor',
      '__end__',
    ];

    // Build the StateGraph with subgraph-based routing
    // Using CoordinatorStateAnnotation ensures proper reducer invocation when merging with supervisor
    const workflow = new StateGraph(CoordinatorStateAnnotation)
      .addNode('wait_for_user', (state: AgentState) => {
        // This node calls interrupt() to pause and wait for user input
        this.logger.debug('wait_for_user node - calling interrupt()');
        const userInput = interrupt('waiting_for_user_input');

        // When resumed, add the user's message to state as HumanMessage
        return {
          messages: [new HumanMessage(userInput)],
        };
      })
      .addNode('agent', (state: AgentState) =>
        executeAgentNode(state, streamingLlm, this.logger, {
          agentType: 'coordinator',
          agentName: 'Document Coordinator',
          systemPrompt: DOCUMENT_COORDINATOR_SYSTEM_PROMPT,
          allowedNodes,
          defaultRoute: 'wait_for_user',
          enableLoopPrevention: true,
          checkWorkflowCompletion: true,
        }),
      )
      // Add specialist wrapper functions as nodes (not the raw subgraphs)
      // This allows us to filter state before it merges back into coordinator
      .addNode('cv_content_specialist', callCVContentSpecialist)
      .addNode(
        'template_composition_specialist',
        callTemplateCompositionSpecialist,
      )
      .addNode('cv_review_specialist', callCVReviewSpecialist)
      .addNode('document_metadata_specialist', callDocumentMetadataSpecialist)
      .addEdge(START, 'agent')
      // Route based on next_node stored in state
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          const nextNode = (state as any).next_node || END;
          this.logger.debug(`Conditional edge routing to: ${String(nextNode)}`);
          return nextNode;
        } catch (error) {
          this.logger.error(
            'Error in conditional edge:',
            getErrorMessage(error),
          );
          return END;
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
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
