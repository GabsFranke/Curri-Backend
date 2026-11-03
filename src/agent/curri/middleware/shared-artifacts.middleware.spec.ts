import { createAgent } from 'langchain';
import { fakeModel } from '@langchain/core/testing';
import { AIMessage, HumanMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import {
  getToolContext,
  getToolState,
} from '../../tools/shared/tool-runtime.util';
import { createSharedArtifactsMiddleware } from './shared-artifacts.middleware';

describe('createSharedArtifactsMiddleware', () => {
  const buildTools = (seen: { cvId?: unknown; userId?: unknown }[]) => [
    tool(
      () => JSON.stringify({ ok: true, shared_artifacts: { cvId: 'cv-1' } }),
      {
        name: 'create_cv',
        description: 'Creates a CV',
        schema: z.object({}),
      },
    ),
    tool(
      (_args, config) => {
        const state = getToolState(config as never);
        seen.push({
          cvId: state?.shared_artifacts?.cvId,
          userId: getToolContext<{ userId?: string }>(config as never)?.userId,
        });
        return JSON.stringify({
          ok: true,
          shared_artifacts: { templateId: 'tpl-1' },
        });
      },
      {
        name: 'read_cv',
        description: 'Reads the working CV',
        schema: z.object({}),
      },
    ),
  ];

  it('puts shared_artifacts of a tool result into state, where a later tool reads it', async () => {
    const seen: { cvId?: unknown; userId?: unknown }[] = [];
    const model = fakeModel()
      .respondWithTools([{ name: 'create_cv', args: {} }])
      .respondWithTools([{ name: 'read_cv', args: {} }])
      .respond(new AIMessage('done'));
    const agent = createAgent({
      model,
      tools: buildTools(seen),
      middleware: [createSharedArtifactsMiddleware()],
      contextSchema: z.object({ userId: z.string() }),
    });

    const result = await agent.invoke(
      { messages: [new HumanMessage('go')] },
      { context: { userId: 'user-1' } },
    );

    expect(seen).toEqual([{ cvId: 'cv-1', userId: 'user-1' }]);
    // Merged with {...old, ...new}: the first key survives the second write
    expect((result as { shared_artifacts?: unknown }).shared_artifacts).toEqual(
      { cvId: 'cv-1', templateId: 'tpl-1' },
    );
    // Both tool results reached the history
    const toolMessages = result.messages.filter((m) => m.getType() === 'tool');
    expect(toolMessages).toHaveLength(2);
  });

  it('leaves a result without shared_artifacts alone', async () => {
    const plain = tool(() => 'just text', {
      name: 'plain',
      description: 'Plain',
      schema: z.object({}),
    });
    const model = fakeModel()
      .respondWithTools([{ name: 'plain', args: {} }])
      .respond(new AIMessage('done'));
    const agent = createAgent({
      model,
      tools: [plain],
      middleware: [createSharedArtifactsMiddleware()],
    });

    const result = await agent.invoke({ messages: [new HumanMessage('go')] });

    // Unset until a tool writes artifacts; readers default it to {}
    expect(
      (result as { shared_artifacts?: unknown }).shared_artifacts ?? {},
    ).toEqual({});
    expect(result.messages.filter((m) => m.getType() === 'tool')).toHaveLength(
      1,
    );
  });
});
