import { InternalServerErrorException } from '@nestjs/common';
import { failure, success } from '../common/types/result.type';
import { ThumbnailDebounceService } from './thumbnail-debounce.service';

describe('ThumbnailDebounceService', () => {
  const MINUTE = 60 * 1000;
  let generateCvThumbnail: jest.Mock;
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

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    generateCvThumbnail = jest.fn().mockResolvedValue(success('url'));
    service = new ThumbnailDebounceService(
      { generateCvThumbnail } as never,
      { generateAndUploadThumbnail: jest.fn() } as never,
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
    expect(generateCvThumbnail).toHaveBeenCalledTimes(1);
    expect(generateCvThumbnail).toHaveBeenCalledWith('user', 'cv-1');
  });

  it('generates an ensured thumbnail at once, and only once while it is queued or running', async () => {
    const first = pending();
    generateCvThumbnail.mockReturnValueOnce(first.promise);

    service.ensureCvThumbnail('user', 'cv-1');
    service.ensureCvThumbnail('user', 'cv-1');
    await flush();
    service.ensureCvThumbnail('user', 'cv-1');
    expect(generateCvThumbnail).toHaveBeenCalledTimes(1);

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

  it('runs one generation at a time, in order', async () => {
    const first = pending();
    generateCvThumbnail.mockReturnValueOnce(first.promise);

    service.ensureCvThumbnail('user', 'cv-1');
    service.ensureCvThumbnail('user', 'cv-2');
    await flush();
    expect(generateCvThumbnail.mock.calls).toEqual([['user', 'cv-1']]);

    first.finish();
    await flush();
    expect(generateCvThumbnail.mock.calls).toEqual([
      ['user', 'cv-1'],
      ['user', 'cv-2'],
    ]);
    expect(service.getStatus().queuedCount).toBe(0);
  });

  it('waits 30 minutes before ensuring a CV whose ensured thumbnail failed', async () => {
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

  it('still generates after an edit when an ensured thumbnail failed', async () => {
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

  it('drops new generations once 500 are waiting', async () => {
    const first = pending();
    generateCvThumbnail.mockReturnValueOnce(first.promise);
    service.ensureCvThumbnail('user', 'running');
    await flush();

    for (let i = 0; i < 501; i++) {
      service.ensureCvThumbnail('user', `cv-${i}`);
    }
    expect(service.getStatus().queuedCount).toBe(500);

    first.finish();
    await flush();
  });
});
