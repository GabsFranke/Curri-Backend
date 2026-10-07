import { readResponseText } from './llm-response.util';

describe('readResponseText', () => {
  it('returns string content unchanged', () => {
    expect(readResponseText('{"a":1}')).toBe('{"a":1}');
  });

  it('joins the text of string and typed blocks in order', () => {
    expect(
      readResponseText([
        { type: 'text', text: '{"insights":' },
        '[]',
        { type: 'text', text: '}' },
      ]),
    ).toBe('{"insights":[]}');
  });

  it('skips blocks without a string text', () => {
    expect(
      readResponseText([
        { type: 'tool_use', input: {} },
        { type: 'text', text: 42 },
        null,
        { type: 'text', text: 'kept' },
      ]),
    ).toBe('kept');
  });

  it.each([undefined, null, 42, { text: 'not an array' }])(
    'returns an empty string for %p',
    (content) => {
      expect(readResponseText(content)).toBe('');
    },
  );
});
