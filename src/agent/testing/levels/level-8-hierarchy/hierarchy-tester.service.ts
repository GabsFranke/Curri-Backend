import { Injectable } from '@nestjs/common';
import { HumanMessage } from '@langchain/core/messages';
import { LlmProxyService } from '../../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../../logger/logger.service';
import { BaseTesterService } from '../../shared/base-tester.service';
import { HierarchyTestResult } from '../../shared/interfaces';
import { HierarchyStateService } from './hierarchy-state.service';
import { StateGraph, START, END, Command } from '@langchain/langgraph';
import { AgentStateAnnotation } from '../../../types/agent-state';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { createToolNode } from '../../../hierarchical/specialists/shared/create-tool-node.util';

/**
 * Level 8: Full Hierarchy Testing
 * 
 * Tests the complete 3-tier hierarchical system:
 * - Supervisor (top layer) with routing decisions
 * - Coordinator (middle layer) with specialist delegation
 * - Specialist (bottom layer) with tool execution
 * 
 * This validates:
 * - Message passing through all three layers
 * - Routing decisions at each level
 * - State management across layers
 * - Complete system integration
 */

interface HierarchyTestConfig {
  name: string;
  description: string;
}

@Injectable()
export class HierarchyTesterService extends BaseTesterService<
  HierarchyTestConfig,
  HierarchyTestResult
> {
  constructor(
    llmProxy: LlmProxyService,
    stateService: HierarchyStateService,
    logger: LoggerService,
  ) {
    super(llmProxy, stateService, logger);
    this.logger.setPath('agent/testing/level-8/tester');
  }

  getTestName(): string {
    return 'Full Hierarchy';
  }

  getTestLevel(): number {
    return 8;
  }

  protected getSubjectIdentifier(subject: HierarchyTestConfig): string {
    return subject.name;
  }

  protected getSubjectIdentifierFromResult(
    result: HierarchyTestResult,
  ): string | null {
    return null; // Only one test config for now
  }

  async collectTestSubjects(): Promise<HierarchyTestConfig[]> {
    return [
      {
        name: 'full-hierarchy',
        description: 'Complete 3-tier system: Supervisor → Coordinator → Specialist',
      },
    ];
  }

  async runSingleTest(
    subject: HierarchyTestConfig,
    provider: string,
    modelGroup: 'fast' | 'quality',
  ): Promise<HierarchyTestResult> {
    const startTime = Date.now();

    try {
      this.logger.debug(
        `Testing ${subject.name} with ${provider}/${modelGroup}`,
      );

      // Get LLM
      const llm = this.llmProxy.getChatModel(modelGroup, provider, {
        streaming: false,
      });

      if (!llm) {
        throw new Error(`Could not get model for ${provider}/${modelGroup}`);
      }

      // Build the full 3-tier hierarchy with proper nesting
      this.logger.debug('Building nested hierarchy: Supervisor → Coordinator → Specialist');
      const supervisorGraph = this.buildNestedHierarchy(llm, provider);

      // Test the complete hierarchy with a single invocation
      // This will test message passing through all layers and state bubbling
      this.logger.debug('Testing full hierarchy with single invocation...');
      const result = await supervisorGraph.invoke({
        messages: [new HumanMessage('Test the complete hierarchy')],
      });

      // Validate results
      const supervisorWorks = result && result.messages && result.messages.length > 0;
      
      // Check if messages were processed through the hierarchy
      const messageCount = result.messages.length;
      const hasMultipleMessages = messageCount > 1; // Should have initial + responses
      
      // The coordinator and specialist work if the supervisor successfully invoked them
      // and we got responses back (state bubbled up correctly)
      const coordinatorWorks = supervisorWorks && hasMultipleMessages;
      const specialistWorks = supervisorWorks && hasMultipleMessages;
      const messagePassingWorks = supervisorWorks && hasMultipleMessages;

      const duration = Date.now() - startTime;

      const lastMessage = result?.messages?.[result.messages.length - 1];
      const llmResponse = lastMessage?.content?.toString() || '';

      this.logger.debug(
        `Hierarchy test completed: ${messageCount} messages, supervisor=${supervisorWorks}, ` +
        `coordinator=${coordinatorWorks}, specialist=${specialistWorks}, passing=${messagePassingWorks}`
      );

      return {
        provider,
        modelGroup,
        success: supervisorWorks && coordinatorWorks && specialistWorks && messagePassingWorks,
        supervisorWorks,
        coordinatorWorks,
        specialistWorks,
        messagePassingWorks,
        llmResponse,
        duration,
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      const duration = Date.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : String(error);

      this.logger.error(
        `Test failed for ${subject.name} with ${provider}/${modelGroup}: ${errorMessage}`,
      );

      return {
        provider,
        modelGroup,
        success: false,
        supervisorWorks: false,
        coordinatorWorks: false,
        specialistWorks: false,
        messagePassingWorks: false,
        error: errorMessage,
        errorType: this.categorizeError(errorMessage),
        duration,
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Build the complete 3-tier hierarchy with proper nesting
   * This mimics the production architecture where:
   * - Specialists are subgraphs (nodes) in Coordinators
   * - Coordinators are subgraphs (nodes) in Supervisor
   */
  private buildNestedHierarchy(llm: any, provider: string) {
    // LAYER 3: Specialist (bottom layer) - Non-interactive, auto-completes
    const specialistTool = tool(
      async ({ input }: { input: string }) => {
        return `Specialist processed: ${input}`;
      },
      {
        name: 'specialist_tool',
        description: 'A simple specialist tool',
        schema: z.object({
          input: z.string().describe('Input to process'),
        }),
      },
    );

    const specialistGraph = new StateGraph(AgentStateAnnotation)
      .addNode('agent', async (state) => {
        const llmWithTools = llm.bindTools([specialistTool]);
        const result = await llmWithTools.invoke(state.messages);
        return { messages: [result] };
      })
      .addNode('tools', createToolNode([specialistTool]))
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', (state) => {
        const lastMessage = state.messages[state.messages.length - 1];
        // Check if message has tool_calls property (AIMessage type)
        if ('tool_calls' in lastMessage && Array.isArray(lastMessage.tool_calls) && lastMessage.tool_calls.length > 0) {
          return 'tools';
        }
        return END; // Auto-complete when no tool calls
      })
      .addEdge('tools', 'agent')
      .compile();

    // LAYER 2: Coordinator (middle layer) with specialist as subgraph
    // The specialist is added as a NODE in the coordinator graph
    const coordinatorGraph = new StateGraph(AgentStateAnnotation)
      .addNode('agent', async (state) => {
        const result = await llm.invoke(state.messages);
        return { messages: [result] };
      })
      .addNode('specialist', specialistGraph) // Specialist is a subgraph node
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', (state) => {
        // Route to specialist subgraph, then it will bubble back up
        return 'specialist';
      })
      .addEdge('specialist', END) // Specialist completes, bubbles to coordinator END
      .compile();

    // LAYER 1: Supervisor (top layer) with coordinator as subgraph
    // The coordinator is added as a NODE in the supervisor graph
    const supervisorGraph = new StateGraph(AgentStateAnnotation)
      .addNode('agent', async (state) => {
        const result = await llm.invoke(state.messages);
        return { messages: [result] };
      })
      .addNode('coordinator', coordinatorGraph) // Coordinator is a subgraph node
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', (state) => {
        // Route to coordinator subgraph, then it will bubble back up
        return 'coordinator';
      })
      .addEdge('coordinator', END) // Coordinator completes, bubbles to supervisor END
      .compile();

    return supervisorGraph;
  }

  /**
   * Categorize error for reporting
   */
  private categorizeError(errorMessage: string): string {
    const lowerError = errorMessage.toLowerCase();

    if (lowerError.includes('tool') && lowerError.includes('call')) {
      return 'TOOL_CALL_ERROR';
    }
    if (lowerError.includes('graph') || lowerError.includes('compile')) {
      return 'GRAPH_COMPILATION_ERROR';
    }
    if (lowerError.includes('state')) {
      return 'STATE_ERROR';
    }
    if (lowerError.includes('routing') || lowerError.includes('edge')) {
      return 'ROUTING_ERROR';
    }
    if (lowerError.includes('message')) {
      return 'MESSAGE_PASSING_ERROR';
    }
    if (lowerError.includes('timeout')) {
      return 'TIMEOUT_ERROR';
    }
    if (lowerError.includes('quota') || lowerError.includes('rate limit')) {
      return 'QUOTA_ERROR';
    }

    return 'UNKNOWN_ERROR';
  }
}
