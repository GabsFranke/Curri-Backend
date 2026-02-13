import { CoordinatorRoutingTool } from './coordinator-routing.tool';
import { LoggerService } from 'src/logger/logger.service';

describe('CoordinatorRoutingTool', () => {
  let tool: CoordinatorRoutingTool;
  let mockLogger: jest.Mocked<LoggerService>;
  const allowedSpecialists = [
    'fact_extractor',
    'profile_writer',
    'content_tailor',
  ];

  beforeEach(() => {
    mockLogger = {
      debug: jest.fn(),
      error: jest.fn(),
      setContext: jest.fn(),
    } as any;

    tool = new CoordinatorRoutingTool(allowedSpecialists, mockLogger);
  });

  describe('single delegation', () => {
    it('should accept valid single delegation', async () => {
      const result = await tool.invoke({
        single: {
          agent: 'fact_extractor',
          reasoning: 'Need to extract facts',
          prompt: 'Extract work experience',
        },
        user_facing_msg: 'Analyzing your experience',
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('fact_extractor');
      expect(parsed.reasoning).toBe('Need to extract facts');
      expect(parsed.prompt).toBe('Extract work experience');
      expect(parsed.user_facing_msg).toBe('Analyzing your experience');
    });

    it('should reject invalid specialist name', async () => {
      const result = await tool.invoke({
        single: {
          agent: 'invalid_specialist',
          reasoning: 'Test',
        },
      });

      expect(result).toContain('Error');
      expect(result).toContain('Invalid specialist');
    });

    it('should work without optional fields', async () => {
      const result = await tool.invoke({
        single: {
          agent: 'fact_extractor',
        },
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('fact_extractor');
      expect(parsed.reasoning).toBeUndefined();
      expect(parsed.prompt).toBeUndefined();
    });
  });

  describe('sequence delegation', () => {
    it('should accept valid delegate sequence', async () => {
      const result = await tool.invoke({
        delegate_sequence: [
          {
            agent: 'fact_extractor',
            reasoning: 'Extract first',
            prompt: 'Extract facts',
          },
          {
            agent: 'profile_writer',
            reasoning: 'Then store',
            prompt: 'Store in database',
          },
        ],
        user_facing_msg: 'Processing your profile',
      });

      const parsed = JSON.parse(result);
      expect(parsed.delegate_sequence).toHaveLength(2);
      expect(parsed.delegate_sequence[0].agent).toBe('fact_extractor');
      expect(parsed.delegate_sequence[1].agent).toBe('profile_writer');
      expect(parsed.user_facing_msg).toBe('Processing your profile');
    });

    it('should reject sequence with invalid specialist', async () => {
      const result = await tool.invoke({
        delegate_sequence: [
          { agent: 'fact_extractor', prompt: 'Extract' },
          { agent: 'invalid_specialist', prompt: 'Invalid' },
        ],
      });

      expect(result).toContain('Error');
      expect(result).toContain('Invalid specialist');
    });

    it('should validate all specialists in sequence', async () => {
      const result = await tool.invoke({
        delegate_sequence: [
          { agent: 'fact_extractor' },
          { agent: 'profile_writer' },
          { agent: 'content_tailor' },
        ],
      });

      const parsed = JSON.parse(result);
      expect(parsed.delegate_sequence).toHaveLength(3);
    });
  });

  describe('schema validation', () => {
    it('should reject when both single and delegate_sequence provided', async () => {
      await expect(
        tool.invoke({
          single: { agent: 'fact_extractor' },
          delegate_sequence: [{ agent: 'profile_writer' }],
        }),
      ).rejects.toThrow();
    });

    it('should reject when neither single nor delegate_sequence provided', async () => {
      await expect(
        tool.invoke({
          user_facing_msg: 'No target',
        } as any),
      ).rejects.toThrow();
    });

    it('should accept empty delegate_sequence as not provided', async () => {
      const result = await tool.invoke({
        single: { agent: 'fact_extractor' },
        delegate_sequence: [],
      });

      const parsed = JSON.parse(result);
      expect(parsed.next_agent).toBe('fact_extractor');
    });
  });

  describe('completed todos handling', () => {
    it('should not have completed_todos field', async () => {
      const result = await tool.invoke({
        single: { agent: 'fact_extractor' },
      });

      const parsed = JSON.parse(result);
      expect(parsed.completed_todos).toBeUndefined();
    });
  });

  describe('logging', () => {
    it('should log single delegation', async () => {
      await tool.invoke({
        single: {
          agent: 'fact_extractor',
          reasoning: 'Extract facts',
        },
      });

      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('Coordinator routing: single=fact_extractor'),
      );
    });

    it('should log sequence delegation', async () => {
      await tool.invoke({
        delegate_sequence: [
          { agent: 'fact_extractor' },
          { agent: 'profile_writer' },
        ],
      });

      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining(
          'sequence=sequence[fact_extractor -> profile_writer]',
        ),
      );
    });

    it('should log user-facing messages', async () => {
      await tool.invoke({
        single: { agent: 'fact_extractor' },
        user_facing_msg: 'Building your profile',
      });

      expect(mockLogger.debug).toHaveBeenCalledWith(
        'User-facing message: Building your profile',
      );
    });
  });

  describe('instance methods', () => {
    it('should return allowed specialists', () => {
      const specialists = tool.getAllowedSpecialists();
      expect(specialists).toEqual(allowedSpecialists);
    });
  });
});
