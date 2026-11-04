import { TemplateCheckService } from './template-check.service';
import type { TemplateCheckReport } from './template-check.service';

const report: TemplateCheckReport = {
  passed: true,
  fields: [],
  photo: 'none',
  missing: [],
  overflowPx: 0,
  scripts: 0,
  emptyCvRenders: true,
  deleteTargets: { total: 0, invalid: [] },
};

function setup() {
  const prisma = { $executeRaw: jest.fn().mockResolvedValue(1) };
  const service = new TemplateCheckService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const checkTemplate = jest.spyOn(service, 'checkTemplate');
  const warn = jest
    .spyOn(
      (service as unknown as { logger: { warn: () => void } }).logger,
      'warn',
    )
    .mockImplementation(() => undefined);
  return { service, prisma, checkTemplate, warn };
}

describe('TemplateCheckService.checkAndStore', () => {
  it('saves the report and the time on the template without touching updated_at', async () => {
    const { service, prisma, checkTemplate } = setup();
    checkTemplate.mockResolvedValue(report);

    await service.checkAndStore('tpl-1');

    expect(checkTemplate).toHaveBeenCalledWith('tpl-1');
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    const [strings, json, id] = prisma.$executeRaw.mock.calls[0];
    const sql = (strings as string[]).join('?');
    expect(sql).toContain('"check_report"');
    expect(sql).toContain('"checked_at" = now()');
    expect(sql).not.toContain('updated_at');
    expect(JSON.parse(json as string)).toEqual(report);
    expect(id).toBe('tpl-1');
  });

  it('leaves the old result and does not throw when the check fails to run', async () => {
    const { service, prisma, checkTemplate, warn } = setup();
    checkTemplate.mockRejectedValue(new Error('Chrome crashed'));

    await expect(service.checkAndStore('tpl-1')).resolves.toBeUndefined();

    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Chrome crashed'),
    );
  });

  it('does not throw when saving fails', async () => {
    const { service, prisma, checkTemplate, warn } = setup();
    checkTemplate.mockResolvedValue(report);
    prisma.$executeRaw.mockRejectedValue(new Error('db down'));

    await expect(service.checkAndStore('tpl-1')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
  });
});
