import { tool } from '@langchain/core/tools';
import { AIMessage, HumanMessage, ToolMessage } from '@langchain/core/messages';
import { z } from 'zod';
import {
  normalizeToolCalls,
  repairToolCallHistory,
} from './tool-call-recovery.util';

// Bedrock's ToolUseBlock name constraint
const BEDROCK_TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/;

describe('repairToolCallHistory', () => {
  const malformedCall = {
    id: 'tooluse_1',
    name: 'data</arg_key><arg_value>{...}',
    args: { a: 1 },
    type: 'tool_call' as const,
  };

  it('renames a tool call the provider would reject', () => {
    const history = [
      new HumanMessage('Update my CV'),
      new AIMessage({
        content: 'Updating',
        tool_calls: [malformedCall],
        id: 'ai-1',
      }),
      new ToolMessage({
        content: 'Error: Tool call failed',
        name: '[MALFORMED_XML_SYNTAX]',
        tool_call_id: 'tooluse_1',
      }),
    ];

    const repaired = repairToolCallHistory(history);

    const ai = repaired[1] as AIMessage;
    expect(ai.tool_calls?.[0].name).toBe('malformed_tool_call');
    expect(ai.tool_calls?.[0].id).toBe('tooluse_1');
    expect(ai.tool_calls?.[0].args).toEqual({ a: 1 });
    expect(ai.content).toBe('Updating');
    expect(ai.id).toBe('ai-1');
    expect((repaired[2] as ToolMessage).name).toBe('malformed_tool_call');
    expect((repaired[2] as ToolMessage).tool_call_id).toBe('tooluse_1');
  });

  it('leaves every tool name inside the Bedrock constraint', () => {
    const history = [
      new AIMessage({
        content: '',
        tool_calls: [
          malformedCall,
          { id: 't2', name: 'x'.repeat(65), args: {} },
          { id: 't3', name: '', args: {} },
          { id: 't4', name: 'get_cv_by_id', args: {} },
        ],
      }),
    ];

    const names = (
      repairToolCallHistory(history)[0] as AIMessage
    ).tool_calls!.map((tc) => tc.name);

    expect(names.every((name) => BEDROCK_TOOL_NAME.test(name))).toBe(true);
    expect(names[3]).toBe('get_cv_by_id');
  });

  it('returns the same message objects when nothing needs repair', () => {
    const history = [
      new HumanMessage('hi'),
      new AIMessage({
        content: '',
        tool_calls: [{ id: 't1', name: 'get_cv_by_id', args: {} }],
      }),
      new ToolMessage({
        content: 'ok',
        name: 'get_cv_by_id',
        tool_call_id: 't1',
      }),
    ];

    const repaired = repairToolCallHistory(history);

    repaired.forEach((message, i) => expect(message).toBe(history[i]));
  });

  it('does not change the stored history', () => {
    const ai = new AIMessage({ content: '', tool_calls: [malformedCall] });

    repairToolCallHistory([ai]);

    expect(ai.tool_calls?.[0].name).toBe(malformedCall.name);
  });

  it('pairs a tool result with no matching tool call to the reply before it', () => {
    // Stored before tool calls written as text were moved into tool_calls
    const ai = new AIMessage({
      content:
        '<tool_call>{"name":"get_cv_by_id","args":{"cvId":"cv-1"}}</tool_call>',
    });
    const history = [
      new HumanMessage('Show my CV'),
      ai,
      new ToolMessage({
        content: '{"cv":{}}',
        name: 'get_cv_by_id',
        tool_call_id: 'xml_tool_call_0_1',
      }),
    ];

    const repaired = repairToolCallHistory(history);

    expect((repaired[1] as AIMessage).tool_calls).toEqual([
      expect.objectContaining({
        id: 'xml_tool_call_0_1',
        name: 'get_cv_by_id',
      }),
    ]);
    expect(ai.tool_calls).toEqual([]);
  });

  it('leaves a tool result that follows no reply as it is', () => {
    const history = [
      new HumanMessage('hi'),
      new ToolMessage({ content: 'ok', name: 'x', tool_call_id: 't9' }),
    ];

    const repaired = repairToolCallHistory(history);

    repaired.forEach((message, i) => expect(message).toBe(history[i]));
  });

  it('pairs a tool result with an empty name under a valid name', () => {
    const history = [
      new AIMessage('<tool_call>{"name":"","args":{}}</tool_call>'),
      new ToolMessage({ content: 'Error', name: '', tool_call_id: 'x1' }),
    ];

    const repaired = repairToolCallHistory(history);

    expect((repaired[0] as AIMessage).tool_calls?.[0]).toMatchObject({
      id: 'x1',
      name: 'malformed_tool_call',
    });
  });

  it('answers a tool call left without a result, e.g. after a cancelled run', () => {
    const history = [
      new HumanMessage('Update my CV'),
      new AIMessage({
        content: '',
        tool_calls: [
          { id: 't1', name: 'get_cv_by_id', args: {} },
          { id: 't2', name: 'update_about_me', args: {} },
        ],
      }),
      new ToolMessage({
        content: 'ok',
        name: 'get_cv_by_id',
        tool_call_id: 't1',
      }),
      new HumanMessage('Are you there?'),
    ];

    const repaired = repairToolCallHistory(history);

    expect(repaired.map((message) => message.getType())).toEqual([
      'human',
      'ai',
      'tool',
      'tool',
      'human',
    ]);
    const answer = repaired[3] as ToolMessage;
    expect(answer.tool_call_id).toBe('t2');
    expect(answer.name).toBe('update_about_me');
    expect(answer.content).toContain('no result');
    expect(repaired[4]).toBe(history[3]);
  });

  it('answers tool calls left without a result at the end of the history', () => {
    const history = [
      new HumanMessage('Update my CV'),
      new AIMessage({
        content: '',
        tool_calls: [{ id: 't1', name: 'get_cv_by_id', args: {} }],
      }),
    ];

    const repaired = repairToolCallHistory(history);

    expect(repaired).toHaveLength(3);
    expect((repaired[2] as ToolMessage).tool_call_id).toBe('t1');
  });

  it('drops raw provider tool calls that never made it into tool_calls', () => {
    // A ChatOpenAI reply whose only call had broken arguments, stored as is
    const reply = new AIMessage({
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
        refusal: null,
      },
    });

    const repaired = repairToolCallHistory([new HumanMessage('Save'), reply]);

    const sent = repaired[1] as AIMessage;
    expect(sent.additional_kwargs.tool_calls).toBeUndefined();
    expect(sent.additional_kwargs.refusal).toBeNull();
    expect(sent.content).toBe('Updating.');
    expect(reply.additional_kwargs.tool_calls).toHaveLength(1);
  });
});

describe('normalizeToolCalls', () => {
  const searchProfile = tool(() => '', {
    name: 'search_profile',
    description: 'Search the profile',
    schema: z.object({
      query: z.string(),
      limit: z.number().optional(),
      filters: z.object({ section: z.string() }).optional(),
      end_date: z.string().nullable().optional(),
    }),
  });

  it('returns a response with standard tool calls unchanged', () => {
    const response = new AIMessage({
      content: '',
      tool_calls: [{ id: 't1', name: 'search_profile', args: { query: 'x' } }],
    });

    expect(normalizeToolCalls(response, [searchProfile])).toBe(response);
  });

  it('returns a plain text reply unchanged', () => {
    const response = new AIMessage('Here is your CV summary.');

    expect(normalizeToolCalls(response, [searchProfile])).toBe(response);
  });

  it('moves a JSON tool call written in the text into tool_calls', () => {
    const response = new AIMessage({
      content:
        'Searching. <tool_call>{"name":"search_profile","args":{"query":"python"}}</tool_call>',
      id: 'ai-1',
    });

    const normalized = normalizeToolCalls(response, [searchProfile]);

    expect(normalized.content).toBe('Searching.');
    expect(normalized.tool_calls).toHaveLength(1);
    expect(normalized.tool_calls![0].name).toBe('search_profile');
    expect(normalized.tool_calls![0].args).toEqual({ query: 'python' });
    expect(normalized.tool_calls![0].id).toMatch(/^[a-zA-Z0-9_.:-]{1,64}$/);
    expect(normalized.id).toBe('ai-1');
  });

  it("types GLM argument values from the tool's schema", () => {
    const response = new AIMessage(
      '<tool_call>search_profile\n<arg_key>query</arg_key>\n<arg_value>2020</arg_value>\n<arg_key>limit</arg_key>\n<arg_value>5</arg_value>\n<arg_key>filters</arg_key>\n<arg_value>{"section":"education"}</arg_value>\n</tool_call>',
    );

    const normalized = normalizeToolCalls(response, [searchProfile]);

    expect(normalized.tool_calls![0].args).toEqual({
      query: '2020',
      limit: 5,
      filters: { section: 'education' },
    });
  });

  it.each([
    ['arguments', '{"name":"search_profile","arguments":{"query":"python"}}'],
    [
      'a double-encoded string',
      '{"name":"search_profile","args":"{\\"query\\":\\"python\\"}"}',
    ],
  ])('moves a JSON tool call with %s into tool_calls', (_, json) => {
    const response = new AIMessage(`<tool_call>${json}</tool_call>`);

    const normalized = normalizeToolCalls(response, [searchProfile]);

    expect(normalized.tool_calls).toEqual([
      expect.objectContaining({
        name: 'search_profile',
        args: { query: 'python' },
      }),
    ]);
  });

  it.each([
    ['args: null', '{"name":"search_profile","args":null}'],
    ['no args key', '{"name":"search_profile"}'],
  ])(
    'moves a JSON tool call with %s into tool_calls with empty arguments',
    (_, json) => {
      const response = new AIMessage(`<tool_call>${json}</tool_call>`);

      const normalized = normalizeToolCalls(response, [searchProfile]);

      expect(normalized.tool_calls).toEqual([
        expect.objectContaining({ name: 'search_profile', args: {} }),
      ]);
    },
  );

  it('turns a JSON tool call whose arguments are not an object into a malformed tool call', () => {
    const response = new AIMessage(
      '<tool_call>{"name":"search_profile","args":["python"]}</tool_call>',
    );

    const normalized = normalizeToolCalls(response, [searchProfile]);

    expect(normalized.tool_calls).toEqual([
      expect.objectContaining({
        name: 'malformed_tool_call',
        args: { name: 'search_profile', args: ['python'] },
      }),
    ]);
  });

  it('keeps GLM values as strings when the tool is unknown', () => {
    const response = new AIMessage(
      '<tool_call>unknown_tool\n<arg_key>limit</arg_key>\n<arg_value>5</arg_value>\n</tool_call>',
    );

    const normalized = normalizeToolCalls(response, [searchProfile]);

    expect(normalized.tool_calls![0]).toMatchObject({
      name: 'unknown_tool',
      args: { limit: '5' },
    });
  });

  it('keeps a GLM value as a string for a nullable string field', () => {
    const response = new AIMessage(
      '<tool_call>search_profile\n<arg_key>end_date</arg_key>\n<arg_value>2020</arg_value>\n</tool_call>',
    );

    const normalized = normalizeToolCalls(response, [searchProfile]);

    expect(normalized.tool_calls![0].args).toEqual({ end_date: '2020' });
  });

  it('keeps usage metadata when it moves tool calls', () => {
    const usage = { input_tokens: 10, output_tokens: 5, total_tokens: 15 };
    const response = new AIMessage({
      content: '<tool_call>{"name":"search_profile","args":{}}</tool_call>',
      usage_metadata: usage,
    });

    expect(normalizeToolCalls(response).usage_metadata).toEqual(usage);
  });

  it('turns tool-call markup it cannot parse into a malformed tool call', () => {
    const text =
      'Let me save that. <function_calls><invoke name="save_cv"><parameter name="id">1</parameter></invoke></function_calls>';
    const response = new AIMessage(text);

    const normalized = normalizeToolCalls(response, [searchProfile]);

    expect(normalized.content).toBe('Let me save that.');
    expect(normalized.tool_calls).toHaveLength(1);
    expect(normalized.tool_calls![0].name).toBe('malformed_tool_call');
    expect(normalized.tool_calls![0].args).toEqual({ text });
  });

  it('returns an answer in content blocks unchanged', () => {
    const response = new AIMessage({
      content: [{ type: 'text', text: 'Here is your CV summary.' }],
    });

    expect(normalizeToolCalls(response, [searchProfile])).toBe(response);
  });

  it('turns tool-call markup in a content block into a malformed tool call', () => {
    const text =
      'Let me save that. <function_calls><invoke name="save_cv"></invoke></function_calls>';
    const response = new AIMessage({ content: [{ type: 'text', text }] });

    const normalized = normalizeToolCalls(response, [searchProfile]);

    expect(normalized.content).toBe('Let me save that.');
    expect(normalized.tool_calls).toEqual([
      expect.objectContaining({
        name: 'malformed_tool_call',
        args: { text },
      }),
    ]);
  });

  it('ignores tool-call markup inside reasoning tags', () => {
    const response = new AIMessage(
      '<think>I could write <tool_call> here, but no.</think>Here is your CV summary.',
    );

    expect(normalizeToolCalls(response, [searchProfile])).toBe(response);
  });

  it('turns a tool call with broken arguments into a malformed tool call', () => {
    const response = new AIMessage({
      content: 'Updating your summary.',
      invalid_tool_calls: [
        {
          id: 'tooluse_abc',
          name: 'update_about_me',
          args: '{"summary":"x"}}',
          error: 'Malformed args.',
          type: 'invalid_tool_call',
        },
      ],
    });

    const normalized = normalizeToolCalls(response, [searchProfile]);

    expect(normalized.content).toBe('Updating your summary.');
    expect(normalized.tool_calls).toEqual([
      expect.objectContaining({
        id: 'tooluse_abc',
        name: 'malformed_tool_call',
        args: {
          name: 'update_about_me',
          args: '{"summary":"x"}}',
          error: 'Malformed args.',
        },
      }),
    ]);
  });

  it('keeps valid tool calls next to a broken one, and gives an id-less call a valid id', () => {
    const response = new AIMessage({
      content: '',
      tool_calls: [{ id: 't1', name: 'search_profile', args: { query: 'x' } }],
      invalid_tool_calls: [
        { name: 'update_about_me', args: '[1]', type: 'invalid_tool_call' },
      ],
    });

    const normalized = normalizeToolCalls(response, [searchProfile]);

    expect(normalized.tool_calls!.map((call) => call.name)).toEqual([
      'search_profile',
      'malformed_tool_call',
    ]);
    expect(normalized.tool_calls![1].id).toMatch(/^[a-zA-Z0-9_.:-]{1,64}$/);
  });

  it('recovers a broken OpenAI-format tool call kept in additional_kwargs', () => {
    // The AIMessage constructor parses it into invalid_tool_calls
    const response = new AIMessage({
      content: '',
      additional_kwargs: {
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'search_profile', arguments: '{bad' },
          },
        ],
      },
    });

    const normalized = normalizeToolCalls(response, [searchProfile]);

    expect(normalized.tool_calls).toEqual([
      expect.objectContaining({ id: 'call_1', name: 'malformed_tool_call' }),
    ]);
  });
});

// Bedrock streams no argument text for a call with no arguments, and
// LangChain's v1 stream output then keeps it only as an invalid block
// (seen live: scratchpad noarg-spike, 2026-11-02)
describe('streamed calls kept only as invalid_tool_call blocks', () => {
  const invalidBlock = (args: unknown, name = 'analyze_job') => ({
    type: 'invalid_tool_call',
    id: 'tooluse_1',
    name,
    args,
    error: 'Failed to parse tool call arguments as JSON',
  });
  const streamed = (blocks: unknown[]) =>
    new AIMessage({ content: blocks as never, id: 'ai-1' });

  it('runs a call with no arguments with {}', () => {
    const normalized = normalizeToolCalls(
      streamed([{ type: 'text', text: 'Reading the job.' }, invalidBlock('')]),
    );

    expect(normalized.tool_calls).toEqual([
      expect.objectContaining({
        id: 'tooluse_1',
        name: 'analyze_job',
        args: {},
      }),
    ]);
    expect(normalized.content).toEqual([
      { type: 'text', text: 'Reading the job.' },
      { type: 'tool_call', id: 'tooluse_1', name: 'analyze_job', args: {} },
    ]);
  });

  it('parses arguments that are a JSON object', () => {
    const normalized = normalizeToolCalls(
      streamed([invalidBlock('{"job_title":"AI Engineer"}')]),
    );

    expect(normalized.tool_calls?.[0].args).toEqual({
      job_title: 'AI Engineer',
    });
  });

  it('turns arguments that do not parse into a malformed tool call', () => {
    const normalized = normalizeToolCalls(streamed([invalidBlock('{"job_ti')]));

    expect(normalized.tool_calls).toEqual([
      expect.objectContaining({
        id: 'tooluse_1',
        name: 'malformed_tool_call',
        args: expect.objectContaining({
          name: 'analyze_job',
          args: '{"job_ti',
        }),
      }),
    ]);
  });

  it('keeps the valid tool calls of the same reply', () => {
    const response = new AIMessage({
      content: [
        {
          type: 'tool_call',
          id: 'tooluse_0',
          name: 'search_profile',
          args: { query: 'x' },
        },
        invalidBlock(''),
      ] as never,
      tool_calls: [
        {
          id: 'tooluse_0',
          name: 'search_profile',
          args: { query: 'x' },
          type: 'tool_call',
        },
      ],
    });

    expect(normalizeToolCalls(response).tool_calls?.map((c) => c.id)).toEqual([
      'tooluse_0',
      'tooluse_1',
    ]);
  });

  it('repairs a stored reply that holds only an invalid block, with an error result', () => {
    const history = [
      new HumanMessage('Tailor my CV'),
      streamed([invalidBlock('')]),
      new HumanMessage('Shorten the summary'),
    ];

    const repaired = repairToolCallHistory(history);

    const ai = repaired[1] as AIMessage;
    expect(ai.tool_calls).toEqual([
      expect.objectContaining({
        id: 'tooluse_1',
        name: 'analyze_job',
        args: {},
      }),
    ]);
    expect(repaired[2]).toBeInstanceOf(ToolMessage);
    expect((repaired[2] as ToolMessage).tool_call_id).toBe('tooluse_1');
    expect((repaired[2] as ToolMessage).status).toBe('error');
    expect(repaired[3]).toBe(history[2]);
  });

  it('fills a stored reply with no content and no tool call', () => {
    const history = [
      new HumanMessage('hi'),
      new AIMessage({ content: '', id: 'ai-empty' }),
      new HumanMessage('again'),
    ];

    const ai = repairToolCallHistory(history)[1] as AIMessage;

    expect(ai.content).toBe('(no reply)');
    expect(ai.id).toBe('ai-empty');
  });
});
