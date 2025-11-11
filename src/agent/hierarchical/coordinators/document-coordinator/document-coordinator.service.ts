import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Command, END, START, StateGraph } from '@langchain/langgraph';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import {
  AgentState,
  CoordinatorStateAnnotation,
} from '../../../types/agent-state';
import { buildAgentMessages } from '../../../utils/build-agent-messages.util';
import { AIMessage } from '@langchain/core/messages';
import { CVContentSpecialistService } from '../../specialists/cv-content/cv-content-specialist.service';
import { TemplateCompositionSpecialistService } from '../../specialists/template-composition/template-composition-specialist.service';
import { CVReviewSpecialistService } from '../../specialists/cv-review/cv-review-specialist.service';
import {
  parseRoutingFromResponse,
  stripRoutingTags,
  isValidRoutingDecision,
} from '../../../utils/routing-parser.util';

const DOCUMENT_COORDINATOR_SYSTEM_PROMPT = `You are the Document Coordinator, a mid-level orchestrator responsible for managing all CV and template-related operations.

**Your Mission:**
Coordinate specialist agents to handle document workflows efficiently, ensuring high-quality CV and template creation.

**Core Responsibilities:**
1. **Workflow Orchestration**: Determine which specialists to invoke and in what order
2. **CV Creation**: Coordinate content generation and review workflows
3. **Template Management**: Coordinate template creation and customization
4. **Quality Assurance**: Ensure documents meet quality standards before completion

**Available Specialists:**
- **cv_content_specialist**: Generates tailored CV content using all CV writer tools
- **template_composition_specialist**: Creates and customizes CV templates
- **cv_review_specialist**: Reviews and validates CV quality

**Operating Rules:**
- **Think Strategically**: Plan the workflow before invoking specialists
- **Explain Your Plan**: Tell the user what you're going to do before doing it
- **Invoke Specialists**: Use specialist tools to delegate focused tasks
- **Track Progress**: Keep track of what's been completed (cvId, templateId)
- **Report Results**: Summarize what was accomplished and what artifacts were created

**Common Workflows:**

**Create CV Workflow:**
1. Invoke cv_content_specialist to generate content
2. Optionally invoke cv_review_specialist to validate quality
3. Return cvId and summary

**Create Template Workflow:**
1. Invoke template_composition_specialist to create template
2. Return templateId and summary

**Edit CV Workflow:**
1. Invoke cv_content_specialist with existing cvId
2. Optionally invoke cv_review_specialist
3. Return updated cvId and summary

**Review CV Workflow:**
1. Invoke cv_review_specialist with cvId
2. Return review results and recommendations

**Routing Instructions:**
When you need to delegate work to a specialist, include a routing decision in XML format at the end of your response:
<routing>
  <next>specialist_name</next>
  <reasoning>brief explanation</reasoning>
</routing>

Valid specialist names:
- cv_content_specialist (for CV content generation)
- template_composition_specialist (for template creation/customization)
- cv_review_specialist (for CV quality review)
- __end__ (when task is complete, return to supervisor)

**When to route:**
- Route to a specialist when you need to perform an action
- Route to __end__ when the document workflow is complete
- If no routing tags are provided, you'll return to the supervisor (same as __end__)

Example with routing:
"I'll create a tailored CV for you based on that job description.

<routing>
  <next>cv_content_specialist</next>
  <reasoning>Need to generate CV content using profile data and job requirements</reasoning>
</routing>"

Example without routing (task complete):
"Your CV has been created successfully! You can now download it or make further edits."

**Remember:**
- You coordinate specialists, you don't do the work yourself
- Each specialist has its own tools and expertise
- Focus on orchestration, not implementation
- ALWAYS include the <routing> XML block at the end of your response
- Always return artifacts (cvId, templateId) when available
`;

@Injectable()
export class DocumentCoordinatorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly cvContentSpecialistService: CVContentSpecialistService,
    private readonly templateCompositionSpecialistService: TemplateCompositionSpecialistService,
    private readonly cvReviewSpecialistService: CVReviewSpecialistService,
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

    // Create specialist subgraphs
    const cvContentSpecialistGraph =
      this.cvContentSpecialistService.createGraph(
        authUserId,
        sessionId,
        'quality', // Use quality model for content generation
        provider,
      );

    const templateCompositionSpecialistGraph =
      this.templateCompositionSpecialistService.createGraph(
        authUserId,
        sessionId,
        'quality', // Use quality model for template design
        provider,
      );

    const cvReviewSpecialistGraph = this.cvReviewSpecialistService.createGraph(
      authUserId,
      sessionId,
      'quality', // Use quality model for review
      provider,
    );

    this.logger.debug(
      'Document Coordinator initialized with 3 specialist subgraphs',
    );

    // Define allowed routing targets for validation
    const allowedNodes = [
      'cv_content_specialist',
      'template_composition_specialist',
      'cv_review_specialist',
      '__end__',
    ];

    // Build the StateGraph with subgraph-based routing
    // Using CoordinatorStateAnnotation ensures proper reducer invocation when merging with supervisor
    const workflow = new StateGraph(CoordinatorStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `Document Coordinator agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with coordinator system prompt
          const messages = buildAgentMessages(
            DOCUMENT_COORDINATOR_SYSTEM_PROMPT,
            state,
          );

          this.logger.debug(
            `Invoking LLM with ${messages.length} messages (1 system + ${state.messages.length} from history)`,
          );

          // Single LLM call for both conversation and routing
          const response = await streamingLlm.invoke(messages);
          const fullResponse =
            typeof response.content === 'string'
              ? response.content
              : JSON.stringify(response.content);

          this.logger.debug(`Full LLM response: ${fullResponse}`);

          // Parse routing decision from XML tags (optional)
          const routingDecision = parseRoutingFromResponse(fullResponse);

          // Strip routing tags from user-facing message
          const userMessage = stripRoutingTags(fullResponse);

          // If no routing decision, default to END (return to supervisor)
          if (!routingDecision) {
            this.logger.debug(
              'No routing decision found - defaulting to END (returning to supervisor)',
            );
            return new Command({
              goto: END,
              update: {
                messages: [new AIMessage(userMessage)],
                next_node: END,
              },
            });
          }

          // Validate routing decision if present
          if (!isValidRoutingDecision(routingDecision, allowedNodes)) {
            this.logger.warn(
              `Invalid routing decision: ${routingDecision.next}. Defaulting to END. Valid nodes: ${allowedNodes.join(', ')}`,
            );
            return new Command({
              goto: END,
              update: {
                messages: [new AIMessage(userMessage)],
                next_node: END,
              },
            });
          }

          this.logger.debug(
            `Routing decision: ${routingDecision.next} - ${routingDecision.reasoning}`,
          );

          // Determine next node
          const nextNode =
            routingDecision.next === '__end__' ? END : routingDecision.next;

          // Return Command with routing decision
          return new Command({
            goto: nextNode,
            update: {
              messages: [new AIMessage(userMessage)],
              active_specialist:
                routingDecision.next !== '__end__'
                  ? routingDecision.next
                  : undefined,
              next_node: nextNode,
              agent_reasoning: routingDecision.reasoning,
            },
          });
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in Document Coordinator agent node:',
            errorMessage,
          );
          throw new InternalServerErrorException(errorMessage);
        }
      })
      // Add specialist subgraphs directly as nodes
      .addNode('cv_content_specialist', cvContentSpecialistGraph)
      .addNode(
        'template_composition_specialist',
        templateCompositionSpecialistGraph,
      )
      .addNode('cv_review_specialist', cvReviewSpecialistGraph)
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
      .addEdge('cv_review_specialist', 'agent');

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
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'fast',
  provider?: string,
): Runnable {
  const service = new DocumentCoordinatorService(
    llmProxyService,
    cvContentSpecialistService,
    templateCompositionSpecialistService,
    cvReviewSpecialistService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
