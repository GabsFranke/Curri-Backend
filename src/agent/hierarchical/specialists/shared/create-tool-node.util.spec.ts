import { createToolNode } from './create-tool-node.util';
import { RoutingTool } from '../../tools/routing.tool';
import { LoggerService } from 'src/logger/logger.service';
import { AgentState } from '../../../types/agent-state';

describe('createToolNode', () => {
  let mockLogger: jest.Mocked<LoggerService>;

  beforeEach(() => {
    mockLogger = {
      debug: jest.fn(),
      error: jest.fn(),
      setContext: jest.fn(),
      setPath: jest.fn(),
    } as any;
  });

  describe('route_to tool handling', () => {
    it('should extract routing information from route_to tool result', async () => {
      const routingTool = new RoutingTool(
        ['specialist_a', 'wait_for_user', '__end__'],
        mockLogger,
      );
      const toolNode = createToolNode([routingTool]);

      const state: AgentState = {
        messages: [
          {
            role: 'assistant',
            content: '',
            tool_calls: [
              {
                id: 'call_123',
                name: 'route_to',
                args: {
                  next: 'specialist_a',
                  reasoning: 'Need specialist help',
                },
              },
            ],
          },
        ],
        context: undefined,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {
          active_agent: 'coordinator',
        },
      } as any;

      const result = await toolNode(state);

      expect(result.routing).toBeDefined();
      expect(result.routing?.next_agent).toBe('specialist_a');
      expect(result.routing?.reasoning).toBe('Need specialist help');
    });

    it('should handle route_to without reasoning', async () => {
      const routingTool = new RoutingTool(['__end__'], mockLogger);
      const toolNode = createToolNode([routingTool]);

      const state: AgentState = {
        messages: [
          {
            role: 'assistant',
            content: '',
            tool_calls: [
              {
                id: 'call_456',
                name: 'route_to',
                args: {
                  next: '__end__',
                },
              },
            ],
          },
        ],
        context: undefined,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {},
      } as any;

      const result = await toolNode(state);

      expect(result.routing).toBeDefined();
      expect(result.routing?.next_agent).toBe('__end__');
      expect(result.routing?.reasoning).toBeUndefined();
    });

    it('should not update routing when route_to is not called', async () => {
      const mockTool = {
        name: 'other_tool',
        invoke: jest.fn().mockResolvedValue('Tool result'),
      };
      const toolNode = createToolNode([mockTool as any]);

      const state: AgentState = {
        messages: [
          {
            role: 'assistant',
            content: '',
            tool_calls: [
              {
                id: 'call_789',
                name: 'other_tool',
                args: {},
              },
            ],
          },
        ],
        context: undefined,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {},
      } as any;

      const result = await toolNode(state);

      expect(result.routing).toBeUndefined();
    });

    it('should handle malformed route_to result gracefully', async () => {
      const mockRoutingTool = {
        name: 'route_to',
        invoke: jest.fn().mockResolvedValue('not valid json'),
      };
      const toolNode = createToolNode([mockRoutingTool as any]);

      const state: AgentState = {
        messages: [
          {
            role: 'assistant',
            content: '',
            tool_calls: [
              {
                id: 'call_bad',
                name: 'route_to',
                args: {
                  next: '__end__',
                },
              },
            ],
          },
        ],
        context: undefined,
        intermediate_steps: [],
        parts: [],
        steps: [],
        is_paused: false,
        routing: {},
      } as any;

      const result = await toolNode(state);

      // Should not crash, routing should not be updated
      expect(result.routing).toBeUndefined();
      expect(result.messages).toHaveLength(1);
    });
  });
});
