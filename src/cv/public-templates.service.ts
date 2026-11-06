import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  STORAGE_SERVICE,
  type StorageService,
} from '../storage/storage.service.interface';
import {
  PUBLIC_TEMPLATE_IMAGE_PREFIX,
  PUBLIC_TEMPLATES_MAX_LIMIT,
  type PublicTemplateDto,
  type PublicTemplatesResponseDto,
} from './dto/public-template.dto';
import {
  pageKeysOf,
  TEMPLATE_PAGE_IMAGE_COUNT,
} from './template-thumbnail.store';
import { TemplatesService } from './templates.service';

/** The files the public image route serves, per template. */
const CARD_FILE = 'card.webp';
const PAGE_FILE = new RegExp(
  `^page-([1-${TEMPLATE_PAGE_IMAGE_COUNT}])\\.webp$`,
);

/** Templates a visitor may see: Curri's own (a seed key), public, with a card image. */
const PUBLIC_TEMPLATE_WHERE: Prisma.TemplateWhereInput = {
  is_public: true,
  seed_key: { not: null },
  preview_image_url: { not: null },
};

/**
 * What the public templates section reads. Only fields safe to show are
 * selected, and images are reached through stable paths, never signed URLs.
 */
@Injectable()
export class PublicTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly templates: TemplatesService,
    private readonly config: ConfigService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
  ) {}

  /** The newest public templates, `limit` of them (24 at most), and how many qualify. */
  async list(limit?: number): Promise<PublicTemplatesResponseDto> {
    const take = Math.min(
      Math.max(limit ?? PUBLIC_TEMPLATES_MAX_LIMIT, 1),
      PUBLIC_TEMPLATES_MAX_LIMIT,
    );
    const [rows, total] = await Promise.all([
      this.prisma.template.findMany({
        where: PUBLIC_TEMPLATE_WHERE,
        orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
        take,
        select: {
          id: true,
          seed_key: true,
          name: true,
          description: true,
          has_photo_spot: true,
          preview_pages: true,
          styleRelations: {
            select: { style: { select: { name: true } } },
            orderBy: [
              { style: { sort_order: 'asc' } },
              { style: { name: 'asc' } },
            ],
          },
        },
      }),
      this.prisma.template.count({ where: PUBLIC_TEMPLATE_WHERE }),
    ]);

    const data = rows.flatMap((row): PublicTemplateDto[] => {
      if (!row.seed_key) {
        return [];
      }
      const path = (file: string) =>
        `${PUBLIC_TEMPLATE_IMAGE_PREFIX}/${row.seed_key}/${file}`;
      return [
        {
          id: row.id,
          key: row.seed_key,
          name: row.name,
          description: row.description,
          styles: row.styleRelations.map((r) => r.style.name),
          has_photo_spot: row.has_photo_spot,
          card: path(CARD_FILE),
          pages: pageKeysOf(row.preview_pages)
            .slice(0, TEMPLATE_PAGE_IMAGE_COUNT)
            .map((_, index) => path(`page-${index + 1}.webp`)),
        },
      ];
    });
    return { data, total };
  }

  /**
   * Where a public template's image is: the stored file's cacheable URL (a
   * `/static/...` one is put under `BACKEND_URL`). Throws NotFoundException
   * for another file name, a template that is not public with a seed key, a
   * page it has not got, or a stored key that is not the template's own file.
   */
  async imageLocation(key: string, file: string): Promise<string> {
    const pageNumber = PAGE_FILE.exec(file)?.[1];
    if (file !== CARD_FILE && pageNumber === undefined) {
      throw new NotFoundException('No such template image');
    }
    const template = await this.prisma.template.findFirst({
      where: { ...PUBLIC_TEMPLATE_WHERE, seed_key: key },
      select: {
        id: true,
        auth0_user_id: true,
        preview_image_url: true,
        preview_pages: true,
      },
    });
    const storageKey =
      file === CARD_FILE
        ? template?.preview_image_url
        : pageKeysOf(template?.preview_pages)[Number(pageNumber) - 1];
    if (
      !template ||
      !storageKey ||
      !this.templates.isOwnThumbnailKey(template, storageKey)
    ) {
      throw new NotFoundException('No such template image');
    }
    const url = await this.storage.getCacheableUrl(storageKey);
    if (!url.startsWith('/')) {
      return url;
    }
    const backendUrl = this.config
      .get<string>('BACKEND_URL', 'http://localhost:3001')
      .replace(/\/+$/, '');
    return `${backendUrl}${url}`;
  }
}
