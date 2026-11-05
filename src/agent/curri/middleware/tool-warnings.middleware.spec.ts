import { MemorySaver } from '@langchain/langgraph';
import { fakeModel } from '@langchain/core/testing';
import { AIMessage, HumanMessage, ToolMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { StateBackend } from 'deepagents';
import { z } from 'zod';
import { CurriAgentService } from '../curri-agent.service';
import { createToolWarningsMiddleware } from './tool-warnings.middleware';

const WARNING =
  '2 hardcoded color values (#333; #666). They render fine, but the style panel cannot control them.';

const stubTool = (name: string) =>
  tool(() => name, { name, description: name, schema: z.object({}) });

/** Curri built for real, with only the template files and the model faked. */
async function runWithTemplateBackend(
  templateBackend: unknown,
  toolName: 'write_file' | 'edit_file',
  args: Record<string, unknown>,
): Promise<ToolMessage> {
  const primary = fakeModel()
    .respond(
      new AIMessage({
        content: '',
        tool_calls: [{ id: 'call-1', name: toolName, args, type: 'tool_call' }],
      }),
    )
    .respond(new AIMessage('done'));
  const llmProxyService = {
    getChatModel: jest.fn().mockReturnValue(primary),
    getFallbackChatModel: jest.fn().mockReturnValue(null),
    getProviderName: jest.fn().mockReturnValue('bedrock'),
    getFallbackProvider: jest.fn().mockReturnValue(null),
    getModelMetadata: jest.fn().mockReturnValue(undefined),
    handleQuotaError: jest.fn(),
  };
  const resources = {
    templateBackend: jest.fn().mockReturnValue(templateBackend),
    uploadsBackend: jest.fn().mockReturnValue(new StateBackend()),
    analyzeJobTool: jest.fn().mockReturnValue(stubTool('analyze_job')),
    getJobTool: jest.fn().mockReturnValue(stubTool('get_job')),
  };
  const service = new CurriAgentService(
    llmProxyService as never,
    {
      getCheckpointer: jest.fn().mockResolvedValue(new MemorySaver()),
    } as never,
    resources as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { debug: jest.fn(), log: jest.fn(), warn: jest.fn() } as never,
  );
  const agent = await service.createAgent({
    userId: 'user-1',
    sessionId: 'session-1',
    taskId: 'task-1',
    modelGroup: 'quality',
  });
  const state = await agent.invoke(
    { messages: [new HumanMessage('style it')] },
    {
      configurable: { thread_id: 'curri:session-1' },
      context: { userId: 'user-1', sessionId: 'session-1' },
    },
  );
  const toolMessage = state.messages.find(
    (m: unknown) => ToolMessage.isInstance(m) && m.name === toolName,
  );
  return toolMessage as ToolMessage;
}

describe('tool warnings, through the real deepagents file tools', () => {
  const backendWith = (metadata?: Record<string, unknown>) => ({
    write: jest.fn().mockResolvedValue({
      path: '/tpl-1/styles.css',
      filesUpdate: null,
      metadata,
    }),
    edit: jest.fn().mockResolvedValue({
      path: '/tpl-1/styles.css',
      filesUpdate: null,
      occurrences: 1,
      metadata,
    }),
  });

  it('shows Curri the CSS warnings of a write_file', async () => {
    const message = await runWithTemplateBackend(
      backendWith({ warnings: [WARNING] }),
      'write_file',
      { file_path: '/templates/tpl-1/styles.css', content: 'a{color:#333}' },
    );

    expect(message.content).toContain(
      "Successfully wrote to '/templates/tpl-1/styles.css'",
    );
    expect(message.content).toContain(`Warnings:\n- ${WARNING}`);
  });

  it('shows Curri the CSS warnings of an edit_file', async () => {
    const message = await runWithTemplateBackend(
      backendWith({ warnings: [WARNING] }),
      'edit_file',
      {
        file_path: '/templates/tpl-1/styles.css',
        old_string: 'a',
        new_string: 'b',
      },
    );

    expect(message.content).toContain('Successfully replaced 1 occurrence(s)');
    expect(message.content).toContain(`Warnings:\n- ${WARNING}`);
  });

  it('leaves a write without warnings as deepagents made it', async () => {
    const message = await runWithTemplateBackend(backendWith(), 'write_file', {
      file_path: '/templates/tpl-1/styles.css',
      content: 'a{}',
    });

    expect(message.content).toBe(
      "Successfully wrote to '/templates/tpl-1/styles.css'",
    );
  });
});

describe('createToolWarningsMiddleware', () => {
  const middleware = createToolWarningsMiddleware();
  const request = {
    toolCall: { id: 'c1', name: 'write_file', args: {} },
  } as never;

  it('keeps the message identity fields and drops nothing from the content', async () => {
    const result = new ToolMessage({
      content: 'Successfully wrote',
      tool_call_id: 'c1',
      name: 'write_file',
      metadata: { warnings: ['one', 'two'] },
    });

    const out = (await middleware.wrapToolCall!(
      request,
      jest.fn().mockResolvedValue(result),
    )) as ToolMessage;

    expect(out.content).toBe('Successfully wrote\n\nWarnings:\n- one\n- two');
    expect(out.tool_call_id).toBe('c1');
    expect(out.name).toBe('write_file');
  });

  it('passes a message with an empty or malformed warnings list through', async () => {
    for (const warnings of [[], 'text', [1, 2], undefined]) {
      const result = new ToolMessage({
        content: 'ok',
        tool_call_id: 'c1',
        metadata: { warnings },
      });
      const out = await middleware.wrapToolCall!(
        request,
        jest.fn().mockResolvedValue(result),
      );
      expect(out).toBe(result);
    }
  });
});
