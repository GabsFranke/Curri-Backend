import { MessageFactoryService } from './message-factory.service';

describe('MessageFactoryService extra metadata', () => {
  const factory = new MessageFactoryService();
  const extra = { status: 'ok', parent_tool_call_id: 'task-1' };

  it('adds it to an AGENT row and keeps the row unchanged without it', () => {
    const plain = factory.createAgentMessage('u', 's', 'curri', 'hi');
    const withExtra = factory.createAgentMessage(
      'u',
      's',
      'curri',
      'hi',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      extra,
    );

    expect(withExtra.metadata).toEqual({ ...plain.metadata, ...extra });
    expect(plain.metadata).not.toHaveProperty('status');
  });

  it('adds it to a TOOL_CALL row and keeps the row unchanged without it', () => {
    const call = { id: 'c1', name: 'read_file', args: {} };
    const plain = factory.createToolCallMessage('u', 's', 'curri', call);
    const withExtra = factory.createToolCallMessage(
      'u',
      's',
      'curri',
      call,
      undefined,
      undefined,
      undefined,
      undefined,
      extra,
    );

    expect(withExtra.metadata).toEqual({ ...plain.metadata, ...extra });
    expect(plain.metadata).not.toHaveProperty('status');
  });

  it('adds it to a TOOL_RESULT row and keeps the row unchanged without it', () => {
    const plain = factory.createToolResultMessage(
      'u',
      's',
      'curri',
      'read_file',
      'out',
      'c1',
    );
    const withExtra = factory.createToolResultMessage(
      'u',
      's',
      'curri',
      'read_file',
      'out',
      'c1',
      undefined,
      undefined,
      undefined,
      undefined,
      extra,
    );

    expect(withExtra.metadata).toEqual({ ...plain.metadata, ...extra });
    expect(plain.metadata).not.toHaveProperty('status');
  });
});

describe('MessageFactoryService tool call rows', () => {
  it('stores the arguments once, as tool_input', () => {
    const args = { path: '/a.html', content: 'x' };
    const row = new MessageFactoryService().createToolCallMessage(
      'u',
      's',
      'curri',
      { id: 'c1', name: 'write_file', args },
    );

    expect(row.metadata).toMatchObject({
      tool_name: 'write_file',
      tool_input: args,
      tool_call_id: 'c1',
    });
    expect(row.metadata).not.toHaveProperty('tool_call');
  });
});
