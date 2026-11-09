import { ListAvailableTemplatesTool } from './list-available-templates.tool';

const USER = 'auth0|user-1';

type Listed = {
  id: string;
  name: string;
  description: string | null;
  is_public: boolean;
  is_owner: boolean;
};

describe('ListAvailableTemplatesTool', () => {
  const item = (id: string, owner: boolean): Listed => ({
    id,
    name: `Template ${id}`,
    description: 'A description',
    is_public: !owner,
    is_owner: owner,
  });

  const build = (templates: Listed[], total = templates.length) => {
    const listTemplatesForAgent = jest.fn(() =>
      Promise.resolve({ templates, total }),
    );
    const tool = new ListAvailableTemplatesTool(
      { listTemplatesForAgent } as never,
      USER,
    );
    return { tool, listTemplatesForAgent };
  };

  const run = async (tool: ListAvailableTemplatesTool, input = {}) =>
    JSON.parse(await tool.invoke(input)) as {
      templates: Listed[];
      message: string;
    };

  it('lists what the service gives, with the owner flag', async () => {
    const { tool, listTemplatesForAgent } = build([
      item('own', true),
      item('pub', false),
    ]);

    const result = await run(tool);

    expect(result.templates).toEqual([item('own', true), item('pub', false)]);
    expect(result.message).toBe('Found 2 available templates, listing 2.');
    expect(listTemplatesForAgent).toHaveBeenCalledWith(USER, {
      group: undefined,
      search: undefined,
    });
  });

  it('passes group and search on', async () => {
    const { tool, listTemplatesForAgent } = build([]);

    await run(tool, { group: 'with-photo', search: 'portrait' });

    expect(listTemplatesForAgent).toHaveBeenCalledWith(USER, {
      group: 'with-photo',
      search: 'portrait',
    });
  });

  it('refuses a group that does not exist', async () => {
    const { tool, listTemplatesForAgent } = build([]);

    await expect(tool.invoke({ group: 'nonsense' })).rejects.toThrow();
    expect(listTemplatesForAgent).not.toHaveBeenCalled();
  });

  it('describes the cap and how to narrow', () => {
    const { tool } = build([]);

    expect(tool.description).toContain('your own first');
    expect(tool.description).toContain('30 at most');
  });

  it('with 500 templates lists 30, says 470 are left and how to narrow, in a short answer', async () => {
    const thirty = Array.from({ length: 30 }, (_, i) => item(`t${i}`, i < 12));
    const { tool } = build(thirty, 500);

    const text = await tool.invoke({});
    const result = JSON.parse(text) as {
      templates: Listed[];
      message: string;
    };

    expect(result.templates).toHaveLength(30);
    expect(result.message).toContain(
      'Found 500 available templates, listing 30.',
    );
    expect(result.message).toContain('470 more templates match');
    expect(result.message).toContain('group (');
    expect(text.length).toBeLessThan(30 * 450 + 600);
  });
});
