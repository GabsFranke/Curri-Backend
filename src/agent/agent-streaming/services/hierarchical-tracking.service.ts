import { Injectable } from '@nestjs/common';
import { ReplaySubject } from 'rxjs';
import { LoggerService } from 'src/logger/logger.service';
import { AgentState } from '../../types/agent-state';
import { type AgentTier } from '../../types/stream-events';
import { formatNamespaceForLogging } from '../../utils/stream-helpers';

@Injectable()
export class HierarchicalTrackingService {
  constructor(private readonly logger: LoggerService) {
    this.logger.setPath('agent/hierarchical-tracking');
  }

  /**
   * Track hierarchical agent execution using namespace for subgraph tracking
   */
  trackHierarchicalExecution(
    nodeOutput: Record<string, unknown>,
    nodeName: string,
    agentType: string,
    namespace: string[],
    tier: AgentTier,
    agentName: string,
  ): void {
    const state = nodeOutput as AgentState;

    // Log subgraph execution with namespace
    if (namespace.length > 0) {
      this.logger.debug(
        `Subgraph execution: ${formatNamespaceForLogging(namespace)} (tier: ${tier}, agent: ${agentName}, node: ${nodeName})`,
      );
    }

    // Track active coordinator and specialist from state
    if (state.active_coordinator) {
      this.logger.debug(
        `Active coordinator: ${state.active_coordinator} (tier: ${tier}, node: ${nodeName})`,
      );
    }

    if (state.active_specialist) {
      this.logger.debug(
        `Active specialist: ${state.active_specialist} (tier: ${tier}, node: ${nodeName})`,
      );
    }

    // Detect coordinator/specialist subgraph invocations from namespace
    if (namespace.length === 1) {
      this.logger.log(
        `Hierarchical execution: supervisor → ${agentName} (tier: coordinator, namespace: ${formatNamespaceForLogging(namespace)})`,
      );
    } else if (namespace.length === 2) {
      const coordinatorName = namespace[0].split(':')[0];
      this.logger.log(
        `Hierarchical execution: ${coordinatorName} → ${agentName} (tier: specialist, namespace: ${formatNamespaceForLogging(namespace)})`,
      );
    }

    // Also detect tool-based invocations (for backward compatibility during migration)
    const messages = state.messages || [];
    const lastMessage = messages[messages.length - 1];

    if (lastMessage && 'tool_calls' in lastMessage) {
      const toolCalls = (
        lastMessage as { tool_calls?: Array<{ name: string }> }
      ).tool_calls;
      if (toolCalls && toolCalls.length > 0) {
        for (const toolCall of toolCalls) {
          if (
            toolCall.name === 'document_coordinator' ||
            toolCall.name === 'profiling_coordinator'
          ) {
            this.logger.log(
              `Tool-based hierarchical execution: ${agentType} → ${toolCall.name} (tier: coordinator, node: ${nodeName})`,
            );
          }

          if (
            toolCall.name.endsWith('_specialist') ||
            toolCall.name.includes('specialist')
          ) {
            this.logger.log(
              `Tool-based hierarchical execution: ${agentType} → ${toolCall.name} (tier: specialist, node: ${nodeName})`,
            );
          }
        }
      }
    }
  }

  /**
   * Log hierarchical state tracking information with subgraph execution context
   */
  logHierarchicalState(
    state: AgentState,
    namespace: string[],
    tier: AgentTier,
    agentName: string,
  ): void {
    if (namespace.length > 0) {
      this.logger.debug(
        `Subgraph state: ${formatNamespaceForLogging(namespace)} (tier: ${tier}, agent: ${agentName})`,
      );
    }

    if (state.hierarchy_history && state.hierarchy_history.length > 0) {
      const recentHistory = state.hierarchy_history.slice(-5);
      const historyStr = recentHistory
        .map((entry) => `${entry.tier}:${entry.agent}:${entry.action}`)
        .join(' → ');
      this.logger.debug(
        `Hierarchy history (recent ${recentHistory.length} entries): ${historyStr}`,
      );
    }

    if (state.workflow_plan && state.workflow_plan.length > 0) {
      const currentStep = state.current_step || 0;
      const totalSteps = state.workflow_plan.length;
      const currentWorkflowStep = state.workflow_plan[currentStep];

      if (currentWorkflowStep) {
        this.logger.debug(
          `Workflow progress: ${currentStep + 1}/${totalSteps} - ${currentWorkflowStep.tier}:${currentWorkflowStep.agent} (${currentWorkflowStep.task}) [${currentWorkflowStep.status}]`,
        );
      } else {
        this.logger.debug(
          `Workflow progress: ${currentStep + 1}/${totalSteps}`,
        );
      }
    }
  }

  /**
   * Track and emit shared artifacts updates
   */
  trackSharedArtifacts(
    state: AgentState,
    subscriber: ReplaySubject<string>,
  ): void {
    if (
      state.shared_artifacts &&
      Object.keys(state.shared_artifacts).length > 0
    ) {
      const artifactKeys = Object.keys(state.shared_artifacts);
      this.logger.debug(`Shared artifacts updated: ${artifactKeys.join(', ')}`);

      subscriber.next(
        JSON.stringify({
          event: 'artifacts',
          data: {
            artifacts: state.shared_artifacts,
          },
        }),
      );
    }
  }

  /**
   * Extract hierarchical context from agent state and namespace for billing and tracking
   */
  extractHierarchicalContext(
    state: AgentState,
    nodeName: string,
    agentType: string,
    namespace: string[],
    tier: AgentTier,
  ): {
    tier: 'supervisor' | 'coordinator' | 'specialist' | 'unknown';
    activeCoordinator?: string;
    activeSpecialist?: string;
  } {
    let determinedTier:
      | 'supervisor'
      | 'coordinator'
      | 'specialist'
      | 'unknown' = tier;

    // Fallback to legacy tier detection if namespace is empty
    if (namespace.length === 0) {
      if (agentType === 'supervisor' || agentType === 'multi-agent') {
        determinedTier = 'supervisor';
      } else if (
        agentType.includes('coordinator') ||
        state.active_coordinator
      ) {
        determinedTier = 'coordinator';
      } else if (agentType.includes('specialist') || state.active_specialist) {
        determinedTier = 'specialist';
      }

      if (nodeName.includes('coordinator')) {
        determinedTier = 'coordinator';
      } else if (nodeName.includes('specialist')) {
        determinedTier = 'specialist';
      }
    }

    return {
      tier: determinedTier,
      activeCoordinator: state.active_coordinator,
      activeSpecialist: state.active_specialist,
    };
  }
}
