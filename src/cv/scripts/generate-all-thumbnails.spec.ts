import { NestFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../database/prisma.service';
import { MatchQueueSweeper } from '../../jobs/dashboard/runs/match-queue.sweeper';
import { TaskManagementService } from '../../task-management/task-management.service';
import { TaskEventLogService } from '../../task-management/task-event-log.service';
import { CvFacetBackfillService } from '../cv-facet-backfill.service';
import { CvService } from '../cv.service';
import { ScheduledCleanupService } from '../scheduled-cleanup.service';
import { TemplatePreviewService } from '../template-preview.service';
import { TEMPLATE_IMAGE_QUEUE } from '../template-thumbnail.store';
import { TemplatesService } from '../templates.service';
import { ThumbnailDebounceService } from '../thumbnail-debounce.service';
import {
  runThumbnailScript,
  ThumbnailScriptModule,
} from './generate-all-thumbnails';

type ModuleClass = new (...args: never[]) => unknown;

/** Every provider name of a module and of the modules it imports, at any depth. */
async function providerNames(
  mod: ModuleClass,
  seen = new Set<ModuleClass>(),
): Promise<string[]> {
  if (seen.has(mod)) return [];
  seen.add(mod);
  const providers: unknown[] = Reflect.getMetadata('providers', mod) ?? [];
  const imports: unknown[] = Reflect.getMetadata('imports', mod) ?? [];
  const names = providers.map((p) =>
    typeof p === 'function'
      ? p.name
      : String((p as { provide: unknown }).provide),
  );
  for (const imported of imports) {
    // forRoot() gives a (possibly async) dynamic module that holds its class in .module
    const resolved = await imported;
    const cls = (
      typeof resolved === 'function'
        ? resolved
        : (resolved as { module: ModuleClass }).module
    ) as ModuleClass;
    names.push(cls.name, ...(await providerNames(cls, seen)));
  }
  return names;
}

describe('ThumbnailScriptModule', () => {
  it('starts nothing that touches agent tasks, queues or schedules', async () => {
    const names = await providerNames(ThumbnailScriptModule);

    // These run work on boot or on a timer, and would change production data
    for (const forbidden of [
      TaskManagementService,
      TaskEventLogService,
      MatchQueueSweeper,
      ScheduledCleanupService,
      CvFacetBackfillService,
    ]) {
      expect(names).not.toContain(forbidden.name);
    }
    // Neither app module may be pulled in, directly or through an import
    for (const moduleName of ['AppModule', 'CvModule', 'AgentModule']) {
      expect(names).not.toContain(moduleName);
    }
    // It still has what the script calls
    expect(names).toEqual(
      expect.arrayContaining([
        'CvService',
        'TemplatesService',
        'PrismaService',
      ]),
    );
  });
});

describe('ThumbnailScriptModule, compiled', () => {
  it('resolves every dependency of the templates service, the image queue included', async () => {
    const compiled = await Test.createTestingModule({
      imports: [ThumbnailScriptModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    expect(compiled.get(TemplatesService)).toBeInstanceOf(TemplatesService);
    expect(compiled.get(TEMPLATE_IMAGE_QUEUE)).toBe(
      compiled.get(ThumbnailDebounceService),
    );
    await compiled.close();
  });
});

describe('runThumbnailScript', () => {
  const originalArgv = process.argv;
  let bootedWith: unknown;
  const findTemplates = jest.fn();
  const findCvs = jest.fn();
  const generateTemplate = jest.fn();
  const generateCv = jest.fn();
  const generatePages = jest.fn();

  beforeEach(() => {
    generatePages.mockReset();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    findTemplates.mockReset();
    findCvs.mockReset();
    generateTemplate.mockReset();
    generateCv.mockReset();
    jest
      .spyOn(NestFactory, 'createApplicationContext')
      .mockImplementation((module: unknown) => {
        bootedWith = module;
        const fakes = new Map<unknown, unknown>([
          [
            PrismaService,
            {
              template: { findMany: findTemplates },
              cvMetadata: { findMany: findCvs },
            },
          ],
          [TemplatesService, { generateAndUploadThumbnail: generateTemplate }],
          [
            TemplatePreviewService,
            { generateAndStorePageImages: generatePages },
          ],
          [CvService, { generateCvThumbnail: generateCv }],
        ]);
        return Promise.resolve({
          get: (token: unknown) => fakes.get(token),
          close: () => Promise.resolve(),
        }) as never;
      });
  });

  afterEach(() => {
    process.argv = originalArgv;
    jest.restoreAllMocks();
  });

  const run = (...args: string[]) => {
    process.argv = ['node', 'script', ...args];
    return runThumbnailScript();
  };

  it('boots the small module, never AppModule, in both modes', async () => {
    findTemplates.mockResolvedValue([]);
    findCvs.mockResolvedValue([]);

    await run();
    expect(bootedWith).toBe(ThumbnailScriptModule);
    bootedWith = undefined;
    await run('--cvs');
    expect(bootedWith).toBe(ThumbnailScriptModule);
  });

  it('exits 1 when a template thumbnail fails', async () => {
    findTemplates.mockResolvedValue([
      { id: 't1', name: 'One', preview_image_url: null },
    ]);
    generateTemplate.mockRejectedValue(new Error('no chrome'));

    expect(await run()).toBe(1);
  });

  it('exits 0 when every template already has a thumbnail', async () => {
    findTemplates.mockResolvedValue([
      { id: 't1', name: 'One', preview_image_url: 'k', preview_pages: ['p'] },
    ]);

    expect(await run()).toBe(0);
    expect(generateTemplate).not.toHaveBeenCalled();
  });

  it('skips a template with a card and page images, and prints no line for it', async () => {
    findTemplates.mockResolvedValue([
      { id: 't1', name: 'One', preview_image_url: 'k', preview_pages: ['p'] },
    ]);

    await run();

    expect(generateTemplate).not.toHaveBeenCalled();
    expect(generatePages).not.toHaveBeenCalled();
    const printed = (console.log as jest.Mock).mock.calls.flat().join('\n');
    expect(printed).not.toContain('Skipping');
    expect(printed).toContain('Skipped (already exists): 1');
  });

  it('draws a template that has a card but no page images (a seed whose design changed)', async () => {
    findTemplates.mockResolvedValue([
      { id: 't1', name: 'One', preview_image_url: 'k', preview_pages: null },
    ]);

    expect(await run()).toBe(0);
    expect(generateTemplate).toHaveBeenCalledWith('t1');
    expect(generatePages).toHaveBeenCalledWith('t1');
  });

  it('exits 1 when a CV thumbnail fails', async () => {
    findCvs
      .mockResolvedValueOnce([{ id: 'c1', auth0_user_id: 'u1' }])
      .mockResolvedValue([]);
    generateCv.mockResolvedValue({ success: false, error: new Error('boom') });

    expect(await run('--cvs')).toBe(1);
  });

  it('exits 0 when every CV thumbnail was regenerated', async () => {
    findCvs
      .mockResolvedValueOnce([{ id: 'c1', auth0_user_id: 'u1' }])
      .mockResolvedValue([]);
    generateCv.mockResolvedValue({ success: true });

    expect(await run('--cvs')).toBe(0);
  });

  it('warns when the template seed key matches no CV', async () => {
    findCvs.mockResolvedValue([]);

    expect(await run('--cvs', '--template-seed-key', 'typo')).toBe(0);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('seed key "typo"'),
    );
  });
});
