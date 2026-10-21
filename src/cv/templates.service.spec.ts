import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../database/prisma.service';
import { TemplateRepository } from './repositories/template.repository';
import { TemplatesService } from './templates.service';

const BUCKET = 'https://storage.googleapis.com/b/';
const USER = 'auth0|user-1';
/** Where the thumbnail code puts template t1's preview. */
const OWN = `${BUCKET}thumbnails/auth0_user-1/templates/template-t1.jpg`;
/** A public template's preview: another object in the bucket. */
const FOREIGN = `${BUCKET}thumbnails/public/templates/template-public-1.jpg`;

describe('TemplatesService previews', () => {
  /** The service over mocks; `repositoryOf` gives it another repository. */
  const build = (repositoryOf?: (prisma: object) => unknown) => {
    const prisma = {
      template: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    const repository = {
      deleteTemplate: jest.fn(() => Promise.resolve()),
      findTemplatesForUser: jest.fn(),
    };
    const storage = {
      getPathFromUrl: jest.fn((url: string) => {
        if (!url.startsWith(BUCKET)) {
          throw new Error('Invalid GCS URL format.');
        }
        return url.slice(BUCKET.length);
      }),
      getPublicUrl: jest.fn((key: string) => Promise.resolve(`signed ${key}`)),
      delete: jest.fn(() => Promise.resolve()),
      copy: jest.fn((_from: string, to: string) =>
        Promise.resolve({ path: to, url: `${BUCKET}${to}` }),
      ),
    };
    const logger = {
      log: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };
    const service = new TemplatesService(
      prisma as never,
      (repositoryOf ? repositoryOf(prisma) : repository) as never,
      {} as never,
      logger as never,
      {} as never,
      {} as never,
      storage as never,
      {} as never,
    );
    return { service, prisma, repository, storage, logger };
  };

  /** A template row of USER. */
  const template = (overrides: Record<string, unknown> = {}) => ({
    id: 't1',
    name: 'Mine',
    description: null,
    style_variables: {},
    preview_image_url: OWN,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    auth0_user_id: USER,
    is_public: false,
    ...overrides,
  });

  describe('deleteTemplate', () => {
    it('deletes the preview file of the deleted template', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(template());

      await service.deleteTemplate('t1', USER);

      expect(storage.delete.mock.calls).toEqual([
        ['thumbnails/auth0_user-1/templates/template-t1.jpg'],
      ]);
    });

    it('never deletes a file the preview key points at that is not its own', async () => {
      const { service, prisma, storage, logger } = build();
      prisma.template.findUnique.mockResolvedValue(
        template({ preview_image_url: FOREIGN }),
      );

      await service.deleteTemplate('t1', USER);

      expect(storage.delete).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Not deleting the preview of template t1: not one of its thumbnail files',
      );
    });

    it.each([
      // Names the thumbnail code used before October 29 2025.
      `${BUCKET}thumbnails/auth0|user-1/templates/template-t1.jpg`,
      `${BUCKET}thumbnails/auth0|user-1/template-t1.jpg`,
      `${BUCKET}thumbnails/auth0|user-1/template-t1-1761400000000.jpg`,
    ])('deletes its own preview under the older name %s', async (key) => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(
        template({ preview_image_url: key }),
      );

      await service.deleteTemplate('t1', USER);

      expect(storage.delete).toHaveBeenCalledTimes(1);
    });

    it.each([
      `${BUCKET}thumbnails/auth0_user-1/templates/template-t12.jpg`,
      `${BUCKET}thumbnails/auth0_user-2/templates/template-t1.jpg`,
      `${BUCKET}thumbnails/public/templates/template-t1.jpg`,
      `${BUCKET}thumbnails/auth0_user-1/templates/template-t1.jpg/../../../x.jpg`,
      'https://example.com/thumbnails/auth0_user-1/templates/template-t1.jpg',
    ])('leaves %s alone', async (key) => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(
        template({ preview_image_url: key }),
      );

      await service.deleteTemplate('t1', USER);

      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('deletes the public preview of a template that has no owner', async () => {
      const { service, prisma, storage } = build();
      prisma.template.findUnique.mockResolvedValue(
        template({
          auth0_user_id: null,
          preview_image_url: `${BUCKET}thumbnails/public/templates/template-t1.jpg`,
        }),
      );

      await service.deleteTemplate('t1', USER);

      expect(storage.delete.mock.calls).toEqual([
        ['thumbnails/public/templates/template-t1.jpg'],
      ]);
    });
  });

  describe('getThumbnailSignedUrl', () => {
    it("signs the template's own preview", async () => {
      const { service, prisma } = build();
      prisma.template.findUnique.mockResolvedValue(template());

      await expect(service.getThumbnailSignedUrl('t1')).resolves.toBe(
        `signed ${OWN}`,
      );
    });

    it('signs no file the preview key points at that is not its own', async () => {
      const { service, prisma, storage, logger } = build();
      prisma.template.findUnique.mockResolvedValue(
        template({ preview_image_url: FOREIGN }),
      );

      await expect(service.getThumbnailSignedUrl('t1')).rejects.toThrow(
        NotFoundException,
      );
      expect(storage.getPublicUrl).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Not signing the preview of template t1: not one of its thumbnail files',
      );
    });
  });

  describe('getTemplatesForUser', () => {
    it('signs own previews, and neither signs nor passes on a key that is not', async () => {
      const { service, repository, storage } = build();
      repository.findTemplatesForUser.mockResolvedValue({
        templates: [
          template(),
          template({ id: 't3', preview_image_url: FOREIGN }),
        ],
        total: 2,
      });

      const result = await service.getTemplatesForUser(USER, 1, 10);

      expect(storage.getPublicUrl.mock.calls).toEqual([[OWN]]);
      expect(
        result.data.map(({ preview_image_url, thumbnailUrl }) => ({
          preview_image_url,
          thumbnailUrl,
        })),
      ).toEqual([
        { preview_image_url: OWN, thumbnailUrl: `signed ${OWN}` },
        { preview_image_url: null, thumbnailUrl: undefined },
      ]);
    });
  });

  describe('duplicateTemplate (through the repository)', () => {
    /** The service over the real repository, duplicating `original` as t2. */
    const duplicating = (original: ReturnType<typeof template>) => {
      const built = build(
        (prisma) => new TemplateRepository(prisma as PrismaService),
      );
      const { findUnique, findFirst, create } = built.prisma.template;
      let copy: Record<string, unknown> = {};
      findFirst.mockResolvedValue({ ...original, styleRelations: [] });
      create.mockImplementation(({ data }: { data: object }) => {
        copy = { ...data, id: 't2', auth0_user_id: USER };
        return Promise.resolve(copy);
      });
      findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === original.id ? original : copy),
      );
      return built;
    };

    /** The data the copy was created with. */
    const createdData = (create: jest.Mock) =>
      (create.mock.calls[0] as [{ data: Record<string, unknown> }])[0].data;

    it("creates the copy with no preview, then gives it a copy of the original's own file", async () => {
      const { service, prisma, storage } = duplicating(template());

      await service.duplicateTemplate('t1', USER);

      expect(createdData(prisma.template.create).preview_image_url).toBeNull();
      expect(storage.copy.mock.calls).toEqual([
        [
          'thumbnails/auth0_user-1/templates/template-t1.jpg',
          'thumbnails/auth0_user-1/templates/template-t2.jpg',
        ],
      ]);
      expect(prisma.template.update).toHaveBeenCalledWith({
        where: { id: 't2' },
        data: {
          preview_image_url: `${BUCKET}thumbnails/auth0_user-1/templates/template-t2.jpg`,
        },
      });
    });

    it('copies no file the preview key points at that is not its own, and the copy keeps no key', async () => {
      const { service, prisma, storage } = duplicating(
        template({ preview_image_url: FOREIGN }),
      );

      await service.duplicateTemplate('t1', USER);

      expect(createdData(prisma.template.create).preview_image_url).toBeNull();
      expect(storage.copy).not.toHaveBeenCalled();
      expect(prisma.template.update).not.toHaveBeenCalled();
    });
  });
});
