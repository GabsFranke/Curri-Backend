import { CurriResourcesService } from './curri-resources.service';

describe('CurriResourcesService', () => {
  const service = new CurriResourcesService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  it('builds the template and uploads backends', () => {
    const template = service.templateBackend({ userId: 'u' });
    const uploads = service.uploadsBackend({ userId: 'u', sessionId: 's' });

    for (const backend of [template, uploads]) {
      for (const method of [
        'ls',
        'read',
        'readRaw',
        'write',
        'edit',
        'glob',
        'grep',
      ]) {
        expect(
          typeof (backend as unknown as Record<string, unknown>)[method],
        ).toBe('function');
      }
    }
  });

  it('builds the analyze_job tool', () => {
    expect(service.analyzeJobTool({ userId: 'u' }).name).toBe('analyze_job');
  });
});
