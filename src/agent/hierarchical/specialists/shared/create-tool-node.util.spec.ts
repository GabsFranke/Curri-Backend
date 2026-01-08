import { createToolNode } from './create-tool-node.util';
import { AgentState } from '../../../types/agent-state';
import { AIMessage } from '@langchain/core/messages';
import { StructuredToolInterface } from '@langchain/core/tools';

describe('createToolNode - Deferred Routing Pattern', () => {
  let mockTools: StructuredToolInterface[];
  let mockState: AgentState;

  beforeEach(() => {
    // Mock tools
    mockTools = [
      {
        name: 'store_data',
        description: 'Store data',
        schema: {} as any,
        invoke: jest.fn().mockResolvedValue('Data stored successfully'),
      } as any,
      {
        name: 'route_to',
        description: 'Route to another agent',
        schema: {} as any,
        invoke: jest.fn().mockResolvedValue(
          JSON.stringify({
            next_agent: 'design',
            reasoning: 'Moving to design',
          }),
        ),
      } as any,
    ];

    // Mock state with all required fields
    mockState = {
      messages: [],
      context: {},
      intermediate_steps: [],
      parts: [],
      steps: [],
      is_paused: false,
      shared_artifacts: {},
      shared_context: {},
      routing: {},
      trackedToolCalls: [],
    } as unknown as AgentState;
  });

  describe('Parallel tool calls with routing', () => {
    it('should execute regular tools first, then routing if all succeed', async () => {
      // Create message with parallel tool calls
      const message = new AIMessage({
        content: '',
        tool_calls: [
          { id: 'call_1', name: 'store_data', args: { data: 'test' } },
          { id: 'call_2', name: 'route_to', args: { specialist: 'design' } },
        ],
      });

      mockState.messages = [message];

      const toolNode = createToolNode(mockTools);
      const result = await toolNode(mockState);

      // Verify regular tool was called
      expect(mockTools[0].invoke).toHaveBeenCalledWith(
        { data: 'test' },
        expect.any(Object),
      );

      // Verify routing tool was called
      expect(mockTools[1].invoke).toHaveBeenCalledWith(
        { specialist: 'design' },
        expect.any(Object),
      );

      // Verify both messages are in result
      expect(result.messages).toHaveLength(2);

      // Verify routing state was set
      expect(result.routing).toBeDefined();
      expect(result.routing?.next_agent).toBe('design');
    });

    it('should cancel routing if regular tool fails', async () => {
      // Make the regular tool throw an exception
      (mockTools[0].invoke as jest.Mock).mockRejectedValue(
        new Error('Validation failed at section_type'),
      );

      const message = new AIMessage({
        content: '',
        tool_calls: [
          { id: 'call_1', name: 'store_data', args: { data: 'test' } },
          { id: 'call_2', name: 'route_to', args: { specialist: 'design' } },
        ],
      });

      mockState.messages = [message];

      const toolNode = createToolNode(mockTools);
      const result = await toolNode(mockState);

      // Verify regular tool was called
      expect(mockTools[0].invoke).toHaveBeenCalled();

      // Verify routing tool was NOT called
      expect(mockTools[1].invoke).not.toHaveBeenCalled();

      // Verify we have 2 messages: error + cancellation
      expect(result.messages).toHaveLength(2);

      // Verify first message is the error
      expect(result.messages![0].content).toContain('Error: Validation failed');

      // Verify second message is the cancellation notice
      expect(result.messages![1].content).toContain('Routing cancelled');
      expect(result.messages![1].name).toBe('route_to');

      // Verify routing state was NOT set
      expect(result.routing).toBeUndefined();
    });
  });

  describe('Single tool calls', () => {
    it('should execute routing tool normally when called alone', async () => {
      const message = new AIMessage({
        content: '',
        tool_calls: [
          { id: 'call_1', name: 'route_to', args: { specialist: 'design' } },
        ],
      });

      mockState.messages = [message];

      const toolNode = createToolNode(mockTools);
      const result = await toolNode(mockState);

      // Verify routing tool was called
      expect(mockTools[1].invoke).toHaveBeenCalled();

      // Verify routing state was set
      expect(result.routing).toBeDefined();
      expect(result.routing?.next_agent).toBe('design');
    });

    it('should execute regular tool normally when called alone', async () => {
      const message = new AIMessage({
        content: '',
        tool_calls: [
          { id: 'call_1', name: 'store_data', args: { data: 'test' } },
        ],
      });

      mockState.messages = [message];

      const toolNode = createToolNode(mockTools);
      const result = await toolNode(mockState);

      // Verify regular tool was called
      expect(mockTools[0].invoke).toHaveBeenCalled();

      // Verify routing state was NOT set
      expect(result.routing).toBeUndefined();
    });
  });

  describe('Multiple regular tools', () => {
    it('should execute all regular tools even if one fails', async () => {
      mockTools.push({
        name: 'another_tool',
        description: 'Another tool',
        schema: {} as any,
        invoke: jest.fn().mockResolvedValue('Success'),
      } as any);

      // Make first tool throw an exception
      (mockTools[0].invoke as jest.Mock).mockRejectedValue(new Error('Failed'));

      const message = new AIMessage({
        content: '',
        tool_calls: [
          { id: 'call_1', name: 'store_data', args: { data: 'test' } },
          { id: 'call_2', name: 'another_tool', args: {} },
          { id: 'call_3', name: 'route_to', args: { specialist: 'design' } },
        ],
      });

      mockState.messages = [message];

      const toolNode = createToolNode(mockTools);
      const result = await toolNode(mockState);

      // Verify both regular tools were called
      expect(mockTools[0].invoke).toHaveBeenCalled();
      expect(mockTools[2].invoke).toHaveBeenCalled();

      // Verify routing was cancelled
      expect(mockTools[1].invoke).not.toHaveBeenCalled();

      // Verify we have 3 messages: 2 tool results + 1 cancellation
      expect(result.messages).toHaveLength(3);
    });
  });
});
