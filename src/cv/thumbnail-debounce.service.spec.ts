import {
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { failure, success } from '../common/types/result.type';
import { ThumbnailDebounceService } from './thumbnail-debounce.service';

describe('ThumbnailDebounceService', () => {
  const MINUTE = 60 * 1000;
  let generateCvThumbnail: jest.Mock;
  let generateAndUploadThumbnail: jest.Mock;
  let generateAndStorePageImages: jest.Mock;
  let service: ThumbnailDebounceService;

  /** Lets queued promise callbacks run (the queue awaits each generation). */
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

  /** A generation that finishes only when `finish` is called. */
  const pending = () => {
    let finish: () => void = () => undefined;
    const promise = new Promise((resolve) => {
      finish = () => resolve(success('url'));
    });
    return { promise, finish: () => finish() };
  };

  /** The CV ids generated so far, in order. */
  const generatedIds = () =>
    generateCvThumbnail.mock.calls.map(([, cvId]) => cvId as string);

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    generateCvThumbnail = jest.fn().mockResolvedValue(success('url'));
    generateAndUploadThumbnail = jest.fn().mockResolvedValue(undefined);
    generateAndStorePageImages = jest.fn().mockResolvedValue(undefined);
    service = new ThumbnailDebounceService(
      { generateCvThumbnail } as never,
      { generateAndUploadThumbnail } as never,
      { generateAndStorePageImages } as never,
      {
        log: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as never,
    );
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
  });

  it('generates a scheduled CV thumbnail two minutes after the last change', async () => {
    service.scheduleCvThumbnailGeneration('user', 'cv-1');
    jest.advanceTimersByTime(MINUTE);
    service.scheduleCvThumbnailGeneration('user', 'cv-1');
    jest.advanceTimersByTime(2 * MINUTE - 1);
    await flush();
    expect(generateCvThumbnail).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    await flush();
    expect(generateCvThumbnail.mock.calls).toEqual([
      ['user', 'cv-1', { onlyIfNeeded: false }],
    ]);
  });

  it('repairs at once, asking the generation to check first, and only once while queued or running', async () => {
    const first = pending();
    generateCvThumbnail.mockReturnValueOnce(first.promise);

    service.ensureCvThumbnail('user', 'cv-1');
    service.ensureCvThumbnail('user', 'cv-1');
    await flush();
    service.ensureCvThumbnail('user', 'cv-1');
    expect(generateCvThumbnail.mock.calls).toEqual([
      ['user', 'cv-1', { onlyIfNeeded: true }],
    ]);

    first.finish();
    await flush();
    // Done: a later list may ask again.
    service.ensureCvThumbnail('user', 'cv-1');
    await flush();
    expect(generateCvThumbnail).toHaveBeenCalledTimes(2);
  });

  it('leaves a CV alone while its scheduled generation is still waiting', async () => {
    service.scheduleCvThumbnailGeneration('user', 'cv-1');
    service.ensureCvThumbnail('user', 'cv-1');
    await flush();

    expect(generateCvThumbnail).not.toHaveBeenCalled();
  });

  it('runs one generation at a time, changes before repairs', async () => {
    const first = pending();
    generateCvThumbnail.mockReturnValueOnce(first.promise);
    service.ensureCvThumbnail('user', 'repair-1');
    await flush();

    service.ensureCvThumbnail('user', 'repair-2');
    service.scheduleCvThumbnailGeneration('user', 'edited');
    service.scheduleTemplateThumbnailGeneration('template-1');
    jest.advanceTimersByTime(2 * MINUTE);
    await flush();
    expect(generatedIds()).toEqual(['repair-1']);

    first.finish();
    await flush();
    expect(generatedIds()).toEqual(['repair-1', 'edited', 'repair-2']);
    // The template ran between the two, through the same queue.
    expect(generateAndUploadThumbnail).toHaveBeenCalledWith('template-1');
    expect(service.getStatus().queuedCount).toBe(0);
  });

  it('runs the extra step of a template in the same debounced slot, before the thumbnail', async () => {
    const order: string[] = [];
    generateAndUploadThumbnail.mockImplementation(async () => {
      order.push('thumbnail');
    });
    service.scheduleTemplateThumbnailGeneration('template-1', async () => {
      order.push('check');
    });
    service.scheduleTemplateThumbnailGeneration('template-1', async () => {
      order.push('check');
    });
    jest.advanceTimersByTime(2 * MINUTE);
    await flush();

    expect(order).toEqual(['check', 'thumbnail']);
  });

  it('makes the page images of a template right after its card image', async () => {
    const order: string[] = [];
    generateAndUploadThumbnail.mockImplementation(async () => {
      order.push('card');
    });
    generateAndStorePageImages.mockImplementation(async () => {
      order.push('pages');
    });
    service.scheduleTemplateThumbnailGeneration('template-1');
    jest.advanceTimersByTime(2 * MINUTE);
    await flush();

    expect(order).toEqual(['card', 'pages']);
    expect(generateAndStorePageImages).toHaveBeenCalledWith('template-1');
  });

  it('queues the images of a template at once, card then pages, once however often it is asked', async () => {
    const order: string[] = [];
    generateAndUploadThumbnail.mockImplementation(async () => {
      order.push('card');
    });
    generateAndStorePageImages.mockImplementation(async () => {
      order.push('pages');
    });
    const first = pending();
    generateCvThumbnail.mockReturnValueOnce(first.promise);
    service.ensureCvThumbnail('user', 'running');
    await flush();

    service.queueTemplateImages('template-1');
    service.queueTemplateImages('template-1');
    await flush();
    expect(order).toEqual([]);

    first.finish();
    await flush();
    expect(order).toEqual(['card', 'pages']);
    expect(service.getStatus().pendingCount).toBe(0);
  });

  it('moves a CV waiting as a repair ahead when it is edited', async () => {
    const first = pending();
    generateCvThumbnail.mockReturnValueOnce(first.promise);
    service.ensureCvThumbnail('user', 'running');
    await flush();
    service.ensureCvThumbnail('user', 'repair');
    service.ensureCvThumbnail('user', 'both');
    service.scheduleCvThumbnailGeneration('user', 'both');
    jest.advanceTimersByTime(2 * MINUTE);

    first.finish();
    await flush();
    expect(generatedIds()).toEqual(['running', 'both', 'repair']);
    expect(generateCvThumbnail.mock.calls[1]).toEqual([
      'user',
      'both',
      { onlyIfNeeded: false },
    ]);
  });

  it('caps waiting repairs at 500 but never drops a change', async () => {
    const first = pending();
    generateCvThumbnail.mockReturnValueOnce(first.promise);
    service.ensureCvThumbnail('user', 'running');
    await flush();

    for (let i = 0; i < 501; i++) {
      service.ensureCvThumbnail('user', `cv-${i}`);
    }
    service.scheduleCvThumbnailGeneration('user', 'edited');
    jest.advanceTimersByTime(2 * MINUTE);
    expect(service.getStatus().queuedCount).toBe(501);

    first.finish();
    await flush();
    expect(generatedIds()[1]).toBe('edited');
  });

  it('waits 30 minutes before repairing a CV whose repair failed', async () => {
    generateCvThumbnail.mockResolvedValueOnce(
      failure(new InternalServerErrorException('Puppeteer crashed')),
    );
    service.ensureCvThumbnail('user', 'cv-1');
    await flush();

    service.ensureCvThumbnail('user', 'cv-1');
    await flush();
    expect(generateCvThumbnail).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(30 * MINUTE);
    service.ensureCvThumbnail('user', 'cv-1');
    await flush();
    expect(generateCvThumbnail).toHaveBeenCalledTimes(2);
  });

  it('still generates after an edit when a repair failed', async () => {
    generateCvThumbnail.mockResolvedValueOnce(
      failure(new InternalServerErrorException('Puppeteer crashed')),
    );
    service.ensureCvThumbnail('user', 'cv-1');
    await flush();

    service.scheduleCvThumbnailGeneration('user', 'cv-1');
    jest.advanceTimersByTime(2 * MINUTE);
    await flush();
    expect(generateCvThumbnail).toHaveBeenCalledTimes(2);
  });

  it('treats a CV deleted meanwhile as done, not as a failure', async () => {
    generateCvThumbnail.mockResolvedValueOnce(
      failure(new NotFoundException('gone')),
    );
    service.ensureCvThumbnail('user', 'cv-1');
    await flush();

    service.ensureCvThumbnail('user', 'cv-1');
    await flush();
    expect(generateCvThumbnail).toHaveBeenCalledTimes(2);
  });

  it("cancels a CV's scheduled and queued generations", async () => {
    const first = pending();
    generateCvThumbnail.mockReturnValueOnce(first.promise);
    service.ensureCvThumbnail('user', 'running');
    await flush();
    service.ensureCvThumbnail('user', 'queued');
    service.scheduleCvThumbnailGeneration('user', 'scheduled');

    service.cancelPendingGeneration('queued');
    service.cancelPendingGeneration('scheduled');
    jest.advanceTimersByTime(2 * MINUTE);
    first.finish();
    await flush();

    expect(generatedIds()).toEqual(['running']);
  });

  it('queues and starts nothing after shutdown', async () => {
    service.onModuleDestroy();
    service.ensureCvThumbnail('user', 'cv-1');
    await flush();

    expect(generateCvThumbnail).not.toHaveBeenCalled();
  });
});
