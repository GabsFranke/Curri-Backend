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

  it('keeps the page images a template points to, and template files generated in the last day', async () => {
    const now = Date.now();
    const folder = `${BUCKET}thumbnails/public/templates`;
    const card = `${folder}/template-t1-${(now - 3 * DAY).toString(36)}.webp`;
    const page1 = `${folder}/template-t1-${(now - 3 * DAY).toString(36)}-p1.webp`;
    const page2 = `${folder}/template-t1-${(now - 3 * DAY).toString(36)}-p2.webp`;
    const justUploaded = `${folder}/template-t2-${(now - 60 * 1000).toString(36)}-p1.webp`;
    const replacedPage = `${folder}/template-t1-${(now - 9 * DAY).toString(36)}-p1.webp`;

    const service = new ThumbnailCleanupService(
      {
        template: {
          findMany: jest.fn().mockResolvedValue([
            { preview_image_url: card, preview_pages: [page1, page2] },
            { preview_image_url: null, preview_pages: null },
          ]),
        },
        cvMetadata: { findMany: jest.fn().mockResolvedValue([]) },
      } as never,
      {
        listFiles: jest
          .fn()
          .mockResolvedValue([card, page1, page2, justUploaded, replacedPage]),
      } as never,
      {
        log: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as never,
    );

    expect(await service.findOrphanedThumbnails()).toEqual([replacedPage]);
  });

  it('keeps the card and page images of other locales that a template points to', async () => {
    const now = Date.now();
    const folder = `${BUCKET}thumbnails/public/templates`;
    const time = (now - 3 * DAY).toString(36);
    const card = `${folder}/template-t1-${time}.webp`;
    const cardEs = `${folder}/template-t1-${time}-es.webp`;
    const pageEs = `${folder}/template-t1-${time}-es-p1.webp`;
    const replacedEs = `${folder}/template-t1-${(now - 9 * DAY).toString(36)}-es.webp`;

    const service = new ThumbnailCleanupService(
      {
        template: {
          findMany: jest.fn().mockResolvedValue([
            {
              preview_image_url: card,
              preview_pages: null,
              localized_previews: { es: { card: cardEs, pages: [pageEs] } },
            },
          ]),
        },
        cvMetadata: { findMany: jest.fn().mockResolvedValue([]) },
      } as never,
      {
        listFiles: jest
          .fn()
          .mockResolvedValue([card, cardEs, pageEs, replacedEs]),
      } as never,
      {
        log: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as never,
    );

    expect(await service.findOrphanedThumbnails()).toEqual([replacedEs]);
  });

  it('finds the old page images of a template the seed emptied (a card, preview_pages null) once they are a day old', async () => {
    const now = Date.now();
    const folder = `${BUCKET}thumbnails/public/templates`;
    const card = `${folder}/template-t1-${(now - 3 * DAY).toString(36)}.webp`;
    const oldPage1 = `${folder}/template-t1-${(now - 3 * DAY).toString(36)}-p1.webp`;
    const oldPage2 = `${folder}/template-t1-${(now - 3 * DAY).toString(36)}-p2.webp`;
    const youngPage = `${folder}/template-t1-${(now - 60 * 1000).toString(36)}-p1.webp`;

    const service = new ThumbnailCleanupService(
      {
        template: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              { preview_image_url: card, preview_pages: null },
            ]),
        },
        cvMetadata: { findMany: jest.fn().mockResolvedValue([]) },
      } as never,
      {
        listFiles: jest
          .fn()
          .mockResolvedValue([card, oldPage1, oldPage2, youngPage]),
      } as never,
      {
        log: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as never,
    );

    expect(await service.findOrphanedThumbnails()).toEqual([
      oldPage1,
      oldPage2,
    ]);
  });
});
