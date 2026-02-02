import {
  detectMalformedToolName,
  createToolNotFoundError,
} from './tool-error-handler.util';

describe('tool-error-handler.util', () => {
  describe('detectMalformedToolName', () => {
    it('should detect XML syntax in tool name', () => {
      const result = detectMalformedToolName('data</arg_key><arg_value>{...}');
      
      expect(result.isMalformed).toBe(true);
      expect(result.sanitizedName).toBe('[MALFORMED_XML_SYNTAX]');
      expect(result.errorMessage).toContain('XML/HTML syntax');
      expect(result.errorMessage).toContain('❌');
      expect(result.errorMessage).toContain('✅');
    });

    it('should detect JSON syntax in tool name', () => {
      const result = detectMalformedToolName('tool_name{"key":"value"}');
      
      expect(result.isMalformed).toBe(true);
      expect(result.sanitizedName).toBe('[MALFORMED_JSON_SYNTAX]');
      expect(result.errorMessage).toContain('JSON syntax');
      expect(result.errorMessage).toContain('❌');
      expect(result.errorMessage).toContain('✅');
    });

    it('should detect excessively long tool names', () => {
      const longName = 'a'.repeat(150);
      const result = detectMalformedToolName(longName);
      
      expect(result.isMalformed).toBe(true);
      expect(result.sanitizedName).toContain('[MALFORMED_LONG_NAME:');
      expect(result.errorMessage).toContain('excessively long');
      expect(result.errorMessage).toContain('150 characters');
    });

    it('should accept valid tool names', () => {
      const validNames = [
        'create_cv',
        'update_profile',
        'route_to',
        'add_experience_item',
        'get_user_profile',
      ];

      validNames.forEach((name) => {
        const result = detectMalformedToolName(name);
        expect(result.isMalformed).toBe(false);
        expect(result.sanitizedName).toBe(name);
        expect(result.errorMessage).toBe(`Tool "${name}" not found`);
      });
    });

    it('should handle tool names with underscores and numbers', () => {
      const result = detectMalformedToolName('tool_name_123');
      
      expect(result.isMalformed).toBe(false);
      expect(result.sanitizedName).toBe('tool_name_123');
    });

    it('should detect multiple XML tags', () => {
      const result = detectMalformedToolName('<tool><name>value</name></tool>');
      
      expect(result.isMalformed).toBe(true);
      expect(result.sanitizedName).toBe('[MALFORMED_XML_SYNTAX]');
    });

    it('should detect self-closing XML tags', () => {
      const result = detectMalformedToolName('tool_name<br/>');
      
      expect(result.isMalformed).toBe(true);
      expect(result.sanitizedName).toBe('[MALFORMED_XML_SYNTAX]');
    });

    it('should detect array syntax in tool name', () => {
      const result = detectMalformedToolName('tool_name[0]');
      
      expect(result.isMalformed).toBe(true);
      expect(result.sanitizedName).toBe('[MALFORMED_JSON_SYNTAX]');
    });
  });

  describe('createToolNotFoundError', () => {
    it('should create error for malformed XML tool name', () => {
      const { sanitizedName, errorMessage } = createToolNotFoundError(
        'data</arg_key><arg_value>{...}',
      );
      
      expect(sanitizedName).toBe('[MALFORMED_XML_SYNTAX]');
      expect(errorMessage).toContain('XML/HTML syntax');
    });

    it('should create error for valid tool name', () => {
      const { sanitizedName, errorMessage } =
        createToolNotFoundError('valid_tool_name');
      
      expect(sanitizedName).toBe('valid_tool_name');
      expect(errorMessage).toBe('Tool "valid_tool_name" not found');
    });

    it('should create error for long tool name', () => {
      const longName = 'x'.repeat(120);
      const { sanitizedName, errorMessage } = createToolNotFoundError(longName);
      
      expect(sanitizedName).toContain('[MALFORMED_LONG_NAME:');
      expect(errorMessage).toContain('120 characters');
    });
  });
});
