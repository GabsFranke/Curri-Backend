export interface CvThumbnailTarget {
  id: string;
  auth0_user_id: string;
}

export interface RegenerateCvThumbnailsOptions {
  /** The next page of CVs after the given id (null for the first page), in id order. */
  listBatch: (afterId: string | null) => Promise<CvThumbnailTarget[]>;
  /** Regenerates one CV's thumbnail; throws when it failed. */
  generate: (cv: CvThumbnailTarget) => Promise<void>;
  /** CVs rendered at the same time; each one needs a Chrome page. */
  concurrency: number;
  onFailure: (cv: CvThumbnailTarget, error: unknown) => void;
}

/**
 * Regenerates the thumbnail of every CV that listBatch returns, a page at a
 * time. A CV that fails is reported and skipped; the rest still run.
 */
export async function regenerateCvThumbnails(
  options: RegenerateCvThumbnailsOptions,
): Promise<{ done: number; failed: number }> {
  const { listBatch, generate, concurrency, onFailure } = options;
  let done = 0;
  let failed = 0;
  let afterId: string | null = null;

  for (;;) {
    const batch = await listBatch(afterId);
    if (batch.length === 0) {
      break;
    }
    afterId = batch[batch.length - 1].id;

    for (let i = 0; i < batch.length; i += concurrency) {
      await Promise.all(
        batch.slice(i, i + concurrency).map(async (cv) => {
          try {
            await generate(cv);
            done++;
          } catch (error) {
            failed++;
            onFailure(cv, error);
          }
        }),
      );
    }
  }

  return { done, failed };
}
