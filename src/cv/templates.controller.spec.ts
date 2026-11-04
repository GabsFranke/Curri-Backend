import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { TemplatesController } from './templates.controller';
import { TemplatesService } from './templates.service';

const OWNER = 'auth0|owner';
const OTHER = 'auth0|other';
const TEMPLATE = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';

const requestOf = (userId: string) =>
  ({ user: { auth0_user_id: userId } }) as AuthenticatedRequest;

describe('TemplatesController access', () => {
  /** The real controller over the real service, with Prisma and the rest mocked. */
  const build = (row: Record<string, unknown> | null) => {
    const prisma = {
      template: {
        findUnique: jest.fn(() =>
          Promise.resolve(row ? { ...fullRow, ...row } : null),
        ),
      },
      cvMetadata: { findFirst: jest.fn(() => Promise.resolve(null)) },
    };
    const composition = {
      composeTemplate: jest.fn(() =>
        Promise.resolve({
          html: '<div></div>',
          css: '',
          variables: {},
          metadata: { emptySections: [], undefinedVariables: [] },
        }),
      ),
    };
    const storage = {
      getPathFromUrl: jest.fn((url: string) => url),
      getPublicUrl: jest.fn((key: string) => Promise.resolve(`signed ${key}`)),
    };
    const logger = {
      log: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };
    const service = new TemplatesService(
      prisma as never,
      {} as never,
      {} as never,
      logger as never,
      {} as never,
      {} as never,
      storage as never,
      composition as never,
    );
    const generate = jest
      .spyOn(service, 'generateAndUploadThumbnail')
      .mockResolvedValue(undefined);
    const controller = new TemplatesController(service, logger as never);
    return { controller, prisma, composition, storage, generate };
  };

  const fullRow = {
    id: TEMPLATE,
    name: 'Private',
    description: null,
    style_variables: {},
    preview_image_url: `thumbnails/auth0_owner/templates/template-${TEMPLATE}.jpg`,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    styleRelations: [],
  };
  const privateOfOwner = { auth0_user_id: OWNER, is_public: false };
  const publicOfOwner = { auth0_user_id: OWNER, is_public: true };

  describe('GET :templateId', () => {
    it('refuses a second user a private template', async () => {
      const { controller } = build(privateOfOwner);

      await expect(
        controller.getTemplateById(TEMPLATE, requestOf(OTHER)),
      ).rejects.toThrow(ForbiddenException);
    });

    it('gives the owner a private template', async () => {
      const { controller } = build(privateOfOwner);

      await expect(
        controller.getTemplateById(TEMPLATE, requestOf(OWNER)),
      ).resolves.toMatchObject({ id: TEMPLATE });
    });

    it('gives any user a public template', async () => {
      const { controller } = build(publicOfOwner);

      await expect(
        controller.getTemplateById(TEMPLATE, requestOf(OTHER)),
      ).resolves.toMatchObject({ id: TEMPLATE });
    });

    it('gives a user a private template one of their CVs uses', async () => {
      const { controller, prisma } = build(privateOfOwner);
      (prisma.cvMetadata.findFirst as jest.Mock).mockResolvedValue({
        id: 'cv-1',
      });

      await expect(
        controller.getTemplateById(TEMPLATE, requestOf(OTHER)),
      ).resolves.toMatchObject({ id: TEMPLATE });
    });

    it('is a not found for a template that does not exist', async () => {
      const { controller } = build(null);

      await expect(
        controller.getTemplateById(TEMPLATE, requestOf(OTHER)),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('GET :templateId/compose', () => {
    it('refuses a second user a private template and composes nothing', async () => {
      const { controller, composition } = build(privateOfOwner);

      await expect(
        controller.composeTemplate(TEMPLATE, requestOf(OTHER)),
      ).rejects.toThrow(ForbiddenException);
      expect(composition.composeTemplate).not.toHaveBeenCalled();
    });

    it.each([
      ['the owner of a private template', privateOfOwner, OWNER],
      ['any user of a public template', publicOfOwner, OTHER],
    ])('composes for %s', async (_name, row, userId) => {
      const { controller } = build(row);

      await expect(
        controller.composeTemplate(TEMPLATE, requestOf(userId)),
      ).resolves.toMatchObject({ html: '<div></div>' });
    });

    it('composes for a user whose CV uses the private template', async () => {
      const { controller, prisma } = build(privateOfOwner);
      (prisma.cvMetadata.findFirst as jest.Mock).mockResolvedValue({
        id: 'cv-1',
      });

      await expect(
        controller.composeTemplate(TEMPLATE, requestOf(OTHER)),
      ).resolves.toMatchObject({ html: '<div></div>' });
    });
  });

  describe('GET :templateId/thumbnail-url', () => {
    it('refuses a second user a private template and signs nothing', async () => {
      const { controller, storage } = build(privateOfOwner);

      await expect(
        controller.getThumbnailUrl(TEMPLATE, requestOf(OTHER)),
      ).rejects.toThrow(ForbiddenException);
      expect(storage.getPublicUrl).not.toHaveBeenCalled();
    });

    it.each([
      ['the owner of a private template', privateOfOwner, OWNER],
      ['any user of a public template', publicOfOwner, OTHER],
    ])('signs the thumbnail for %s', async (_name, row, userId) => {
      const { controller } = build(row);

      await expect(
        controller.getThumbnailUrl(TEMPLATE, requestOf(userId)),
      ).resolves.toEqual({ url: expect.stringContaining('signed') });
    });

    it('signs the thumbnail for a user whose CV uses the private template', async () => {
      const { controller, prisma } = build(privateOfOwner);
      (prisma.cvMetadata.findFirst as jest.Mock).mockResolvedValue({
        id: 'cv-1',
      });

      await expect(
        controller.getThumbnailUrl(TEMPLATE, requestOf(OTHER)),
      ).resolves.toEqual({ url: expect.stringContaining('signed') });
    });
  });

  describe('POST :templateId/generate-thumbnail', () => {
    it.each([
      ['private', privateOfOwner],
      ['public', publicOfOwner],
    ])('refuses a non-owner of a %s template', async (_name, row) => {
      const { controller, generate } = build(row);

      await expect(
        controller.generateThumbnail(TEMPLATE, requestOf(OTHER)),
      ).rejects.toThrow(ForbiddenException);
      expect(generate).not.toHaveBeenCalled();
    });

    it('generates for the owner', async () => {
      const { controller, generate } = build(privateOfOwner);

      await expect(
        controller.generateThumbnail(TEMPLATE, requestOf(OWNER)),
      ).resolves.toEqual({
        message: 'Thumbnail generated successfully',
        templateId: TEMPLATE,
      });
      expect(generate).toHaveBeenCalledWith(TEMPLATE);
    });
  });
});
