import {
  parseJsonContent,
  cleanContent,
  isEmptyContent,
  hasFunctionCalls,
  removeReasoningTags,
  unescapeContent,
} from './content-filter.util';

describe('Content Filter Utilities', () => {
  describe('parseJsonContent', () => {
    it('should extract text from simple JSON array', () => {
      const content = '[{"type":"text","text":"Hello World"}]';
      expect(parseJsonContent(content)).toBe('Hello World');
    });

    it('should filter out functionCall items from mixed array', () => {
      const content =
        '[{"type":"text","text":"I will update that."},{"type":"functionCall","functionCall":{"name":"update_tool","args":{}}}]';
      expect(parseJsonContent(content)).toBe('I will update that.');
    });

    it('should return empty string for array with only functionCall', () => {
      const content =
        '[{"type":"functionCall","functionCall":{"name":"tool","args":{}}}]';
      expect(parseJsonContent(content)).toBe('');
    });

    it('should handle multiple text items', () => {
      const content =
        '[{"type":"text","text":"Hello "},{"type":"text","text":"World"}]';
      expect(parseJsonContent(content)).toBe('Hello World');
    });

    it('should handle double-encoded JSON', () => {
      const content = '"[{\\"type\\":\\"text\\",\\"text\\":\\"Hello\\"}]"';
      const parsed = JSON.parse(content);
      expect(parseJsonContent(parsed)).toBe('Hello');
    });

    it('should return original content if not JSON', () => {
      const content = 'Plain text content';
      expect(parseJsonContent(content)).toBe(content);
    });

    it('should handle empty array', () => {
      const content = '[]';
      expect(parseJsonContent(content)).toBe('');
    });

    it('should handle single object format', () => {
      const content = '{"type":"text","text":"Hello"}';
      expect(parseJsonContent(content)).toBe('Hello');
    });

    it('should filter out single functionCall object', () => {
      const content = '{"type":"functionCall","functionCall":{"name":"tool"}}';
      expect(parseJsonContent(content)).toBe('');
    });

    it('should handle the real-world example from the issue', () => {
      const content =
        '[{"type":"text","text":"Great, your \\"About Me\\" section has been updated! Now, I\'ll add your work experience. I\'ll make sure each role, company, and achievement is captured accurately."},{"type":"functionCall","functionCall":{"name":"add_new_experience_data_tool","args":{"newItems":[{"company_name":"Vertex Studio"}]}}}]';
      const result = parseJsonContent(content);
      expect(result).toContain('Great, your "About Me" section');
      expect(result).not.toContain('functionCall');
      expect(result).not.toContain('add_new_experience_data_tool');
    });
  });

  describe('removeReasoningTags', () => {
    it('should remove <think> tags', () => {
      const content = 'Hello <think>internal thought</think> World';
      expect(removeReasoningTags(content)).toBe('Hello  World');
    });

    it('should remove multiple reasoning tags', () => {
      const content =
        'Start <think>thought1</think> middle <reasoning>thought2</reasoning> end';
      expect(removeReasoningTags(content)).toBe('Start  middle  end');
    });

    it('should be case-insensitive', () => {
      const content = 'Hello <THINK>thought</THINK> World';
      expect(removeReasoningTags(content)).toBe('Hello  World');
    });

    it('should handle multiline reasoning', () => {
      const content = 'Hello <think>\nline1\nline2\n</think> World';
      expect(removeReasoningTags(content)).toBe('Hello  World');
    });

    it('should not affect content without tags', () => {
      const content = 'Plain text content';
      expect(removeReasoningTags(content)).toBe(content);
    });
  });

  describe('unescapeContent', () => {
    it('should convert \\n to newlines', () => {
      const content = 'Line 1\\nLine 2';
      expect(unescapeContent(content)).toBe('Line 1\nLine 2');
    });

    it('should convert \\t to tabs', () => {
      const content = 'Col1\\tCol2';
      expect(unescapeContent(content)).toBe('Col1\tCol2');
    });

    it('should handle multiple escape sequences', () => {
      const content = 'Line 1\\nLine 2\\tTabbed';
      expect(unescapeContent(content)).toBe('Line 1\nLine 2\tTabbed');
    });
  });

  describe('cleanContent', () => {
    it('should apply all filters in sequence', () => {
      const content =
        '[{"type":"text","text":"Hello <think>thought</think> World\\nNew line"}]';
      const result = cleanContent(content);
      expect(result).toBe('Hello  World\nNew line');
    });

    it('should handle complex real-world content', () => {
      const content =
        '[{"type":"text","text":"I will help you. <think>Should be friendly</think>"},{"type":"functionCall","functionCall":{"name":"tool"}}]';
      const result = cleanContent(content);
      expect(result).toBe('I will help you.');
      expect(result).not.toContain('think');
      expect(result).not.toContain('functionCall');
    });
  });

  describe('isEmptyContent', () => {
    it('should detect empty string', () => {
      expect(isEmptyContent('')).toBe(true);
    });

    it('should detect whitespace-only content', () => {
      expect(isEmptyContent('   \n  \t  ')).toBe(true);
    });

    it('should detect empty JSON array', () => {
      expect(isEmptyContent('[]')).toBe(true);
    });

    it('should detect empty JSON object', () => {
      expect(isEmptyContent('{}')).toBe(true);
    });

    it('should detect content that becomes empty after filtering', () => {
      const content =
        '[{"type":"functionCall","functionCall":{"name":"tool"}}]';
      expect(isEmptyContent(content)).toBe(true);
    });

    it('should not detect non-empty content', () => {
      expect(isEmptyContent('Hello')).toBe(false);
    });

    it('should not detect content with text after filtering', () => {
      const content =
        '[{"type":"text","text":"Hello"},{"type":"functionCall","functionCall":{}}]';
      expect(isEmptyContent(content)).toBe(false);
    });
  });

  describe('hasFunctionCalls', () => {
    it('should detect functionCall in JSON array string', () => {
      const content =
        '[{"type":"functionCall","functionCall":{"name":"tool"}}]';
      expect(hasFunctionCalls(content)).toBe(true);
    });

    it('should detect functionCall in mixed array string', () => {
      const content =
        '[{"type":"text","text":"Hello"},{"type":"functionCall","functionCall":{}}]';
      expect(hasFunctionCalls(content)).toBe(true);
    });

    it('should detect functionCall in object string', () => {
      const content = '{"type":"functionCall","functionCall":{"name":"tool"}}';
      expect(hasFunctionCalls(content)).toBe(true);
    });

    it('should detect functionCall in parsed array', () => {
      const content = [
        { type: 'text', text: 'Hello' },
        { type: 'functionCall', functionCall: { name: 'tool' } },
      ];
      expect(hasFunctionCalls(content)).toBe(true);
    });

    it('should not detect functionCall in text-only content', () => {
      const content = '[{"type":"text","text":"Hello World"}]';
      expect(hasFunctionCalls(content)).toBe(false);
    });

    it('should not detect functionCall in plain text', () => {
      const content = 'Plain text content';
      expect(hasFunctionCalls(content)).toBe(false);
    });

    it('should handle the real-world example', () => {
      const content =
        '[{"type":"text","text":"Great, your \\"About Me\\" section has been updated!"},{"type":"functionCall","functionCall":{"name":"add_new_experience_data_tool","args":{}}}]';
      expect(hasFunctionCalls(content)).toBe(true);
    });

    it('should return false for invalid JSON with functionCall keyword', () => {
      const content = 'This mentions functionCall but is not JSON';
      expect(hasFunctionCalls(content)).toBe(false);
    });
  });
});
