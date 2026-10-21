import { ThumbnailCleanupService } from './thumbnail-cleanup.service';

describe('ThumbnailCleanupService.findOrphanedThumbnails', () => {
  const BUCKET = 'https://storage.googleapis.com/b/';
  const DAY = 24 * 60 * 60 * 1000;

  it('keeps template and CV thumbnails, and CV files generated in the last day', async () => {
    const now = Date.now();
    const templateFile = `${BUCKET}thumbnails/public/templates/template-1.jpg`;
    const cvFile = `${BUCKET}thumbnails/user_1/cvs/cv-a-${(now - 3 * DAY).toString(36)}.webp`;
    const oldJpeg = `${BUCKET}thumbnails/user_1/cvs/cv-b.jpg`;
    const justUploaded = `${BUCKET}thumbnails/user_1/cvs/cv-c-${(now - 60 * 1000).toString(36)}.webp`;
    const replaced = `${BUCKET}thumbnails/user_1/cvs/cv-a-${(now - 9 * DAY).toString(36)}.webp`;

    const service = new ThumbnailCleanupService(
      {
        template: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ preview_image_url: templateFile }]),
        },
        cvMetadata: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ thumbnail_storage_location_key: cvFile }]),
        },
      } as never,
      {
        listFiles: jest
          .fn()
          .mockResolvedValue([
            templateFile,
            cvFile,
            oldJpeg,
            justUploaded,
            replaced,
          ]),
      } as never,
      {
        log: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as never,
    );

    expect(await service.findOrphanedThumbnails()).toEqual([oldJpeg, replaced]);
  });
});
