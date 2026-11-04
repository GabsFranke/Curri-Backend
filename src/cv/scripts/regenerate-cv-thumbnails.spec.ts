import {
  CvThumbnailTarget,
  regenerateCvThumbnails,
} from './regenerate-cv-thumbnails';

const cv = (id: string): CvThumbnailTarget => ({
  id,
  auth0_user_id: `user-${id}`,
});

/** Pages of two CVs from a fixed list, like a cursor query ordered by id. */
function pagesOf(all: CvThumbnailTarget[]) {
  return jest.fn(async (afterId: string | null) => {
    const start = afterId ? all.findIndex((c) => c.id === afterId) + 1 : 0;
    return all.slice(start, start + 2);
  });
}

describe('regenerateCvThumbnails', () => {
  it('walks every page and counts the CVs it regenerated', async () => {
    const all = ['a', 'b', 'c', 'd', 'e'].map(cv);
    const generate = jest.fn().mockResolvedValue(undefined);
    const listBatch = pagesOf(all);

    const result = await regenerateCvThumbnails({
      listBatch,
      generate,
      concurrency: 2,
      onFailure: jest.fn(),
    });

    expect(result).toEqual({ done: 5, failed: 0 });
    expect(generate.mock.calls.map(([c]) => c.id)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
    ]);
    expect(listBatch.mock.calls.map(([after]) => after)).toEqual([
      null,
      'b',
      'd',
      'e',
    ]);
  });

  it('reports a CV that fails and goes on with the rest', async () => {
    const all = ['a', 'b', 'c'].map(cv);
    const boom = new Error('Chrome crashed');
    const generate = jest.fn(async (target: CvThumbnailTarget) => {
      if (target.id === 'b') {
        throw boom;
      }
    });
    const onFailure = jest.fn();

    const result = await regenerateCvThumbnails({
      listBatch: pagesOf(all),
      generate,
      concurrency: 2,
      onFailure,
    });

    expect(result).toEqual({ done: 2, failed: 1 });
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith(all[1], boom);
  });

  it('renders no more than the concurrency at once', async () => {
    const all = ['a', 'b', 'c', 'd', 'e', 'f'].map(cv);
    let running = 0;
    let peak = 0;
    const generate = jest.fn(async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
    });

    await regenerateCvThumbnails({
      listBatch: pagesOf(all),
      generate,
      concurrency: 2,
      onFailure: jest.fn(),
    });

    expect(peak).toBe(2);
    expect(generate).toHaveBeenCalledTimes(6);
  });

  it('does nothing when there are no CVs', async () => {
    const generate = jest.fn();

    const result = await regenerateCvThumbnails({
      listBatch: async () => [],
      generate,
      concurrency: 2,
      onFailure: jest.fn(),
    });

    expect(result).toEqual({ done: 0, failed: 0 });
    expect(generate).not.toHaveBeenCalled();
  });
});
