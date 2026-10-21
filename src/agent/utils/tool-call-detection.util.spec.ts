import { AIMessage } from '@langchain/core/messages';
import {
  detectToolCalls,
  hasAnyToolCalls,
  extractToolCalls,
  extractTextContent,
  hasTextContent,
  toolCallMarkupStart,
} from './tool-call-detection.util';

describe('Tool Call Detection Utility', () => {
  describe('Standard tool_calls format (OpenAI)', () => {
    it('should detect tool calls in standard format', () => {
      const message = new AIMessage({
        content: '',
        tool_calls: [
          { id: 'call_123', name: 'get_profile', args: { userId: '123' } },
        ],
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.toolCalls).toHaveLength(1);
      expect(result.toolCalls[0].name).toBe('get_profile');
      expect(result.formats).toContain('tool_calls');
    });

    it('should detect text content with tool calls', () => {
      const message = new AIMessage({
        content: 'I will help you with that.',
        tool_calls: [{ id: 'call_123', name: 'get_profile', args: {} }],
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toBe('I will help you with that.');
    });
  });

  describe('additional_kwargs.tool_calls format (Anthropic)', () => {
    it('should detect tool calls in additional_kwargs', () => {
      const message = new AIMessage('');
      // Manually set additional_kwargs (simulating Anthropic response)
      (message as any).additional_kwargs = {
        tool_calls: [
          { id: 'toolu_123', name: 'get_profile', args: { userId: '123' } },
        ],
      };

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.toolCalls).toHaveLength(1);
      expect(result.toolCalls[0].name).toBe('get_profile');
      expect(result.formats).toContain('additional_kwargs.tool_calls');
    });

    it('should give a call with blank args empty arguments', () => {
      const message = new AIMessage('');
      (message as any).additional_kwargs = {
        tool_calls: [{ id: 'toolu_123', name: 'list_user_cvs', args: '' }],
      };

      expect(detectToolCalls(message).toolCalls).toEqual([
        { id: 'toolu_123', name: 'list_user_cvs', args: {} },
      ]);
    });

    it('should avoid duplicates when tool_calls and additional_kwargs both present', () => {
      const message = new AIMessage({
        content: '',
        tool_calls: [
          { id: 'call_123', name: 'get_profile', args: { userId: '123' } },
        ],
      });
      // Manually set additional_kwargs
      (message as any).additional_kwargs = {
        tool_calls: [
          { id: 'call_123', name: 'get_profile', args: { userId: '123' } },
        ],
      };

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.toolCalls).toHaveLength(1); // No duplicates
    });
  });

  describe('functionCall format (Gemini mixed content)', () => {
    it('should detect functionCall in content array', () => {
      const message = new AIMessage({
        content: [
          { type: 'text', text: 'I will update your profile.' },
          {
            type: 'functionCall',
            functionCall: { name: 'update_profile', args: { field: 'name' } },
          },
        ],
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.toolCalls).toHaveLength(1);
      expect(result.toolCalls[0].name).toBe('update_profile');
      expect(result.formats).toContain('content.functionCall');
    });

    it('should extract text content while filtering out functionCall', () => {
      const message = new AIMessage({
        content: [
          { type: 'text', text: 'I will update your profile.' },
          {
            type: 'functionCall',
            functionCall: { name: 'update_profile', args: {} },
          },
        ],
      });

      const result = detectToolCalls(message);

      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toBe('I will update your profile.');
      expect(result.hasToolCalls).toBe(true);
    });

    it('should handle text before, between, and after function calls', () => {
      const message = new AIMessage({
        content: [
          { type: 'text', text: 'First, ' },
          {
            type: 'functionCall',
            functionCall: { name: 'tool1', args: {} },
          },
          { type: 'text', text: 'then ' },
          {
            type: 'functionCall',
            functionCall: { name: 'tool2', args: {} },
          },
          { type: 'text', text: 'finally done.' },
        ],
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.toolCalls).toHaveLength(2);
      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toBe('First, then finally done.');
    });

    it('should handle text-tool-text pattern in double-encoded JSON', () => {
      const message = new AIMessage({
        content:
          '[{"type":"text","text":"I will help you."},{"type":"functionCall","functionCall":{"name":"tool","args":{}}},{"type":"text","text":"Done."}]',
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.toolCalls).toHaveLength(1);
      expect(result.toolCalls[0].name).toBe('tool');
      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toBe('I will help you.Done.');
      expect(result.formats).toContain('content.string.functionCall');
    });

    it('should parse functionCall arguments sent as a JSON string', () => {
      const message = new AIMessage({
        content: [
          {
            type: 'functionCall',
            functionCall: { name: 'update_profile', args: '{"field":"name"}' },
          },
        ],
      });

      expect(detectToolCalls(message).toolCalls).toEqual([
        expect.objectContaining({
          name: 'update_profile',
          args: { field: 'name' },
        }),
      ]);
    });

    it('should handle only functionCall with no text', () => {
      const message = new AIMessage({
        content: [
          {
            type: 'functionCall',
            functionCall: { name: 'update_profile', args: {} },
          },
        ],
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.hasTextContent).toBe(false);
      expect(result.textContent).toBe('');
    });
  });

  describe('Double-encoded JSON format (GLM/Qwen)', () => {
    it('should detect functionCall in double-encoded JSON string', () => {
      const message = new AIMessage({
        content:
          '[{"type":"text","text":"Hello"},{"type":"functionCall","functionCall":{"name":"tool","args":{}}}]',
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.toolCalls).toHaveLength(1);
      expect(result.toolCalls[0].name).toBe('tool');
      expect(result.formats).toContain('content.string.functionCall');
    });

    it('should extract text from double-encoded JSON', () => {
      const message = new AIMessage({
        content:
          '[{"type":"text","text":"I will help you."},{"type":"functionCall","functionCall":{"name":"tool","args":{}}}]',
      });

      const result = detectToolCalls(message);

      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toBe('I will help you.');
      expect(result.hasToolCalls).toBe(true);
    });

    it('should handle nested JSON in content array', () => {
      const message = new AIMessage('');
      // Manually set content array (simulating Gemini response)
      (message as any).content = [
        '[{"type":"text","text":"Nested text"}]',
        {
          type: 'functionCall',
          functionCall: { name: 'tool', args: {} },
        },
      ];

      const result = detectToolCalls(message);

      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toBe('Nested text');
      expect(result.hasToolCalls).toBe(true);
    });
  });

  describe('Text in content blocks (Anthropic, Bedrock)', () => {
    it('should read the text blocks as the reply text', () => {
      const message = new AIMessage({
        content: [
          { type: 'reasoning_content', reasoningText: { text: 'Thinking.' } },
          { type: 'text', text: 'Here is ' },
          { type: 'text', text: 'your CV.' },
        ],
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(false);
      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toBe('Here is your CV.');
    });

    it('should detect GLM markup in a text block', () => {
      const message = new AIMessage({
        content: [
          {
            type: 'text',
            text: 'Saving. <tool_call>update_about_me<arg_key>summary</arg_key><arg_value>Engineer</arg_value></tool_call>',
          },
        ],
      });

      const result = detectToolCalls(message);

      expect(result.toolCalls).toEqual([
        expect.objectContaining({
          name: 'update_about_me',
          args: { summary: 'Engineer' },
        }),
      ]);
      expect(result.formats).toContain('content.xml.tool_call');
      expect(result.textContent).toBe('Saving.');
    });

    it.each([
      ['no blocks', []],
      ['an empty text block', [{ type: 'text', text: '' }]],
      [
        'only a reasoning block',
        [{ type: 'reasoning_content', reasoningText: { text: 'Hmm.' } }],
      ],
    ])('should find no text in %s', (_, content) => {
      const result = detectToolCalls(new AIMessage({ content }));

      expect(result.hasToolCalls).toBe(false);
      expect(result.hasTextContent).toBe(false);
      expect(result.textContent).toBe('');
    });
  });

  describe('Plain text messages', () => {
    it('should handle plain text string', () => {
      const message = new AIMessage({
        content: 'Hello, how can I help you?',
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(false);
      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toBe('Hello, how can I help you?');
      expect(result.toolCalls).toHaveLength(0);
    });

    it('should handle empty content', () => {
      const message = new AIMessage({
        content: '',
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(false);
      expect(result.hasTextContent).toBe(false);
      expect(result.textContent).toBe('');
    });

    it('should handle whitespace-only content', () => {
      const message = new AIMessage({
        content: '   \n  \t  ',
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(false);
      expect(result.hasTextContent).toBe(false);
      expect(result.textContent).toBe('');
    });
  });

  describe('Helper functions', () => {
    it('hasAnyToolCalls should return true for messages with tool calls', () => {
      const message = new AIMessage({
        content: '',
        tool_calls: [{ id: 'call_123', name: 'tool', args: {} }],
      });

      expect(hasAnyToolCalls(message)).toBe(true);
    });

    it('hasAnyToolCalls should return false for messages without tool calls', () => {
      const message = new AIMessage({
        content: 'Hello',
      });

      expect(hasAnyToolCalls(message)).toBe(false);
    });

    it('extractToolCalls should return normalized tool calls', () => {
      const message = new AIMessage({
        content: [
          {
            type: 'functionCall',
            functionCall: { name: 'tool', args: { key: 'value' } },
          },
        ],
      });

      const toolCalls = extractToolCalls(message);

      expect(toolCalls).toHaveLength(1);
      expect(toolCalls[0].name).toBe('tool');
      expect(toolCalls[0].args).toEqual({ key: 'value' });
      expect(toolCalls[0].id).toBeDefined();
    });

    it('extractTextContent should return clean text', () => {
      const message = new AIMessage({
        content: [
          { type: 'text', text: 'Hello' },
          {
            type: 'functionCall',
            functionCall: { name: 'tool', args: {} },
          },
          { type: 'text', text: ' World' },
        ],
      });

      const text = extractTextContent(message);

      expect(text).toBe('Hello World');
    });

    it('extractTextContent should unescape escape sequences', () => {
      const message = new AIMessage({
        content: 'Hello\\nWorld\\tTest',
      });

      const text = extractTextContent(message);

      expect(text).toBe('Hello\nWorld\tTest');
    });

    it('extractTextContent should remove reasoning tags', () => {
      const message = new AIMessage({
        content: 'Hello <think>I should be nice</think> World',
      });

      const text = extractTextContent(message);

      expect(text).toBe('Hello  World');
    });

    it('extractTextContent should apply all cleaning operations', () => {
      const message = new AIMessage({
        content:
          '[{"type":"text","text":"Hello\\n<think>reasoning</think>World"}]',
      });

      const text = extractTextContent(message);

      expect(text).toBe('Hello\nWorld');
    });

    it('hasTextContent should return true for messages with text', () => {
      const message = new AIMessage({
        content: 'Hello',
      });

      expect(hasTextContent(message)).toBe(true);
    });

    it('hasTextContent should return false for tool-only messages', () => {
      const message = new AIMessage({
        content: '',
        tool_calls: [{ id: 'call_123', name: 'tool', args: {} }],
      });

      expect(hasTextContent(message)).toBe(false);
    });
  });

  describe('XML-style tool_call tags', () => {
    it('should detect tool calls in XML format', () => {
      const message = new AIMessage({
        content:
          'I will help you. <tool_call>{"name":"get_profile","args":{"userId":"123"}}</tool_call> Done.',
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.toolCalls).toHaveLength(1);
      expect(result.toolCalls[0].name).toBe('get_profile');
      expect(result.toolCalls[0].args).toEqual({ userId: '123' });
      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toBe('I will help you.  Done.');
      expect(result.formats).toContain('content.xml.tool_call');
    });

    it('should handle multiple XML tool calls', () => {
      const message = new AIMessage({
        content:
          'First <tool_call>{"name":"tool1","args":{}}</tool_call> then <tool_call>{"name":"tool2","args":{}}</tool_call> done.',
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.toolCalls).toHaveLength(2);
      expect(result.toolCalls[0].name).toBe('tool1');
      expect(result.toolCalls[1].name).toBe('tool2');
      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toBe('First  then  done.');
    });

    it('should handle XML tool calls with invalid JSON gracefully', () => {
      const message = new AIMessage({
        content: 'Text <tool_call>{invalid json}</tool_call> more text.',
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(false);
      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toContain('Text');
      expect(result.textContent).toContain('more text');
    });

    it("should detect tool calls in GLM's arg_key/arg_value format", () => {
      const message = new AIMessage({
        content:
          'Saving. <tool_call>update_about_me\n<arg_key>summary</arg_key>\n<arg_value>Engineer since 2020</arg_value>\n<arg_key>data</arg_key>\n<arg_value>{"a":1}</arg_value>\n</tool_call>',
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.toolCalls).toHaveLength(1);
      expect(result.toolCalls[0].name).toBe('update_about_me');
      // Values stay as written: the caller types them from the tool's schema
      expect(result.toolCalls[0].args).toEqual({
        summary: 'Engineer since 2020',
        data: '{"a":1}',
      });
      expect(result.textContent).toBe('Saving.');
      expect(result.formats).toContain('content.xml.tool_call');
    });

    it.each([
      [
        'whitespace around the tags',
        ' <arg_key> id </arg_key> \n\t <arg_value>1</arg_value>\n',
        { id: '1' },
      ],
      [
        'a value with markup-like text and newlines',
        '<arg_key>html</arg_key><arg_value><b>a</b>\n<i>b</i></arg_value>',
        { html: '<b>a</b>\n<i>b</i>' },
      ],
      [
        'a key with no value',
        '<arg_key>lost</arg_key><arg_key>id</arg_key><arg_value>1</arg_value>',
        { id: '1' },
      ],
      [
        'a last value with no closing tag',
        '<arg_key>id</arg_key><arg_value>1</arg_value><arg_key>x</arg_key><arg_value>2',
        { id: '1' },
      ],
    ])('should read GLM arguments with %s', (_, body, args) => {
      const message = new AIMessage(`<tool_call>get_cv${body}</tool_call>`);

      expect(detectToolCalls(message).toolCalls).toEqual([
        expect.objectContaining({ name: 'get_cv', args }),
      ]);
    });

    it('should read GLM markup with many unclosed values quickly', () => {
      // 25.6 KB: the regex this replaced took seconds on it
      const body = '<arg_key>k</arg_key><arg_value>v'.repeat(800);
      const message = new AIMessage(`<tool_call>save_cv${body}</tool_call>`);

      const started = performance.now();
      const result = detectToolCalls(message);
      const elapsed = performance.now() - started;

      expect(elapsed).toBeLessThan(50);
      expect(result.toolCalls).toEqual([
        expect.objectContaining({ name: 'save_cv', args: {} }),
      ]);
    });

    it('should detect a GLM tool call without arguments', () => {
      const message = new AIMessage({
        content: '<tool_call>list_user_cvs</tool_call>',
      });

      const result = detectToolCalls(message);

      expect(result.toolCalls).toHaveLength(1);
      expect(result.toolCalls[0].name).toBe('list_user_cvs');
      expect(result.toolCalls[0].args).toEqual({});
    });

    it('should not detect a GLM tool call whose name is not a tool name', () => {
      const message = new AIMessage({
        content:
          '<tool_call>update about me\n<arg_key>a</arg_key><arg_value>b</arg_value></tool_call>',
      });

      expect(detectToolCalls(message).hasToolCalls).toBe(false);
    });

    it.each([
      ['arguments', '{"name":"get_cv","arguments":{"cvId":"cv-1"}}'],
      [
        'a double-encoded string',
        '{"name":"get_cv","args":"{\\"cvId\\":\\"cv-1\\"}"}',
      ],
    ])('should read the arguments of a JSON tool call from %s', (_, json) => {
      const message = new AIMessage(`<tool_call>${json}</tool_call>`);

      expect(detectToolCalls(message).toolCalls).toEqual([
        expect.objectContaining({ name: 'get_cv', args: { cvId: 'cv-1' } }),
      ]);
    });

    it.each([
      ['args: null', '{"name":"list_user_cvs","args":null}'],
      ['no args key', '{"name":"list_user_cvs"}'],
      ['arguments: ""', '{"name":"list_user_cvs","arguments":""}'],
      ['arguments: " "', '{"name":"list_user_cvs","arguments":" "}'],
    ])('should give a JSON tool call with %s empty arguments', (_, json) => {
      const message = new AIMessage(`<tool_call>${json}</tool_call>`);

      expect(detectToolCalls(message).toolCalls).toEqual([
        expect.objectContaining({ name: 'list_user_cvs', args: {} }),
      ]);
    });

    it.each([
      ['a list', [1, 2]],
      ['a number', 5],
      ['a string that is not JSON', 'cv-1'],
    ])(
      'should report a JSON tool call whose arguments are %s as malformed',
      (_, args) => {
        const message = new AIMessage(
          `<tool_call>${JSON.stringify({ name: 'get_cv', args })}</tool_call>`,
        );

        expect(detectToolCalls(message).toolCalls).toEqual([
          expect.objectContaining({
            name: 'malformed_tool_call',
            args: { name: 'get_cv', args },
          }),
        ]);
      },
    );

    it('should report a tool_call block it cannot parse next to one it can', () => {
      const badBlock =
        '<tool_call>bad name<arg_key>k</arg_key><arg_value>v</arg_value></tool_call>';
      const message = new AIMessage({
        content: `<tool_call>{"name":"tool1","args":{}}</tool_call> and ${badBlock}`,
      });

      const result = detectToolCalls(message);

      expect(result.toolCalls.map((call) => call.name)).toEqual([
        'tool1',
        'malformed_tool_call',
      ]);
      expect(result.toolCalls[1].args).toEqual({ text: badBlock });
      expect(result.toolCalls[0].id).not.toBe(result.toolCalls[1].id);
    });
  });

  describe('additional_kwargs.tool_calls without names', () => {
    it('should not report tool calls it could not extract', () => {
      const message = new AIMessage({
        content: 'Updating.',
        tool_calls: [],
        additional_kwargs: {
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: 'save_cv', arguments: '{bad' },
            },
          ],
        },
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(false);
      expect(result.textContent).toBe('Updating.');
    });
  });

  describe('toolCallMarkupStart', () => {
    it.each([
      '<tool_call>save_cv</tool_call>',
      'text <arg_key>id</arg_key><arg_value>1</arg_value>',
      '<function_calls><invoke name="save_cv"></invoke></function_calls>',
      '<invoke name="save_cv">',
    ])('should find tool-call markup in %s', (text) => {
      expect(toolCallMarkupStart(text)).toBeGreaterThanOrEqual(0);
    });

    it('should return where the markup starts', () => {
      expect(toolCallMarkupStart('Saving. <tool_call>x</tool_call>')).toBe(8);
    });

    it.each([
      'Your CV uses <strong> for headings.',
      'Use the tool_call budget wisely.',
      'I will invoke the save step next.',
      '',
    ])('should not find tool-call markup in %s', (text) => {
      expect(toolCallMarkupStart(text)).toBe(-1);
    });
  });

  describe('Real-world edge cases', () => {
    it('should handle Gemini mixed content with escaped quotes', () => {
      const message = new AIMessage({
        content: [
          {
            type: 'text',
            text: 'Great, your "About Me" section has been updated!',
          },
          {
            type: 'functionCall',
            functionCall: {
              name: 'add_new_experience_data_tool',
              args: { newItems: [{ company_name: 'Vertex Studio' }] },
            },
          },
        ],
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toContain('About Me');
      expect(result.toolCalls[0].name).toBe('add_new_experience_data_tool');
    });

    it('should handle multiple tool calls in sequence', () => {
      const message = new AIMessage({
        content: '',
        tool_calls: [
          { id: 'call_1', name: 'tool1', args: {} },
          { id: 'call_2', name: 'tool2', args: {} },
          { id: 'call_3', name: 'tool3', args: {} },
        ],
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(true);
      expect(result.toolCalls).toHaveLength(3);
      expect(result.toolCalls.map((tc) => tc.name)).toEqual([
        'tool1',
        'tool2',
        'tool3',
      ]);
    });

    it('should handle invalid JSON gracefully', () => {
      const message = new AIMessage({
        content: '[{invalid json}]',
      });

      const result = detectToolCalls(message);

      expect(result.hasToolCalls).toBe(false);
      expect(result.hasTextContent).toBe(true);
      expect(result.textContent).toBe('[{invalid json}]');
    });
  });
});
