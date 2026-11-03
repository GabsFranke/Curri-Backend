import { AIMessage, SystemMessage } from '@langchain/core/messages';
import { createContextPromptMiddleware } from './context-prompt.middleware';

describe('createContextPromptMiddleware', () => {
  const run = async (context: Record<string, unknown>) => {
    const middleware = createContextPromptMiddleware();
    const handler = jest.fn().mockResolvedValue(new AIMessage('ok'));
    await middleware.wrapModelCall!(
      {
        systemMessage: new SystemMessage('You are Curri.'),
        messages: [],
        tools: [],
        runtime: { context },
      } as never,
      handler,
    );
    return (handler.mock.calls[0][0] as { systemMessage: SystemMessage })
      .systemMessage;
  };

  it('appends the working context to the system message', async () => {
    const system = await run({
      userId: 'u1',
      sessionId: 's1',
      cvId: 'cv-1',
      cvName: 'My CV',
      jobTitle: 'Engineer',
      companyName: 'Acme',
    });

    expect(system.text).toContain('You are Curri.');
    expect(system.text).toContain('[WORKING CONTEXT]');
    expect(system.text).toContain('CV: My CV (ID: cv-1)');
    expect(system.text).toContain('Job Title: Engineer');
    expect(system.text).toContain('Company: Acme');
    expect(system.text).not.toContain('u1');
  });

  it('leaves the system message alone when the context has none of it', async () => {
    const system = await run({ userId: 'u1', sessionId: 's1', items: [] });

    expect(system.text).toBe('You are Curri.');
  });
});
