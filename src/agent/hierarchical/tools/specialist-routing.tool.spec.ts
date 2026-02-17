import { SpecialistRoutingTool } from './specialist-routing.tool';
import { LoggerService } from 'src/logger/logger.service';

describe('SpecialistRoutingTool', () => {
  let tool: SpecialistRoutingTool;
  let mockLogger: jest.Mocked<LoggerService>;
  let mockTodoService: any;

  beforeEach(() => {
    mockLogger = {
      debug: jest.fn(),
      error: jest.fn(),
      setContext: jest.fn(),
    } as any;

    mockTodoService = {
      writeTodos: jest.fn().mockResolvedValue(undefined),
    };

    tool = new SpecialistRoutingTool(
      mockLogger,
      mockTodoService,
      'test-session-id',
    );
  });

  describe('schema validation', () => {
    it('should accept valid routing to __end__', async () => {
      const result = await tool.invoke({
        next: '__end__',
        task_status: 'completed',
        reasoning: 'Task complete',
        user_facing_msg: 'Work experience updated',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('__end__');
      expect(parsed.task_status).toBe('completed');
      expect(parsed.reasoning).toBe('Task complete');
      expect(parsed.user_facing_msg).toBe('Work experience updated');
    });

    it('should accept valid routing to wait_for_user', async () => {
      const result = await tool.invoke({
        next: 'wait_for_user',
        task_status: 'blocked',
        user_facing_msg: 'Need job description',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('wait_for_user');
      expect(parsed.task_status).toBe('blocked');
    });

    it('should reject invalid target', async () => {
      await expect(
        tool.invoke({
          next: 'invalid_target' as any,
          task_status: 'completed',
        }),
      ).rejects.toThrow();
    });

    it('should require task_status', async () => {
      await expect(
        tool.invoke({
          next: '__end__',
        } as any),
      ).rejects.toThrow();
    });
  });

  describe('completed todos handling', () => {
    it('should auto-complete todos when provided', async () => {
      const result = await tool.invoke({
        next: '__end__',
        task_status: 'completed',
        completed_todos: ['1.1', '1.2'],
      });

      expect(mockTodoService.writeTodos).toHaveBeenCalledTimes(2);
      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        'test-session-id',
        [{ id: '1.1', status: 'completed' }],
        'update',
      );
      expect(mockTodoService.writeTodos).toHaveBeenCalledWith(
        'test-session-id',
        [{ id: '1.2', status: 'completed' }],
        'update',
      );

      const parsed = JSON.parse(result);
      expect(parsed.completed_todos).toEqual(['1.1', '1.2']);
    });

    it('should handle todo service errors gracefully', async () => {
      mockTodoService.writeTodos.mockRejectedValue(new Error('Database error'));

      const result = await tool.invoke({
        next: '__end__',
        task_status: 'completed',
        completed_todos: ['1.1'],
      });

      expect(mockLogger.error).toHaveBeenCalled();
      const parsed = JSON.parse(result);
      expect(parsed.completed_todos).toEqual(['1.1']);
    });

    it('should not call todo service when no todos provided', async () => {
      await tool.invoke({
        next: '__end__',
        task_status: 'completed',
      });

      expect(mockTodoService.writeTodos).not.toHaveBeenCalled();
    });
  });

  describe('task status', () => {
    it('should handle completed status', async () => {
      const result = await tool.invoke({
        next: '__end__',
        task_status: 'completed',
      });

      const parsed = JSON.parse(result);
      expect(parsed.task_status).toBe('completed');
    });

    it('should handle failed status', async () => {
      const result = await tool.invoke({
        next: '__end__',
        task_status: 'failed',
      });

      const parsed = JSON.parse(result);
      expect(parsed.task_status).toBe('failed');
    });

    it('should handle in_progress status', async () => {
      const result = await tool.invoke({
        next: 'wait_for_user',
        task_status: 'in_progress',
      });

      const parsed = JSON.parse(result);
      expect(parsed.task_status).toBe('in_progress');
    });

    it('should handle blocked status', async () => {
      const result = await tool.invoke({
        next: 'wait_for_user',
        task_status: 'blocked',
      });

      const parsed = JSON.parse(result);
      expect(parsed.task_status).toBe('blocked');
    });
  });

  describe('logging', () => {
    it('should log routing decisions', async () => {
      await tool.invoke({
        next: '__end__',
        task_status: 'completed',
        reasoning: 'All done',
      });

      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('Specialist routing: next=__end__'),
      );
    });

    it('should log user-facing messages', async () => {
      await tool.invoke({
        next: '__end__',
        task_status: 'completed',
        user_facing_msg: 'Profile updated',
      });

      expect(mockLogger.debug).toHaveBeenCalledWith(
        'User-facing message: Profile updated',
      );
    });
  });

  describe('static methods', () => {
    it('should return allowed targets', () => {
      const targets = SpecialistRoutingTool.getAllowedTargets();
      expect(targets).toEqual(['wait_for_user', '__end__']);
    });
  });
});
