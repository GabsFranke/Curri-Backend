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
import { ProfileSectionSpecialistService } from '../../specialists/profile-section/profile-section-specialist.service';
import { ProfileImportSpecialistService } from '../../specialists/profile-import/profile-import-specialist.service';
import { ProfileAnalysisSpecialistService } from '../../specialists/profile-analysis/profile-analysis-specialist.service';
import { ProfileMetadataSpecialistService } from '../../specialists/profile-metadata/profile-metadata-specialist.service';
import { createSpecialistWrapper } from '../../utils/state-filter.util';
import { buildCoordinatorPrompt } from '../shared-coordinator-instructions';
import { executeAgentNode } from '../../utils/agent-node.util';
import { getErrorMessage } from '../../../../common/utils/error.utils';

const PROFILING_COORDINATOR_SYSTEM_PROMPT = buildCoordinatorPrompt({
  coordinatorName: 'Profiling Coordinator',
  mission:
    'Coordinate specialist agents to handle profile workflows with a metadata-first approach, ensuring comprehensive, fact-based profile data management.',
  responsibilities: [
    '**Metadata-First Orchestration**: Ensure facts are extracted and structured before profile updates',
    '**Profile Management**: Coordinate profile section CRUD operations with fact awareness',
    '**Resume Import**: Coordinate resume parsing with metadata extraction',
    '**Profile Analysis**: Coordinate profile quality assessment and fact gap identification',
    '**Fact Awareness**: Make users conscious of missing facts that could strengthen their profile',
  ],
  specialists: [
    {
      name: 'profile_metadata_specialist',
      description:
        'Extracts structured facts (skills, technologies, metrics, achievements) from text',
    },
    {
      name: 'profile_section_specialist',
      description:
        'Manages profile sections using all profile builder and state tools',
    },
    {
      name: 'profile_import_specialist',
      description: 'Imports and parses resume/CV files',
    },
    {
      name: 'profile_analysis_specialist',
      description: 'Analyzes profile completeness and quality',
    },
  ],
  workflows: [
    {
      name: 'Add Profile Content Workflow (Metadata-First)',
      steps: [
        'If user provides narrative text, invoke profile_metadata_specialist to extract facts',
        'Invoke profile_section_specialist with extracted facts to update profile',
        'Return summary highlighting added facts',
      ],
    },
    {
      name: 'Import Resume Workflow (Metadata-First)',
      steps: [
        'Invoke profile_import_specialist to parse and import resume data',
        'Invoke profile_metadata_specialist to extract additional facts from descriptions',
        'Optionally invoke profile_analysis_specialist to assess fact completeness',
        'Return import summary with fact highlights',
      ],
    },
    {
      name: 'Analyze Profile Workflow',
      steps: [
        'Invoke profile_analysis_specialist to evaluate profile quality and fact gaps',
        'Return analysis results with fact-based recommendations',
      ],
    },
    {
      name: 'Profile Enrichment Workflow (Metadata-First)',
      steps: [
        'Invoke profile_analysis_specialist to identify fact gaps',
        'Ask user for missing facts through strategic questions',
        'Invoke profile_metadata_specialist to structure user responses',
        'Invoke profile_section_specialist to add structured facts',
        'Return enrichment summary',
      ],
    },
    {
      name: 'Enhance Existing Content Workflow',
      steps: [
        'Invoke profile_metadata_specialist to extract facts from existing descriptions',
        'Invoke profile_section_specialist to add extracted facts as metadata',
        'Return summary of fact enhancements',
      ],
    },
  ],
  validRoutingTargets: [
    'profile_metadata_specialist (for extracting facts from text)',
    'profile_section_specialist (for profile CRUD operations)',
    'profile_import_specialist (for resume import/parsing)',
    'profile_analysis_specialist (for profile quality assessment)',
    'supervisor (explicitly hand back control to supervisor)',
    '__end__ (stay active, wait for user response)',
  ],
  routingExamples: `
**Example (Metadata-First):**
<routing>
  <next>profile_metadata_specialist</next>
  <reasoning>Extract facts from user's experience description before adding to profile</reasoning>
</routing>`,
  rememberPoints: [
    '- **Metadata === Facts**: Always think "facts first, content second"',
    '- Extract facts from user input before updating profile sections',
    '- Make users aware of missing facts through strategic questioning',
    '- Provide clear summaries highlighting added/extracted facts',
    '- Consider multi-step workflows (e.g., import → extract facts → analysis → enrichment)',
  ],
});

@Injectable()
export class ProfilingCoordinatorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileMetadataSpecialistService: ProfileMetadataSpecialistService,
    private readonly profileSectionSpecialistService: ProfileSectionSpecialistService,
    private readonly profileImportSpecialistService: ProfileImportSpecialistService,
    private readonly profileAnalysisSpecialistService: ProfileAnalysisSpecialistService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath(
      'agent/hierarchical/coordinators/profiling-coordinator',
    );
  }

  /**
   * Creates the Profiling Coordinator graph
   * This coordinator orchestrates specialist agents for profile operations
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
    const profileMetadataSpecialistGraph =
      this.profileMetadataSpecialistService.createGraph(
        authUserId,
        sessionId,
        'quality', // Use quality model for metadata extraction
        provider,
      );

    const profileSectionSpecialistGraph =
      this.profileSectionSpecialistService.createGraph(
        authUserId,
        'quality', // Use quality model for profile building
        provider,
      );

    const profileImportSpecialistGraph =
      this.profileImportSpecialistService.createGraph(
        authUserId,
        'quality', // Use quality model for import parsing
        provider,
      );

    const profileAnalysisSpecialistGraph =
      this.profileAnalysisSpecialistService.createGraph(
        authUserId,
        sessionId,
        'quality', // Use quality model for analysis
        provider,
      );

    // Wrapper functions to filter specialist state before returning to coordinator
    // This prevents bloating coordinator context with tool calls and tool messages
    const callProfileMetadataSpecialist = createSpecialistWrapper(
      profileMetadataSpecialistGraph,
      this.logger,
      'profile_metadata_specialist',
    );

    const callProfileSectionSpecialist = createSpecialistWrapper(
      profileSectionSpecialistGraph,
      this.logger,
      'profile_section_specialist',
    );

    const callProfileImportSpecialist = createSpecialistWrapper(
      profileImportSpecialistGraph,
      this.logger,
      'profile_import_specialist',
    );

    const callProfileAnalysisSpecialist = createSpecialistWrapper(
      profileAnalysisSpecialistGraph,
      this.logger,
      'profile_analysis_specialist',
    );

    this.logger.debug(
      'Profiling Coordinator initialized with 4 specialist subgraphs (metadata-first approach)',
    );

    // Define allowed routing targets for validation
    const allowedNodes = [
      'profile_metadata_specialist',
      'profile_section_specialist',
      'profile_import_specialist',
      'profile_analysis_specialist',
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
          agentName: 'Profiling Coordinator',
          systemPrompt: PROFILING_COORDINATOR_SYSTEM_PROMPT,
          allowedNodes,
          defaultRoute: 'wait_for_user',
          enableLoopPrevention: true,
          checkWorkflowCompletion: true,
        }),
      )
      // Add specialist wrapper functions as nodes (not the raw subgraphs)
      // This allows us to filter state before it merges back into coordinator
      .addNode('profile_metadata_specialist', callProfileMetadataSpecialist)
      .addNode('profile_section_specialist', callProfileSectionSpecialist)
      .addNode('profile_import_specialist', callProfileImportSpecialist)
      .addNode('profile_analysis_specialist', callProfileAnalysisSpecialist)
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
      .addEdge('profile_metadata_specialist', 'agent')
      .addEdge('profile_section_specialist', 'agent')
      .addEdge('profile_import_specialist', 'agent')
      .addEdge('profile_analysis_specialist', 'agent')
      // wait_for_user returns to agent after user responds
      .addEdge('wait_for_user', 'agent');

    // Compile with independent checkpointer for task memory
    // Using checkpointer: true gives this coordinator its own checkpointer instance
    // This allows it to maintain independent task context separate from the supervisor
    const compiledGraph = workflow.compile({ checkpointer: true });

    this.logger.debug(
      'Profiling Coordinator graph compiled successfully with independent checkpointer',
    );

    return compiledGraph;
  }
}

/**
 * Factory function to create a Profiling Coordinator graph
 * This is the recommended way to create coordinator subgraphs for use in the supervisor
 */
export function createProfilingCoordinatorGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  profileMetadataSpecialistService: ProfileMetadataSpecialistService,
  profileSectionSpecialistService: ProfileSectionSpecialistService,
  profileImportSpecialistService: ProfileImportSpecialistService,
  profileAnalysisSpecialistService: ProfileAnalysisSpecialistService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'fast',
  provider?: string,
): Runnable {
  const service = new ProfilingCoordinatorService(
    llmProxyService,
    profileMetadataSpecialistService,
    profileSectionSpecialistService,
    profileImportSpecialistService,
    profileAnalysisSpecialistService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
