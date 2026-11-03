import { isValidToolName } from './tool-error-handler.util';

describe('tool-error-handler.util', () => {
  describe('isValidToolName', () => {
    it.each(['get_cv_by_id', 'get-cv', 'tool1', 'x'.repeat(64)])(
      'should accept %s',
      (name) => {
        expect(isValidToolName(name)).toBe(true);
      },
    );

    it.each([
      '',
      'x'.repeat(65),
      'data</arg_key><arg_value>{...}',
      'tool name',
      'tool.name',
      '[MALFORMED_XML_SYNTAX]',
    ])('should reject %s', (name) => {
      expect(isValidToolName(name)).toBe(false);
    });
  });
});
