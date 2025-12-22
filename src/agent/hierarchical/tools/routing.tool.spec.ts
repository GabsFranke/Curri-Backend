import { RoutingTool } from './routing.tool';
import { LoggerService } from 'src/logger/logger.service';

describe('RoutingTool', () => {
  let mockLogger: jest.Mocked<LoggerService>;

  beforeEach(() => {
    mockLogger = {
      debug: jest.fn(),
      error: jest.fn(),
      setContext: jest.fn(),
      setPath: jest.fn(),
    } as any;
  });

  describe('Basic Functionality', () => {
    it('should create tool with allowed targets', () => {
      const allowedTargets = ['specialist_a', 'specialist_b', '__end__'];
      const tool = new RoutingTool(allowedTargets, mockLogger);

      expect(tool.name).toBe('route_to');
      expect(tool.getAllowedTargets()).toEqual(allowedTargets);
    });

    it('should accept valid routing target', async () => {
      const allowedTargets = ['specialist_a', 'wait_for_user', '__end__'];
      const tool = new RoutingTool(allowedTargets, mockLogger);

      const result = await tool.invoke({
        next: 'specialist_a',
        reasoning: 'Need specialist help',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('specialist_a');
      expect(parsed.reasoning).toBe('Need specialist help');
      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('specialist_a'),
      );
    });

    it('should accept routing without reasoning', async () => {
      const allowedTargets = ['wait_for_user', '__end__'];
      const tool = new RoutingTool(allowedTargets, mockLogger);

      const result = await tool.invoke({ next: '__end__' });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('__end__');
      expect(parsed.reasoning).toBeUndefined();
    });

    it('should reject invalid routing target', async () => {
      const allowedTargets = ['specialist_a', '__end__'];
      const tool = new RoutingTool(allowedTargets, mockLogger);

      await expect(
        tool.invoke({ next: 'invalid_target' as any }),
      ).rejects.toThrow();
    });
  });

  describe('Tier-Specific Validation', () => {
    it('should validate supervisor targets', async () => {
      const supervisorTargets = [
        'application_coordinator',
        'profiling_coordinator',
        '__end__',
      ];
      const tool = new RoutingTool(supervisorTargets, mockLogger);

      const result = await tool.invoke({ next: 'application_coordinator' });
      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('application_coordinator');

      await expect(
        tool.invoke({ next: 'specialist_a' as any }),
      ).rejects.toThrow();
    });

    it('should validate coordinator targets', async () => {
      const coordinatorTargets = [
        'cv_content_specialist',
        'cv_review_specialist',
        'wait_for_user',
        '__end__',
      ];
      const tool = new RoutingTool(coordinatorTargets, mockLogger);

      const result = await tool.invoke({ next: 'cv_content_specialist' });
      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('cv_content_specialist');

      await expect(
        tool.invoke({ next: 'application_coordinator' as any }),
      ).rejects.toThrow();
    });

    it('should validate specialist targets', async () => {
      const specialistTargets = ['wait_for_user', '__end__'];
      const tool = new RoutingTool(specialistTargets, mockLogger);

      const result = await tool.invoke({ next: 'wait_for_user' });
      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('wait_for_user');

      await expect(
        tool.invoke({ next: 'specialist_a' as any }),
      ).rejects.toThrow();
    });
  });

  describe('Error Handling', () => {
    it('should handle errors gracefully', async () => {
      const tool = new RoutingTool(['__end__'], mockLogger);

      // Mock the logger to throw an error
      mockLogger.debug.mockImplementation(() => {
        throw new Error('Logger error');
      });

      const result = await tool.invoke({ next: '__end__' });

      // Should still return a result even if logging fails
      expect(result).toContain('Error');
      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('Logger Integration', () => {
    it('should use provided logger', () => {
      const tool = new RoutingTool(['__end__'], mockLogger);

      expect(mockLogger.setContext).toHaveBeenCalledWith('RoutingTool');
      expect(mockLogger.setPath).toHaveBeenCalledWith(
        'agent/hierarchical/tools',
      );
    });

    it('should create default logger if none provided', () => {
      const tool = new RoutingTool(['__end__']);

      expect(tool).toBeDefined();
      expect(tool.name).toBe('route_to');
    });
  });
});
