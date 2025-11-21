import { Command, END } from '@langchain/langgraph';
import { InternalServerErrorException } from '@nestjs/common';
import { AIMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { AgentState } from '../../types/agent-state';
import { buildAgentMessages } from '../../utils/build-agent-messages.util';
import {
  parseRoutingFromResponse,
  parseRoutingFromResponseWithError,
  stripRoutingTags,
  isValidRoutingDecision,
  parseWorkflowFromResponse,
  stripWorkflowTags,
} from '../../utils/routing-parser.util';
import { WorkflowManager } from '../../utils/workflow-manager.util';
import {
  mergeWorkflows,
  type ParsedTask,
} from '../../utils/workflow-merge.util';
import { WorkflowPersistenceService } from '../../services/workflow-persistence.service';

/**
 * Configuration for agent node behavior
 */
export interface AgentNodeConfig {
  /** Agent type: 'supervisor' or 'coordinator' */
  agentType: 'supervisor' | 'coordinator';
  /** Agent name for logging (e.g., 'Supervisor', 'Profiling Coordinator') */
  agentName: string;
  /** System prompt for the agent */
  systemPrompt: string;
  /** Allowed routing targets for validation */
  allowedNodes: string[];
  /** Whether to enable loop prevention (coordinators only) */
  enableLoopPrevention?: boolean;
  /** Whether to check workflow completion (coordinators only) */
  checkWorkflowCompletion?: boolean;
  /** Workflow persistence service for saving workflows */
  workflowPersistence?: WorkflowPersistenceService;
  /** Chat session ID for workflow persistence */
  chatSessionId?: string;
  /** Current workflow session ID (if resuming) */
  workflowSessionId?: string;
}

/**
 * Shared agent node logic for supervisor and coordinators
 * Handles LLM invocation, response parsing, workflow management, and routing
 */
export async function executeAgentNode(
  state: AgentState,
  streamingLlm: BaseChatModel,
  logger: LoggerService,
  config: AgentNodeConfig,
): Promise<Command> {
  try {
    logger.debug(
      `${config.agentName} agent node - processing ${state.messages?.length || 0} messages`,
    );

    if (!state.messages || !Array.isArray(state.messages)) {
      throw new InternalServerErrorException(
        'Invalid agent state: messages must be an array',
      );
    }

    // Build messages with agent system prompt
    // Pass agentName and agentTier for workflow filtering (specialists get filtered view)
    const agentTier: 'supervisor' | 'coordinator' | 'specialist' =
      config.agentType === 'supervisor' ? 'supervisor' : 'coordinator';
    const messages = buildAgentMessages(
      config.systemPrompt,
      state,
      config.agentName,
      agentTier,
    );

    // Log complete system prompt for debugging (includes workflow state)
    const systemMessage = messages[0];
    const systemPromptContent =
      typeof systemMessage.content === 'string'
        ? systemMessage.content
        : JSON.stringify(systemMessage.content);
    logger.debug(`[SystemPrompt] ${config.agentName}:\n${systemPromptContent}`);

    logger.debug(
      `Invoking LLM with ${messages.length} messages (1 system + ${state.messages.length} from history)`,
    );

    // Single LLM call for both conversation and routing
    const response = await streamingLlm.invoke(messages);
    const fullResponse =
      typeof response.content === 'string'
        ? response.content
        : JSON.stringify(response.content);

    logger.debug(`Full LLM response: ${fullResponse}`);

    // Parse workflow decision from XML tags
    const workflowDecision = parseWorkflowFromResponse(fullResponse);

    // Parse routing decision from XML tags with error details
    const routingResult = parseRoutingFromResponseWithError(fullResponse);
    const routingDecision = routingResult.decision;

    // Strip workflow and routing tags from user-facing message
    let cleanContent = stripWorkflowTags(fullResponse);
    cleanContent = stripRoutingTags(cleanContent);
    response.content = cleanContent; // Modify response in place

    // Initialize state update
    const stateUpdate: Partial<AgentState> = {
      messages: [response],
    };

    // Handle workflow creation/update using merge approach
    if (workflowDecision?.tasks || workflowDecision?.subtasks) {
      const agentTier: 'supervisor' | 'coordinator' | 'specialist' =
        config.agentType === 'supervisor' ? 'supervisor' : 'coordinator';

      // Convert workflow decision to ParsedTask format
      const incomingTasks: ParsedTask[] = [];

      if (config.agentType === 'supervisor' && workflowDecision?.tasks) {
        // Supervisor creates top-level tasks
        logger.debug(
          `Supervisor creating/updating workflow with ${workflowDecision.tasks.length} tasks`,
        );

        workflowDecision.tasks.forEach(
          (
            task: {
              agent: string;
              description: string;
              status?: string;
              goal?: string;
              context?: string;
              constraints?: string;
            },
            idx: number,
          ) => {
            incomingTasks.push({
              id: String(idx + 1),
              agent: task.agent,
              description: task.description,
              status:
                (task.status as any) || (idx === 0 ? 'in_progress' : 'pending'),
              goal: task.goal,
              context: task.context,
              constraints: task.constraints,
            });
          },
        );
      } else if (workflowDecision?.subtasks) {
        // Coordinator creates subtasks
        logger.debug(
          `Coordinator creating/updating workflow with ${workflowDecision.subtasks.length} subtasks`,
        );

        // Find the coordinator's parent task (depth 0 task)
        // Coordinators should always create subtasks under their assigned root task, not under current subtask
        const currentTask = WorkflowManager.getCurrentTask(state);
        let parentId = '1'; // Default to '1' if no current task

        if (currentTask) {
          // Extract the root task ID (first segment before any dots)
          // e.g., "1.1" -> "1", "2.3.1" -> "2", "1" -> "1"
          parentId = currentTask.id.split('.')[0];
        }

        workflowDecision.subtasks.forEach(
          (
            subtask: {
              agent: string;
              description: string;
              status?: string;
              goal?: string;
              context?: string;
              constraints?: string;
            },
            idx: number,
          ) => {
            incomingTasks.push({
              id: `${parentId}.${idx + 1}`,
              agent: subtask.agent,
              description: subtask.description,
              status:
                (subtask.status as any) ||
                (idx === 0 ? 'in_progress' : 'pending'),
              goal: subtask.goal,
              context: subtask.context,
              constraints: subtask.constraints,
            });
          },
        );

        // If no current task exists, create implicit root task
        if (!currentTask && !state.workflow_plan?.length) {
          logger.debug('Creating implicit root task for coordinator workflow');
          incomingTasks.unshift({
            id: '1',
            agent: config.agentName.toLowerCase().replace(/\s+/g, '_'),
            description: `${config.agentName} workflow`,
            status: 'in_progress',
          });
        }
      }

      // Log incoming tasks for debugging
      logger.debug(
        `Incoming tasks: ${incomingTasks.map((t) => `${t.id}:${t.status}`).join(', ')}`,
      );

      // Merge with existing workflow
      const existingWorkflow = state.workflow_plan || [];
      const mergedWorkflow = mergeWorkflows(
        existingWorkflow,
        incomingTasks,
        agentTier,
        logger,
      );

      stateUpdate.workflow_plan = mergedWorkflow;

      // Log merged workflow for debugging
      logger.debug(
        `Merged workflow tasks: ${mergedWorkflow.map((t) => `${t.id}:${t.status}`).join(', ')}`,
      );

      // Update current_task_index to point to the first in_progress task
      // This is critical for specialists to see their assigned task
      const inProgressIndex = mergedWorkflow.findIndex(
        (task) => task.status === 'in_progress',
      );

      if (inProgressIndex !== -1) {
        // Found an in_progress task - update index to point to it
        stateUpdate.current_task_index = inProgressIndex;
        logger.debug(
          `Updated current_task_index to ${inProgressIndex} (task ${mergedWorkflow[inProgressIndex].id})`,
        );
      } else if (!state.workflow_plan?.length && mergedWorkflow.length > 0) {
        // New workflow with no in_progress task - start at index 0
        stateUpdate.current_task_index = 0;
        logger.debug('New workflow created, current_task_index set to 0');
      }

      logger.debug(
        `Workflow merged: ${mergedWorkflow.length} total tasks (${incomingTasks.length} incoming, ${existingWorkflow.length} existing)`,
      );

      // Persist workflow asynchronously if persistence service is available
      if (config.workflowPersistence && config.chatSessionId) {
        config.workflowPersistence
          .saveWorkflow(
            config.chatSessionId,
            mergedWorkflow,
            config.workflowSessionId,
          )
          .then((sessionId) => {
            if (sessionId) {
              logger.debug(`Workflow persisted to session: ${sessionId}`);
              // Update workflowSessionId for future saves
              if (!config.workflowSessionId) {
                config.workflowSessionId = sessionId;
              }
            }
          })
          .catch((error) => {
            logger.error(
              'Failed to persist workflow (non-blocking)',
              error instanceof Error ? error.stack : undefined,
            );
          });
      }
    }

    // Handle no routing decision - provide specific feedback to LLM
    if (!routingDecision) {
      const errorType = routingResult.error?.type || 'unknown';
      const errorDetails = routingResult.error?.details || 'Unknown error';

      logger.warn(
        `Routing parse failed (${errorType}): ${routingResult.error?.message}`,
      );

      // Add system feedback message with specific error details
      const feedbackMessage = new AIMessage({
        content: `[SYSTEM ERROR: ${routingResult.error?.message || 'No routing decision provided'}. ${errorDetails}]`,
        additional_kwargs: { is_system_feedback: true },
      });

      return new Command({
        update: {
          messages: [response, feedbackMessage],
          routing: {
            next_node: undefined, // No routing - conditional edge will route back to agent
          },
        },
      });
    }

    // Validate routing decision
    if (!isValidRoutingDecision(routingDecision, config.allowedNodes)) {
      logger.warn(
        `Invalid routing decision: ${routingDecision.next}. Agent must provide valid routing. Valid nodes: ${config.allowedNodes.join(', ')}`,
      );

      // Add system feedback message with valid targets
      const feedbackMessage = new AIMessage({
        content: `[SYSTEM ERROR: Invalid routing target "${routingDecision.next}". Valid targets are: ${config.allowedNodes.join(', ')}. Please provide a valid <routing> decision.]`,
        additional_kwargs: { is_system_feedback: true },
      });

      return new Command({
        update: {
          messages: [response, feedbackMessage],
          routing: {
            next_node: undefined, // Invalid routing - conditional edge will route back to agent
          },
        },
      });
    }

    logger.debug(
      `Routing decision: ${routingDecision.next} - ${routingDecision.reasoning}`,
    );

    // Check loop prevention (coordinators only)
    if (config.enableLoopPrevention) {
      const nextAgent = routingDecision.next;

      // Check if max tasks exceeded (hard limit: 50)
      if (WorkflowManager.hasExceededMaxTasks(state)) {
        logger.warn(
          `Workflow has exceeded max tasks (${state.max_workflow_tasks}). Routing to wait_for_user.`,
        );
        return new Command({
          goto: 'wait_for_user',
          update: {
            messages: [
              new AIMessage(
                "I've completed the available steps in this workflow. The task limit has been reached.",
              ),
            ],
            // Do not reset workflow - just stop execution
          },
        });
      }

      // Log warning at 20 tasks but allow continuation
      if (
        state.current_task_index >= 20 &&
        state.current_task_index < state.max_workflow_tasks
      ) {
        logger.warn(
          `Workflow has reached ${state.current_task_index} tasks (warning threshold: 20). Continuing but monitoring closely.`,
        );
      }

      // Check if agent has looped (hard limit: 5 calls)
      if (
        nextAgent !== 'supervisor' &&
        nextAgent !== '__end__' &&
        WorkflowManager.hasAgentLooped(state, nextAgent, 4) // 4 means 5th call will be blocked
      ) {
        logger.warn(
          `Agent loop detected: ${nextAgent} has been called 5 or more times. Routing to wait_for_user.`,
        );
        return new Command({
          goto: 'wait_for_user',
          update: {
            messages: [
              new AIMessage(
                "I've completed this task. Let me know if you need anything else!",
              ),
            ],
            // Do not reset workflow - just stop execution
          },
        });
      }

      // Log warning at 3 agent calls but allow continuation
      if (
        nextAgent !== 'supervisor' &&
        nextAgent !== '__end__' &&
        WorkflowManager.hasAgentLooped(state, nextAgent, 2) // 2 means 3rd call triggers warning
      ) {
        logger.warn(
          `Agent loop warning: ${nextAgent} has been called 3 or more times. Allowing continuation but monitoring closely.`,
        );
      }
    }

    // Handle explicit handback to supervisor (coordinators only)
    if (
      config.agentType === 'coordinator' &&
      routingDecision.next === 'supervisor'
    ) {
      logger.debug('Coordinator explicitly handing back to supervisor');
      return new Command({
        goto: END,
        update: {
          ...stateUpdate,
          routing: {
            active_agent: 'supervisor',
            active_specialist: undefined, // Clear specialist when handing back
            next_node: undefined,
            reasoning: routingDecision.reasoning,
          },
        },
      });
    }

    // Handle routing to __end__
    if (routingDecision.next === '__end__') {
      if (config.agentType === 'coordinator') {
        logger.debug(
          'Coordinator routing to __end__ - task complete, bubbling up to supervisor',
        );
        return new Command({
          goto: END,
          update: {
            ...stateUpdate,
            routing: {
              active_agent: 'supervisor', // Reset to supervisor when coordinator completes
              active_specialist: undefined, // Clear specialist
              next_node: undefined,
              reasoning: routingDecision.reasoning,
            },
          },
        });
      } else {
        logger.debug('Supervisor routing to __end__ - conversation complete');
        return new Command({
          goto: END,
          update: {
            ...stateUpdate,
            routing: {
              active_agent: 'supervisor',
              active_specialist: undefined, // Clear specialist
              next_node: undefined,
              reasoning: routingDecision.reasoning,
            },
          },
        });
      }
    }

    // Determine next node
    const nextNode =
      routingDecision.next === '__end__' ? END : routingDecision.next;

    // Build final state update based on agent type
    if (config.agentType === 'supervisor') {
      return new Command({
        goto: nextNode,
        update: {
          ...stateUpdate,
          routing: {
            active_agent:
              routingDecision.next !== '__end__'
                ? routingDecision.next
                : 'supervisor',
            active_specialist: undefined, // Clear specialist when supervisor routes
            next_node: nextNode,
            reasoning: routingDecision.reasoning,
          },
        },
      });
    } else {
      // Coordinator routing logic
      // If routing to wait_for_user, set active_agent to this coordinator
      // Clear active_specialist when coordinator agent runs (not direct specialist routing)
      const coordinatorName = config.agentName.toLowerCase().replace(/\s+/g, '_');
      
      return new Command({
        goto: nextNode,
        update: {
          ...stateUpdate,
          routing: {
            active_agent:
              routingDecision.next === 'wait_for_user'
                ? coordinatorName
                : state.routing?.active_agent || 'supervisor',
            active_specialist: undefined, // Clear when coordinator agent runs
            next_node: nextNode,
            reasoning: routingDecision.reasoning,
          },
        },
      });
    }
  } catch (error) {
    // Check if this is an interrupt exception (which is expected behavior)
    const isInterrupt =
      error &&
      typeof error === 'object' &&
      ('interrupts' in error ||
        ('name' in error && error.name === 'NodeInterrupt'));

    if (isInterrupt) {
      logger.debug('Interrupt detected - propagating to LangGraph');
      throw error;
    }

    const errorMessage = getErrorMessage(error);
    logger.error(`Error in ${config.agentName} agent node:`, errorMessage);
    throw new InternalServerErrorException(errorMessage);
  }
}
