import { CreateTemplateTool } from './create-template.tool';

describe('CreateTemplateTool', () => {
  const OPEN_TEMPLATE = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
  const NEW_TEMPLATE = '7a1d2c3b-5e6f-4a7b-9c8d-0e1f2a3b4c5d';
  const input = { name: 'Navy', description: 'A navy template' };

  const build = () => {
    const templatesService = {
      assertCanReadTemplate: jest.fn().mockResolvedValue(undefined),
      getStylesByNames: jest.fn().mockResolvedValue([]),
      createTemplate: jest
        .fn()
        .mockResolvedValue({ id: NEW_TEMPLATE, name: 'Navy' }),
      updateTemplate: jest
        .fn()
        .mockResolvedValue({ id: OPEN_TEMPLATE, name: 'Navy' }),
      setTemplateStyles: jest.fn(),
    };
    const tool = new CreateTemplateTool(templatesService as never, 'user-1');
    return { tool, templatesService };
  };

  /** What a chat on a CV (or with a template already made) hands the tool. */
  const chatWith = (templateId: string) => ({
    configurable: {
      state: {
        shared_artifacts: { templateId },
        context: { templateId },
      },
    },
  });

  it('creates a new template although the chat has one of its own in context', async () => {
    const { tool, templatesService } = build();

    const result = JSON.parse(
      (await tool.invoke(input, chatWith(OPEN_TEMPLATE))) as string,
    );

    expect(templatesService.createTemplate).toHaveBeenCalledTimes(1);
    expect(templatesService.updateTemplate).not.toHaveBeenCalled();
    expect(result.template_id).toBe(NEW_TEMPLATE);
    expect(result.shared_artifacts.templateId).toBe(NEW_TEMPLATE);
  });

  it('does not look at the template in context, so a public one is no refusal', async () => {
    const { tool, templatesService } = build();
    templatesService.updateTemplate.mockRejectedValue(
      new Error('You can only update your own templates'),
    );

    const result = (await tool.invoke(
      input,
      chatWith(OPEN_TEMPLATE),
    )) as string;

    expect(result).not.toContain('Error');
    expect(templatesService.assertCanReadTemplate).not.toHaveBeenCalled();
    expect(templatesService.createTemplate).toHaveBeenCalledTimes(1);
  });

  it('creates a second template instead of renaming the first', async () => {
    const { tool, templatesService } = build();
    templatesService.createTemplate
      .mockResolvedValueOnce({ id: OPEN_TEMPLATE, name: 'First' })
      .mockResolvedValueOnce({ id: NEW_TEMPLATE, name: 'Second' });

    const first = JSON.parse(
      (await tool.invoke({ ...input, name: 'First' })) as string,
    );
    const second = JSON.parse(
      (await tool.invoke(
        { ...input, name: 'Second' },
        chatWith(first.template_id),
      )) as string,
    );

    expect(templatesService.createTemplate).toHaveBeenCalledTimes(2);
    expect(templatesService.updateTemplate).not.toHaveBeenCalled();
    expect(second.template_id).toBe(NEW_TEMPLATE);
  });

  it('renames only the template whose id it is given, and changes nothing else', async () => {
    const { tool, templatesService } = build();

    const result = JSON.parse(
      (await tool.invoke(
        { ...input, template_id: OPEN_TEMPLATE },
        chatWith(NEW_TEMPLATE),
      )) as string,
    );

    expect(templatesService.updateTemplate).toHaveBeenCalledWith(
      OPEN_TEMPLATE,
      'user-1',
      { name: 'Navy', description: 'A navy template' },
    );
    expect(templatesService.createTemplate).not.toHaveBeenCalled();
    expect(result.template_id).toBe(OPEN_TEMPLATE);
  });

  it('sets the styles it found on a rename, and leaves out a style name that does not exist', async () => {
    const { tool, templatesService } = build();
    templatesService.getStylesByNames.mockResolvedValue([
      { id: 'modern', name: 'modern' },
    ]);

    const result = (await tool.invoke({
      ...input,
      template_id: OPEN_TEMPLATE,
      style_names: ['modern', 'no-such-style'],
    })) as string;

    expect(result).not.toContain('Error');
    expect(templatesService.setTemplateStyles).toHaveBeenCalledWith(
      OPEN_TEMPLATE,
      'user-1',
      ['modern'],
    );
  });

  it('says what the refusal was when the given id is not the user own template', async () => {
    const { tool, templatesService } = build();
    templatesService.updateTemplate.mockRejectedValue(
      new Error('You can only update your own templates'),
    );

    const result = (await tool.invoke({
      ...input,
      template_id: OPEN_TEMPLATE,
    })) as string;

    expect(result).toContain('You can only update your own templates');
    expect(templatesService.createTemplate).not.toHaveBeenCalled();
  });
});
