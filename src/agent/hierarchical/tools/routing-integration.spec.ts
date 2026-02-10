import { LoggerService } from 'src/logger/logger.service';
import { RoutingTool } from './routing.tool';
import { createToolNode } from '../specialists/shared/create-tool-node.util';
import { AgentState } from '../../types/agent-state';
import { AIMessage } from '@langchain/core/messages';

/**
 * End-to-End Integration Tests for Tool-Based Routing
 *
 * These tests verify the complete routing flow across all agent tiers:
 * - Supervisor routing to coordinators
 * - Coordinator routing to specialists
 * - Specialist routing to wait_for_user and END
 * - Multi-tool scenarios
 * - Routing state management
 */
describe('Tool-Based Routing Integration', () => {
  let logger: LoggerService;

  beforeEach(() => {
    logger = new LoggerService();
    logger.setContext('RoutingIntegrationTest');
  });

  describe('Supervisor Routing', () => {
    it('should route from supervisor to document coordinator', async () => {
      const supervisorRoutingTool = new RoutingTool(
        ['application_coordinator', 'profiling_coordinator', '__end__'],
        logger,
      );

      const result = await supervisorRoutingTool.invoke({
        next: 'application_coordinator',
        reasoning: 'User needs CV help',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('application_coordinator');
      expect(parsed.reasoning).toBe('User needs CV help');
    });

    it('should route from supervisor to profiling coordinator', async () => {
      const supervisorRoutingTool = new RoutingTool(
        ['application_coordinator', 'profiling_coordinator', '__end__'],
        logger,
      );

      const result = await supervisorRoutingTool.invoke({
        next: 'profiling_coordinator',
        reasoning: 'User needs profile help',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('profiling_coordinator');
      expect(parsed.reasoning).toBe('User needs profile help');
    });

    it('should route from supervisor to END', async () => {
      const supervisorRoutingTool = new RoutingTool(
        ['application_coordinator', 'profiling_coordinator', '__end__'],
        logger,
      );

      const result = await supervisorRoutingTool.invoke({
        next: '__end__',
        reasoning: 'Conversation complete',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('__end__');
    });

    it('should reject invalid supervisor routing targets', async () => {
      const supervisorRoutingTool = new RoutingTool(
        ['application_coordinator', 'profiling_coordinator', '__end__'],
        logger,
      );

      await expect(
        supervisorRoutingTool.invoke({
          next: 'invalid_specialist' as any,
        }),
      ).rejects.toThrow();
    });
  });

  describe('Coordinator Routing', () => {
    it('should route from document coordinator to cv_content_specialist', async () => {
      const coordinatorRoutingTool = new RoutingTool(
        [
          'cv_content_specialist',
          'cv_review_specialist',
          'template_composition_specialist',
          'wait_for_user',
          '__end__',
        ],
        logger,
      );

      const result = await coordinatorRoutingTool.invoke({
        next: 'cv_content_specialist',
        reasoning: 'Need to update CV content',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('cv_content_specialist');
    });

    it('should route from profiling coordinator to profile_section_specialist', async () => {
      const coordinatorRoutingTool = new RoutingTool(
        [
          'profile_metadata_specialist',
          'profile_section_specialist',
          'profile_analysis_specialist',
          'document_metadata_specialist',
          'wait_for_user',
          '__end__',
        ],
        logger,
      );

      const result = await coordinatorRoutingTool.invoke({
        next: 'profile_section_specialist',
        reasoning: 'Need to update profile section',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('profile_section_specialist');
    });

    it('should route from coordinator to wait_for_user', async () => {
      const coordinatorRoutingTool = new RoutingTool(
        [
          'cv_content_specialist',
          'cv_review_specialist',
          'template_composition_specialist',
          'wait_for_user',
          '__end__',
        ],
        logger,
      );

      const result = await coordinatorRoutingTool.invoke({
        next: 'wait_for_user',
        reasoning: 'Need user input',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('wait_for_user');
    });

    it('should route from coordinator to END', async () => {
      const coordinatorRoutingTool = new RoutingTool(
        [
          'cv_content_specialist',
          'cv_review_specialist',
          'template_composition_specialist',
          'wait_for_user',
          '__end__',
        ],
        logger,
      );

      const result = await coordinatorRoutingTool.invoke({
        next: '__end__',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('__end__');
    });
  });

  describe('Specialist Routing', () => {
    it('should route from specialist to wait_for_user', async () => {
      const specialistRoutingTool = new RoutingTool(
        ['wait_for_user', '__end__'],
        logger,
      );

      const result = await specialistRoutingTool.invoke({
        next: 'wait_for_user',
        reasoning: 'Need user confirmation',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('wait_for_user');
    });

    it('should route from specialist to END', async () => {
      const specialistRoutingTool = new RoutingTool(
        ['wait_for_user', '__end__'],
        logger,
      );

      const result = await specialistRoutingTool.invoke({
        next: '__end__',
        reasoning: 'Task complete',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('__end__');
    });

    it('should reject invalid specialist routing targets', async () => {
      const specialistRoutingTool = new RoutingTool(
        ['wait_for_user', '__end__'],
        logger,
      );

      await expect(
        specialistRoutingTool.invoke({
          next: 'application_coordinator' as any,
        }),
      ).rejects.toThrow();
    });
  });

  describe('Tool Node Integration', () => {
    it('should update routing state when route_to tool is executed', async () => {
      const routingTool = new RoutingTool(['wait_for_user', '__end__'], logger);

      const toolNode = createToolNode([routingTool]);

      // Create a mock state with a tool call
      const state = {
        messages: [
          new AIMessage({
            content: 'Routing to wait_for_user',
            tool_calls: [
              {
                id: 'call_123',
                name: 'route_to',
                args: {
                  next: 'wait_for_user',
                  reasoning: 'Need user input',
                },
              },
            ],
          }),
        ],
      } as AgentState;

      const result = await toolNode(state);

      expect(result.routing).toBeDefined();
      expect(result.routing?.next_agent).toBe('wait_for_user');
      expect(result.routing?.reasoning).toBe('Need user input');
    });

    it('should handle route_to without reasoning', async () => {
      const routingTool = new RoutingTool(['wait_for_user', '__end__'], logger);

      const toolNode = createToolNode([routingTool]);

      const state = {
        messages: [
          new AIMessage({
            content: 'Routing',
            tool_calls: [
              {
                id: 'call_123',
                name: 'route_to',
                args: {
                  next: '__end__',
                },
              },
            ],
          }),
        ],
      } as AgentState;

      const result = await toolNode(state);

      expect(result.routing).toBeDefined();
      expect(result.routing?.next_agent).toBe('__end__');
      expect(result.routing?.reasoning).toBeUndefined();
    });
  });

  describe('Multi-Tool Scenarios', () => {
    it('should handle route_to alongside other tools', async () => {
      const routingTool = new RoutingTool(['wait_for_user', '__end__'], logger);

      // Mock another tool
      const mockTool = {
        name: 'mock_tool',
        description: 'A mock tool',
        invoke: jest.fn().mockResolvedValue('Mock tool result'),
      };

      const toolNode = createToolNode([routingTool, mockTool as any]);

      const state = {
        messages: [
          new AIMessage({
            content: 'Using multiple tools',
            tool_calls: [
              {
                id: 'call_1',
                name: 'mock_tool',
                args: {},
              },
              {
                id: 'call_2',
                name: 'route_to',
                args: {
                  next: 'wait_for_user',
                  reasoning: 'After tool execution',
                },
              },
            ],
          }),
        ],
      } as AgentState;

      const result = await toolNode(state);

      // Both tools should be executed
      expect(mockTool.invoke).toHaveBeenCalled();
      expect(result.messages).toHaveLength(2);
      expect(result.routing).toBeDefined();
      expect(result.routing?.next_agent).toBe('wait_for_user');
    });

    it('should cancel routing when other tools fail', async () => {
      const routingTool = new RoutingTool(['wait_for_user', '__end__'], logger);

      // Mock a failing tool
      const failingTool = {
        name: 'failing_tool',
        description: 'A tool that fails',
        invoke: jest.fn().mockRejectedValue(new Error('Tool failed')),
      };

      const toolNode = createToolNode([routingTool, failingTool as any]);

      const state = {
        messages: [
          new AIMessage({
            content: 'Using multiple tools',
            tool_calls: [
              {
                id: 'call_1',
                name: 'failing_tool',
                args: {},
              },
              {
                id: 'call_2',
                name: 'route_to',
                args: {
                  next: '__end__',
                },
              },
            ],
          }),
        ],
      } as AgentState;

      const result = await toolNode(state);

      // Routing should be cancelled when other tools fail (deferred routing pattern)
      expect(result.routing).toBeUndefined();

      // Failing tool should have error message
      const failingToolMessage = result.messages?.find(
        (m: any) => m.name === 'failing_tool',
      );
      expect(failingToolMessage).toBeDefined();
      expect(failingToolMessage?.content).toContain('Error');

      // Routing cancellation message should be present
      const routingCancelMessage = result.messages?.find(
        (m: any) => m.name === 'route_to',
      );
      expect(routingCancelMessage).toBeDefined();
      expect(routingCancelMessage?.content).toContain('cancelled');
    });
  });

  describe('Error Handling', () => {
    it('should handle malformed tool call arguments gracefully', async () => {
      const routingTool = new RoutingTool(['wait_for_user', '__end__'], logger);

      const toolNode = createToolNode([routingTool]);

      const state = {
        messages: [
          new AIMessage({
            content: 'Malformed routing',
            tool_calls: [
              {
                id: 'call_123',
                name: 'route_to',
                args: {
                  // Missing 'next' field
                  reasoning: 'Some reasoning',
                } as any,
              },
            ],
          }),
        ],
      } as AgentState;

      const result = await toolNode(state);

      // Should return error message
      expect(result.messages).toHaveLength(1);
      expect(result.messages![0].content).toContain('Error');
    });

    it('should handle tool not found gracefully', async () => {
      const routingTool = new RoutingTool(['wait_for_user', '__end__'], logger);

      const toolNode = createToolNode([routingTool]);

      const state = {
        messages: [
          new AIMessage({
            content: 'Unknown tool',
            tool_calls: [
              {
                id: 'call_123',
                name: 'unknown_tool',
                args: {},
              },
            ],
          }),
        ],
      } as AgentState;

      const result = await toolNode(state);

      expect(result.messages).toHaveLength(1);
      expect(result.messages![0].content).toContain(
        'Tool "unknown_tool" not found',
      );
    });
  });

  describe('Allowed Targets Validation', () => {
    it('should return correct allowed targets for each tier', () => {
      const supervisorTool = new RoutingTool(
        ['application_coordinator', 'profiling_coordinator', '__end__'],
        logger,
      );
      expect(supervisorTool.getAllowedTargets()).toEqual([
        'application_coordinator',
        'profiling_coordinator',
        '__end__',
      ]);

      const coordinatorTool = new RoutingTool(
        ['specialist_1', 'specialist_2', 'wait_for_user', '__end__'],
        logger,
      );
      expect(coordinatorTool.getAllowedTargets()).toEqual([
        'specialist_1',
        'specialist_2',
        'wait_for_user',
        '__end__',
      ]);

      const specialistTool = new RoutingTool(
        ['wait_for_user', '__end__'],
        logger,
      );
      expect(specialistTool.getAllowedTargets()).toEqual([
        'wait_for_user',
        '__end__',
      ]);
    });
  });

  describe('Routing State Management', () => {
    it('should handle routing without existing routing state', async () => {
      const routingTool = new RoutingTool(['wait_for_user', '__end__'], logger);

      const toolNode = createToolNode([routingTool]);

      const state = {
        messages: [
          new AIMessage({
            content: 'First routing',
            tool_calls: [
              {
                id: 'call_123',
                name: 'route_to',
                args: {
                  next: 'wait_for_user',
                },
              },
            ],
          }),
        ],
        // No routing state initially
      } as AgentState;

      const result = await toolNode(state);

      expect(result.routing).toBeDefined();
      expect(result.routing?.next_agent).toBe('wait_for_user');
    });
  });
});
