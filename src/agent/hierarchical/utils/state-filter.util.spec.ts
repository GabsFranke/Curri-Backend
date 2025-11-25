import { filterSpecialistOutputState } from './state-filter.util';
import { AgentState } from '../../types/agent-state';
import { LoggerService } from 'src/logger/logger.service';
import { HumanMessage, AIMessage, ToolMessage } from '@langchain/core/messages';

describe('filterSpecialistOutputState', () => {
  let mockLogger: jest.Mocked<LoggerService>;

  beforeEach(() => {
    mockLogger = {
      debug: jest.fn(),
      setPath: jest.fn(),
    } as any;
  });

  it('should filter out HumanMessages, ToolMessages, and AIMessages with tool_calls', () => {
    const state: Partial<AgentState> = {
      messages: [
        new HumanMessage('User input'),
        new AIMessage({
          content: 'Calling tool',
          tool_calls: [{ id: '123', name: 'get_profile', args: {} }],
        }),
        new ToolMessage({
          content: '{"data": "profile data"}',
          tool_call_id: '123',
          name: 'get_profile',
        }),
        new AIMessage('Final response'),
      ],
    };

    const result = filterSpecialistOutputState(
      state as AgentState,
      mockLogger,
      'test_specialist',
    );

    // Should only keep AIMessages without tool_calls
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]).toBeInstanceOf(AIMessage);
    expect((result.messages[0] as AIMessage).content).toBe('Final response');
  });

  it('should skip AIMessages with tool_calls and keep AIMessages without tool_calls', () => {
    const state: Partial<AgentState> = {
      messages: [
        new AIMessage({
          content: 'Calling tool',
          tool_calls: [{ id: '123', name: 'get_profile', args: {} }],
        }),
        new AIMessage('Final response without tool calls'),
      ],
    };

    const result = filterSpecialistOutputState(
      state as AgentState,
      mockLogger,
      'test_specialist',
    );

    // Should only keep AIMessages without tool_calls
    expect(result.messages).toHaveLength(1);
    expect((result.messages[0] as AIMessage).content).toBe(
      'Final response without tool calls',
    );
  });

  it('should keep all AIMessages but filter out HumanMessages', () => {
    const state: Partial<AgentState> = {
      messages: [
        new HumanMessage('User question'),
        new AIMessage('First response'),
        new HumanMessage('Follow-up question'),
        new AIMessage('Final answer'),
      ],
    };

    const result = filterSpecialistOutputState(
      state as AgentState,
      mockLogger,
      'test_specialist',
    );

    // Should keep both AIMessages, filter out HumanMessages
    expect(result.messages).toHaveLength(2);
    expect((result.messages[0] as AIMessage).content).toBe('First response');
    expect((result.messages[1] as AIMessage).content).toBe('Final answer');
  });

  it('should handle messages with role property', () => {
    const state: Partial<AgentState> = {
      messages: [
        { role: 'human', content: 'User input' } as any,
        { role: 'tool', content: '{}', tool_call_id: '123' } as any,
        { role: 'assistant', content: 'Response' } as any,
      ],
    };

    const result = filterSpecialistOutputState(
      state as AgentState,
      mockLogger,
      'test_specialist',
    );

    // Should only keep assistant messages
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]).toHaveProperty('role', 'assistant');
  });

  it('should log the filtering operation', () => {
    const state: Partial<AgentState> = {
      messages: [
        new HumanMessage('User input'),
        new ToolMessage({ content: '{}', tool_call_id: '123' }),
        new AIMessage('Response'),
      ],
    };

    filterSpecialistOutputState(
      state as AgentState,
      mockLogger,
      'test_specialist',
    );

    expect(mockLogger.debug).toHaveBeenCalledWith(
      'Filtered test_specialist OUTPUT: 3 -> 1 messages',
    );
  });

  it('should return empty array if no AIMessages without tool_calls exist', () => {
    const state: Partial<AgentState> = {
      messages: [
        new HumanMessage('User input'),
        new AIMessage({
          content: 'Only tool calls',
          tool_calls: [{ id: '123', name: 'tool', args: {} }],
        }),
        new ToolMessage({ content: '{}', tool_call_id: '123' }),
      ],
    };

    const result = filterSpecialistOutputState(
      state as AgentState,
      mockLogger,
      'test_specialist',
    );

    expect(result.messages).toHaveLength(0);
  });
});
