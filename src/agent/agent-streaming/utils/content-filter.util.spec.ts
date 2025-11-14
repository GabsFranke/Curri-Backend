import {
  cleanContent,
  isEmptyContent,
  parseJsonContent,
  removeReasoningTags,
  unescapeContent,
} from './content-filter.util';

describe('Content Filter Utilities', () => {
  describe('removeReasoningTags', () => {
    it('should remove <think> tags', () => {
      const content = 'Hello <think>internal thought</think> world';
      expect(removeReasoningTags(content)).toBe('Hello  world');
    });

    it('should remove multiple reasoning tags', () => {
      const content =
        'Start <think>thought1</think> middle <reasoning>thought2</reasoning> end';
      expect(removeReasoningTags(content)).toBe('Start  middle  end');
    });

    it('should handle nested content in tags', () => {
      const content = 'Text <think>I should\nbe nice</think> more text';
      expect(removeReasoningTags(content)).toBe('Text  more text');
    });

    it('should be case insensitive', () => {
      const content = 'Text <THINK>uppercase</THINK> <Think>mixed</Think>';
      expect(removeReasoningTags(content)).toBe('Text');
    });

    it('should return original content if no tags present', () => {
      const content = 'Hello world';
      expect(removeReasoningTags(content)).toBe('Hello world');
    });
  });

  describe('parseJsonContent', () => {
    it('should parse JSON text content', () => {
      const content = '[{"type":"text","text":"Hello world"}]';
      expect(parseJsonContent(content)).toBe('Hello world');
    });

    it('should filter out functionCall content', () => {
      const content =
        '[{"type":"functionCall","functionCall":{"name":"tool_name","args":{"key":"value"}}}]';
      expect(parseJsonContent(content)).toBe('');
    });

    it('should filter out multiple functionCall items', () => {
      const content =
        '[{"type":"functionCall","functionCall":{"name":"tool1","args":{}}},{"type":"functionCall","functionCall":{"name":"tool2","args":{}}}]';
      expect(parseJsonContent(content)).toBe('');
    });

    it('should return empty string for empty array', () => {
      const content = '[]';
      expect(parseJsonContent(content)).toBe('');
    });

    it('should return original content if not JSON', () => {
      const content = 'Not JSON content';
      expect(parseJsonContent(content)).toBe('Not JSON content');
    });

    it('should return original content if invalid JSON', () => {
      const content = '[{invalid json}]';
      expect(parseJsonContent(content)).toBe('[{invalid json}]');
    });

    it('should join multiple text items', () => {
      const content =
        '[{"type":"text","text":"Hello "},{"type":"text","text":"world"}]';
      expect(parseJsonContent(content)).toBe('Hello world');
    });
  });

  describe('unescapeContent', () => {
    it('should convert \\n to newlines', () => {
      const content = 'Line 1\\nLine 2';
      expect(unescapeContent(content)).toBe('Line 1\nLine 2');
    });

    it('should convert \\t to tabs', () => {
      const content = 'Column1\\tColumn2';
      expect(unescapeContent(content)).toBe('Column1\tColumn2');
    });

    it('should convert \\r to carriage returns', () => {
      const content = 'Text\\rMore text';
      expect(unescapeContent(content)).toBe('Text\rMore text');
    });

    it('should handle multiple escape sequences', () => {
      const content = 'Line 1\\nLine 2\\tTabbed\\rReturn';
      expect(unescapeContent(content)).toBe('Line 1\nLine 2\tTabbed\rReturn');
    });
  });

  describe('cleanContent', () => {
    it('should apply all filters in sequence', () => {
      const content =
        '[{"type":"text","text":"Hello <think>be nice</think> there!"}]';
      expect(cleanContent(content)).toBe('Hello  there!');
    });

    it('should filter out tool call JSON content', () => {
      const content =
        '[{"type":"functionCall","functionCall":{"name":"add_metadata","args":{"field":"skills","value":"React"}}}]';
      expect(cleanContent(content)).toBe('');
    });

    it('should handle escaped newlines in JSON', () => {
      const content = '[{"type":"text","text":"Line 1\\nLine 2"}]';
      expect(cleanContent(content)).toBe('Line 1\nLine 2');
    });

    it('should trim whitespace', () => {
      const content = '  Hello world  ';
      expect(cleanContent(content)).toBe('Hello world');
    });

    it('should handle plain text without modifications', () => {
      const content = 'Simple text';
      expect(cleanContent(content)).toBe('Simple text');
    });

    it('should handle complex tool call arrays', () => {
      const content = `[{"type":"functionCall","functionCall":{"name":"add_about_me_metadata_field_tool","args":{"value":"Software Developer","field":"skills"}}},{"type":"functionCall","functionCall":{"name":"add_section_metadata_field_tool","args":{"sectionType":"experience","field":"skills","value":"Frontend development","itemId":"123"}}}]`;
      expect(cleanContent(content)).toBe('');
    });
  });

  describe('isEmptyContent', () => {
    it('should return true for empty string', () => {
      expect(isEmptyContent('')).toBe(true);
    });

    it('should return true for whitespace-only string', () => {
      expect(isEmptyContent('   ')).toBe(true);
    });

    it('should return true for empty JSON array', () => {
      expect(isEmptyContent('[]')).toBe(true);
    });

    it('should return true for empty JSON object', () => {
      expect(isEmptyContent('{}')).toBe(true);
    });

    it('should return true for tool call content', () => {
      const content =
        '[{"type":"functionCall","functionCall":{"name":"tool","args":{}}}]';
      expect(isEmptyContent(content)).toBe(true);
    });

    it('should return false for non-empty content', () => {
      expect(isEmptyContent('Hello')).toBe(false);
    });

    it('should return false for JSON text content', () => {
      const content = '[{"type":"text","text":"Hello"}]';
      expect(isEmptyContent(content)).toBe(false);
    });
  });
});
