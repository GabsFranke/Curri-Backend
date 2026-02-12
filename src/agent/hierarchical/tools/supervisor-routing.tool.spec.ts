import { SupervisorRoutingTool } from './supervisor-routing.tool';
import { LoggerService } from 'src/logger/logger.service';

describe('SupervisorRoutingTool', () => {
  let tool: SupervisorRoutingTool;
  let mockLogger: jest.Mocked<LoggerService>;
  const allowedTargets = [
    'application_coordinator',
    'profiling_coordinator',
    '__end__',
  ];

  beforeEach(() => {
    mockLogger = {
      debug: jest.fn(),
      error: jest.fn(),
      setContext: jest.fn(),
    } as any;

    tool = new SupervisorRoutingTool(allowedTargets, mockLogger);
  });

  describe('schema validation', () => {
    it('should accept valid routing to coordinator', async () => {
      const result = await tool.invoke({
        next: 'application_coordinator',
        reasoning: 'User wants to create CV',
        user_facing_msg: 'Working on your CV application',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('application_coordinator');
      expect(parsed.reasoning).toBe('User wants to create CV');
      expect(parsed.user_facing_msg).toBe('Working on your CV application');
    });

    it('should accept valid routing to __end__', async () => {
      const result = await tool.invoke({
        next: '__end__',
        reasoning: 'Conversation complete',
        user_facing_msg: 'All done',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('__end__');
    });

    it('should reject invalid target', async () => {
      await expect(
        tool.invoke({
          next: 'invalid_coordinator' as any,
        }),
      ).rejects.toThrow();
    });

    it('should accept routing without optional fields', async () => {
      const result = await tool.invoke({
        next: 'application_coordinator',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('application_coordinator');
      expect(parsed.reasoning).toBeUndefined();
      expect(parsed.user_facing_msg).toBeUndefined();
    });
  });

  describe('optional fields', () => {
    it('should include reasoning when provided', async () => {
      const result = await tool.invoke({
        next: 'profiling_coordinator',
        reasoning: 'Need to build profile',
      });

      const parsed = JSON.parse(result);
      expect(parsed.reasoning).toBe('Need to build profile');
    });

    it('should include user_facing_msg when provided', async () => {
      const result = await tool.invoke({
        next: 'profiling_coordinator',
        user_facing_msg: 'Building your profile',
      });

      const parsed = JSON.parse(result);
      expect(parsed.user_facing_msg).toBe('Building your profile');
    });

    it('should omit empty reasoning', async () => {
      const result = await tool.invoke({
        next: 'application_coordinator',
        reasoning: '',
      });

      const parsed = JSON.parse(result);
      expect(parsed.reasoning).toBeUndefined();
    });

    it('should omit empty user_facing_msg', async () => {
      const result = await tool.invoke({
        next: 'application_coordinator',
        user_facing_msg: '   ',
      });

      const parsed = JSON.parse(result);
      expect(parsed.user_facing_msg).toBeUndefined();
    });
  });

  describe('logging', () => {
    it('should log routing decisions', async () => {
      await tool.invoke({
        next: 'application_coordinator',
        reasoning: 'CV creation requested',
      });

      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining(
          'Supervisor routing: next=application_coordinator',
        ),
      );
      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('reasoning=CV creation requested'),
      );
    });

    it('should log user-facing messages', async () => {
      await tool.invoke({
        next: 'profiling_coordinator',
        user_facing_msg: 'Analyzing job requirements',
      });

      expect(mockLogger.debug).toHaveBeenCalledWith(
        'User-facing message: Analyzing job requirements',
      );
    });

    it('should not log empty optional fields', async () => {
      await tool.invoke({
        next: 'application_coordinator',
      });

      const debugCalls = mockLogger.debug.mock.calls;
      const routingCall = debugCalls.find((call) =>
        String(call[0]).includes('Supervisor routing'),
      );
      expect(routingCall).toBeDefined();
      if (routingCall) {
        expect(String(routingCall[0])).not.toContain('reasoning=');
      }
    });
  });

  describe('error handling', () => {
    it('should handle errors gracefully', async () => {
      // Force an error by mocking the logger to throw
      mockLogger.debug.mockImplementationOnce(() => {
        throw new Error('Logger error');
      });

      const result = await tool.invoke({
        next: 'application_coordinator',
      });

      expect(result).toContain('Error');
      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('instance methods', () => {
    it('should return allowed targets', () => {
      const targets = tool.getAllowedTargets();
      expect(targets).toEqual(allowedTargets);
    });

    it('should return a copy of allowed targets', () => {
      const targets1 = tool.getAllowedTargets();
      const targets2 = tool.getAllowedTargets();
      expect(targets1).not.toBe(targets2);
      expect(targets1).toEqual(targets2);
    });
  });

  describe('multiple coordinators', () => {
    it('should handle routing between different coordinators', async () => {
      const result1 = await tool.invoke({
        next: 'application_coordinator',
        user_facing_msg: 'Working on CV',
      });

      const result2 = await tool.invoke({
        next: 'profiling_coordinator',
        user_facing_msg: 'Building profile',
      });

      const parsed1 = JSON.parse(result1);
      const parsed2 = JSON.parse(result2);

      expect(parsed1.next_agent).toBe('application_coordinator');
      expect(parsed2.next_agent).toBe('profiling_coordinator');
    });
  });
});
