import { Command, END } from '@langchain/langgraph';
import { InternalServerErrorException } from '@nestjs/common';
import { AIMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { AgentState, WorkflowTask } from '../../types/agent-state';
import { buildAgentMessages } from '../../utils/build-agent-messages.util';
import {
  parseRoutingFromResponse,
  stripRoutingTags,
  isValidRoutingDecision,
  parseWorkflowFromResponse,
  stripWorkflowTags,
  parseTaskResultFromResponse,
  stripTaskResultTags,
} from '../../utils/routing-parser.util';
import { WorkflowManager } from '../../utils/workflow-manager.util';
import { inferTier, insertSubtasks } from '../../utils/workflow-helpers.util';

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
  /** Default route when no routing decision is made */
  defaultRoute?: 'END' | 'wait_for_user';
  /** Whether to enable loop prevention (coordinators only) */
  enableLoopPrevention?: boolean;
  /** Whether to check workflow completion (coordinators only) */
  checkWorkflowCompletion?: boolean;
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
    const messages = buildAgentMessages(config.systemPrompt, state);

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

    // Parse routing decision from XML tags (optional)
    const routingDecision = parseRoutingFromResponse(fullResponse);

    // Parse task result from XML tags
    const taskResult = parseTaskResultFromResponse(fullResponse);

    // Strip workflow, routing, and task_result tags from user-facing message
    let cleanContent = stripWorkflowTags(fullResponse);
    cleanContent = stripRoutingTags(cleanContent);
    cleanContent = stripTaskResultTags(cleanContent);
    response.content = cleanContent; // Modify response in place

    // Handle task result if agent is marking a task complete/failed
    let taskResultUpdate: Partial<AgentState> = {};

    if (taskResult) {
      if (taskResult.success) {
        logger.debug(
          `${config.agentName} marking task as complete: ${taskResult.message || 'no summary'}`,
        );
        taskResultUpdate = WorkflowManager.completeTask(state, {
          summary: taskResult.message,
          warnings: taskResult.warnings,
        });
      } else {
        logger.warn(
          `${config.agentName} marking task as failed: ${taskResult.message || 'no error message'}`,
        );
        taskResultUpdate = WorkflowManager.failTask(
          state,
          taskResult.message || 'Task failed',
        );
      }
    }

    // Initialize state update
    const stateUpdate: Partial<AgentState> = {
      messages: [response],
      ...taskResultUpdate,
    };

    // Handle workflow creation (supervisor) or subtask creation (coordinators)
    if (config.agentType === 'supervisor') {
      // Supervisor creates top-level workflow plans
      if (workflowDecision?.tasks && workflowDecision.tasks.length > 0) {
        logger.debug(
          `Creating workflow plan with ${workflowDecision.tasks.length} tasks`,
        );

        const workflowPlan: WorkflowTask[] = workflowDecision.tasks.map(
          (task: { agent: string; description: string }, idx: number) => ({
            index: idx,
            id: String(idx + 1),
            depth: 0,
            tier: inferTier(task.agent),
            agent: task.agent,
            description: task.description,
            status: idx === 0 ? ('in_progress' as const) : ('pending' as const),
          }),
        );

        stateUpdate.workflow_plan = workflowPlan;
        stateUpdate.current_task_index = 0;

        logger.debug(
          `Workflow plan created: ${workflowPlan.map((t) => `${t.id}. ${t.description} [${t.tier}/${t.agent}]`).join(', ')}`,
        );
      }
    } else {
      // Coordinators create subtasks
      if (workflowDecision?.subtasks && workflowDecision.subtasks.length > 0) {
        logger.debug(
          `Coordinator creating ${workflowDecision.subtasks.length} subtasks`,
        );

        const currentTask = WorkflowManager.getCurrentTask(state);

        if (currentTask) {
          const subtasks: WorkflowTask[] = workflowDecision.subtasks.map(
            (subtask: { agent: string; description: string }, idx: number) => ({
              index: 0,
              id: `${currentTask.id}.${idx + 1}`,
              depth: currentTask.depth + 1,
              tier: inferTier(subtask.agent),
              agent: subtask.agent,
              description: subtask.description,
              status: idx === 0 ? 'in_progress' : 'pending',
            }),
          );

          const newPlan = insertSubtasks(
            state.workflow_plan!,
            state.current_task_index,
            subtasks,
          );

          stateUpdate.workflow_plan = newPlan;
          stateUpdate.current_task_index = state.current_task_index + 1;

          logger.debug(
            `Inserted ${subtasks.length} subtasks after task ${currentTask.id}. Current index: ${state.current_task_index} -> ${state.current_task_index + 1}`,
          );
        } else {
          logger.warn(
            'Coordinator tried to create subtasks but no current task found in workflow',
          );
        }
      }
    }

    // Handle no routing decision
    if (!routingDecision) {
      const defaultRoute = config.defaultRoute || 'END';
      logger.debug(`No routing decision found - defaulting to ${defaultRoute}`);

      if (defaultRoute === 'wait_for_user') {
        return new Command({
          goto: 'wait_for_user',
          update: {
            ...stateUpdate,
            next_node: undefined,
            active_specialist: undefined,
          },
        });
      } else {
        return new Command({
          goto: END,
          update: {
            ...stateUpdate,
            next_node: undefined,
            active_coordinator: undefined,
          },
        });
      }
    }

    // Validate routing decision
    if (!isValidRoutingDecision(routingDecision, config.allowedNodes)) {
      logger.warn(
        `Invalid routing decision: ${routingDecision.next}. Using default route. Valid nodes: ${config.allowedNodes.join(', ')}`,
      );

      const defaultRoute = config.defaultRoute || 'END';
      if (defaultRoute === 'wait_for_user') {
        return new Command({
          goto: 'wait_for_user',
          update: {
            ...stateUpdate,
            next_node: undefined,
            active_specialist: undefined,
          },
        });
      } else {
        return new Command({
          goto: END,
          update: {
            ...stateUpdate,
            next_node: undefined,
            active_coordinator: undefined,
          },
        });
      }
    }

    logger.debug(
      `Routing decision: ${routingDecision.next} - ${routingDecision.reasoning}`,
    );

    // Check workflow completion (coordinators only)
    if (
      config.checkWorkflowCompletion &&
      WorkflowManager.isWorkflowComplete(state)
    ) {
      logger.debug(
        'Workflow is complete - all tasks/subtasks done. Handing back to supervisor.',
      );

      // Mark parent tasks as completed if all subtasks are done
      let updatedPlan = state.workflow_plan;
      if (updatedPlan && updatedPlan.length > 0) {
        updatedPlan = updatedPlan.map((task: WorkflowTask) => {
          if (task.depth === 0 && task.status !== 'completed') {
            const subtasks = updatedPlan!.filter(
              (t: WorkflowTask) =>
                t.id.startsWith(`${task.id}.`) && t.depth === task.depth + 1,
            );

            if (subtasks.length > 0) {
              const allSubtasksCompleted = subtasks.every(
                (st: WorkflowTask) => st.status === 'completed',
              );

              if (allSubtasksCompleted) {
                logger.debug(
                  `Marking parent task ${task.id} as completed (all subtasks done)`,
                );
                return { ...task, status: 'completed' as const };
              }
            }
          }
          return task;
        });
      }

      return new Command({
        goto: END,
        update: {
          ...stateUpdate,
          workflow_plan: updatedPlan,
          active_agent: 'supervisor',
          active_specialist: undefined,
          next_node: undefined,
          agent_reasoning: 'All workflow tasks completed',
        },
      });
    }

    // Check loop prevention (coordinators only)
    if (config.enableLoopPrevention) {
      const nextAgent = routingDecision.next;

      // Check if max tasks exceeded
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
            ...WorkflowManager.reset(),
          },
        });
      }

      // Check if agent has looped (called more than 2 times)
      if (
        nextAgent !== 'supervisor' &&
        nextAgent !== '__end__' &&
        WorkflowManager.hasAgentLooped(state, nextAgent, 2)
      ) {
        logger.warn(
          `Agent loop detected: ${nextAgent} has been called more than 2 times. Routing to wait_for_user.`,
        );
        return new Command({
          goto: 'wait_for_user',
          update: {
            messages: [
              new AIMessage(
                "I've completed this task. Let me know if you need anything else!",
              ),
            ],
          },
        });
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
          active_agent: 'supervisor',
          active_specialist: undefined,
          next_node: undefined,
          agent_reasoning: routingDecision.reasoning,
        },
      });
    }

    // Handle routing to __end__
    if (routingDecision.next === '__end__') {
      if (config.agentType === 'coordinator') {
        logger.debug(
          'Coordinator routing to __end__ - staying active, waiting for user input',
        );
        return new Command({
          goto: 'wait_for_user',
          update: {
            ...stateUpdate,
            next_node: undefined,
            active_specialist: undefined,
            agent_reasoning: routingDecision.reasoning,
          },
        });
      } else {
        logger.debug('Supervisor routing to __end__ - conversation complete');
        return new Command({
          goto: END,
          update: {
            ...stateUpdate,
            next_node: undefined,
            active_coordinator: undefined,
            agent_reasoning: routingDecision.reasoning,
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
          active_agent:
            routingDecision.next !== '__end__'
              ? routingDecision.next
              : 'supervisor',
          active_coordinator:
            routingDecision.next !== '__end__'
              ? routingDecision.next
              : undefined,
          next_node: nextNode,
          agent_reasoning: routingDecision.reasoning,
        },
      });
    } else {
      return new Command({
        goto: nextNode,
        update: {
          ...stateUpdate,
          active_specialist:
            routingDecision.next !== 'supervisor'
              ? routingDecision.next
              : undefined,
          next_node: nextNode,
          agent_reasoning: routingDecision.reasoning,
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
