import { CvOperationQueueService } from '../../services/cv-operation-queue.service';
import { SetTemplateStylesTool } from './set-template-styles.tool';

describe('SetTemplateStylesTool', () => {
  const templateId = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
  const build = (queue?: CvOperationQueueService) => {
    const templatesService = {
      assertCanReadTemplate: jest.fn().mockResolvedValue(undefined),
      setTemplateStyles: jest.fn().mockResolvedValue(['modern']),
    };
    const thumbnails = { scheduleTemplateThumbnailGeneration: jest.fn() };
    const tool = new SetTemplateStylesTool(
      templatesService as never,
      'user-1',
      thumbnails as never,
      queue,
    );
    return { tool, templatesService, thumbnails };
  };
  const input = { template_id: templateId, style_names: ['modern'] };

  it('waits for a write queued on the same template, as the template files do', async () => {
    const queue = new CvOperationQueueService();
    const { tool, templatesService } = build(queue);
    let finishFileWrite!: () => void;
    const fileWrite = queue.queueOperation(
      `template:${templateId}`,
      'variables.json',
      () => new Promise<void>((resolve) => (finishFileWrite = resolve)),
    );

    const styles = tool.invoke(input);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(templatesService.setTemplateStyles).not.toHaveBeenCalled();

    finishFileWrite();
    await fileWrite;
    const result = await styles;

    expect(templatesService.setTemplateStyles).toHaveBeenCalledWith(
      templateId,
      'user-1',
      ['modern'],
    );
    expect(result).toContain('Successfully set styles');
  });

  it('does not wait for a write queued on another template', async () => {
    const queue = new CvOperationQueueService();
    const { tool, templatesService } = build(queue);
    void queue.queueOperation(
      'template:another-id',
      'variables.json',
      () => new Promise<void>(() => undefined),
    );

    await tool.invoke(input);

    expect(templatesService.setTemplateStyles).toHaveBeenCalledTimes(1);
  });

  it('still writes when no queue was given', async () => {
    const { tool, templatesService } = build();

    await tool.invoke(input);

    expect(templatesService.setTemplateStyles).toHaveBeenCalledTimes(1);
  });

  it('schedules no thumbnail or check: style tags do not change the look', async () => {
    const { tool, thumbnails } = build();

    await tool.invoke(input);

    expect(
      thumbnails.scheduleTemplateThumbnailGeneration,
    ).not.toHaveBeenCalled();
  });
});
