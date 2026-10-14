import { readFirstJsonObject, readResponseText } from './llm-response.util';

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

describe('readFirstJsonObject', () => {
  const OBJECT = { mustHaveSkills: ['Go'], note: 'a } and a { in a string' };

  it.each([
    ['a bare object', JSON.stringify(OBJECT)],
    ['a code fence', '```json\n' + JSON.stringify(OBJECT, null, 2) + '\n```'],
    [
      'text before and after',
      `Here are the requirements:\n${JSON.stringify(OBJECT)}\n\nNote: the posting {is vague}.`,
    ],
    [
      'a second object after it',
      `${JSON.stringify(OBJECT)}\n${JSON.stringify({ other: true })}`,
    ],
    ['a stray brace span before it', `Read {this}: ${JSON.stringify(OBJECT)}`],
    [
      'escaped quotes in a string',
      JSON.stringify({ ...OBJECT, quote: 'say "}" then a backslash \\' }),
    ],
  ])('reads the first object from %s', (_label, text) => {
    expect(readFirstJsonObject(text)).toEqual(
      expect.objectContaining({ mustHaveSkills: ['Go'] }),
    );
  });

  it.each([
    ['a stray brace in prose', 'Here is the JSON { as asked:\n{"a":1}'],
    ['a stray brace and quote in prose', 'I {think "it} is:\n{"a":1}'],
    [
      'a stray brace before a fence',
      'Here is { the result:\n```json\n{"a":1}\n```',
    ],
    ['an unclosed JSON-like start in prose', 'Note: {"draft"\n{"a":1}'],
    [
      'a fence, read before an object outside it',
      'Example: {"a":0}\n```json\n{"a":1}\n```',
    ],
  ])('reads the object after %s', (_label, text) => {
    expect(readFirstJsonObject(text)).toEqual({ a: 1 });
  });

  it('passes over a few starts that never close, and gives up after 8', () => {
    const unclosed = (count: number) => '{"a": [\n'.repeat(count) + '{"b":1}';
    expect(readFirstJsonObject(unclosed(3))).toEqual({ b: 1 });
    expect(readFirstJsonObject(unclosed(20))).toBeUndefined();
  });

  it('reads the complete object nested in a truncated one (the schema then rejects it)', () => {
    expect(readFirstJsonObject('{"mustHaveSkills": ["Go", {"x": 1}')).toEqual({
      x: 1,
    });
  });

  it('reads the reply that failed with text after the JSON', () => {
    // "Unexpected non-whitespace character after JSON" under JSON.parse.
    const text = `${JSON.stringify(OBJECT)}\n\nI listed only the explicitly required skills.`;
    expect(() => JSON.parse(text) as unknown).toThrow();
    expect(readFirstJsonObject(text)).toEqual(OBJECT);
  });

  it.each([
    ['no object', 'This is not valid JSON'],
    ['an array only', '["Go"]'],
    ['a truncated object', '{"mustHaveSkills": ["Go", "Kafka"'],
    ['a truncated fence', '```json\n{"mustHaveSkills": ["Go"'],
    ['an invalid braced span only', 'Requirements: {Go, Kafka}'],
    ['an empty reply', ''],
  ])('is undefined for %s', (_label, text) => {
    expect(readFirstJsonObject(text)).toBeUndefined();
  });
});
