import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  STORAGE_SERVICE,
  type StorageService,
} from '../storage/storage.service.interface';
import type { SiteLanguage } from '../users/site-languages';
import {
  PUBLIC_TEMPLATE_IMAGE_PREFIX,
  PUBLIC_TEMPLATES_MAX_LIMIT,
  type PublicTemplateDto,
  type PublicTemplatesResponseDto,
} from './dto/public-template.dto';
import { localizedDescription, siteLocale } from './template-locale';
import {
  localizedPreviewOf,
  pageKeysOf,
  TEMPLATE_PAGE_IMAGE_COUNT,
} from './template-thumbnail.store';
import { TemplatesService } from './templates.service';

/**
 * The files the public image route serves, per template: `card.webp`,
 * `page-1.webp`, and the same with a locale before the extension
 * (`card.es.webp`) for the images of another language.
 */
const IMAGE_FILE = new RegExp(
  `^(card|page-([1-${TEMPLATE_PAGE_IMAGE_COUNT}]))(?:\\.([a-z]{2}))?\\.webp$`,
);

/** Templates a visitor may see: Curri's own (a seed key), public, with a card image. */
const PUBLIC_TEMPLATE_WHERE: Prisma.TemplateWhereInput = {
  is_public: true,
  seed_key: { not: null },
  preview_image_url: { not: null },
};

/** The shape of a seed key: what the seeds use, checked before the database is asked. */
const SEED_KEY = /^[a-z0-9-]{1,80}$/;

/** Only fields safe to show are selected. */
const PUBLIC_TEMPLATE_SELECT = {
  id: true,
  seed_key: true,
  name: true,
  description: true,
  description_translations: true,
  has_photo_spot: true,
  preview_pages: true,
  localized_previews: true,
  styleRelations: {
    select: { style: { select: { name: true } } },
    orderBy: [{ style: { sort_order: 'asc' } }, { style: { name: 'asc' } }],
  },
} satisfies Prisma.TemplateSelect;

type PublicTemplateRow = Prisma.TemplateGetPayload<{
  select: typeof PUBLIC_TEMPLATE_SELECT;
}>;

/**
 * A row as the DTO, or nothing for a row without a seed key. Images get stable
 * paths. In a locale other than English the description is the translated one
 * and the card and the pages are that locale's images, each the English one
 * where the locale has none.
 */
function toPublicTemplate(
  row: PublicTemplateRow,
  locale: SiteLanguage,
): PublicTemplateDto[] {
  if (!row.seed_key) {
    return [];
  }
  const path = (file: string) =>
    `${PUBLIC_TEMPLATE_IMAGE_PREFIX}/${row.seed_key}/${file}`;
  const own =
    locale === 'en'
      ? { card: null, pages: [] }
      : localizedPreviewOf(row.localized_previews, locale);
  const pages =
    own.pages.length > 0 ? own.pages : pageKeysOf(row.preview_pages);
  const suffix = own.pages.length > 0 ? `.${locale}` : '';
  return [
    {
      id: row.id,
      key: row.seed_key,
      name: row.name,
      description: localizedDescription(
        row.description,
        row.description_translations,
        locale,
      ),
      styles: row.styleRelations.map((r) => r.style.name),
      has_photo_spot: row.has_photo_spot,
      card: path(own.card ? `card.${locale}.webp` : 'card.webp'),
      pages: pages
        .slice(0, TEMPLATE_PAGE_IMAGE_COUNT)
        .map((_, index) => path(`page-${index + 1}${suffix}.webp`)),
    },
  ];
}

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

  /**
   * The newest public templates, `limit` of them (24 at most) after skipping
   * `offset`, and how many qualify in all. The order is total, so pages are
   * stable. With a site `locale`, the descriptions and images of that
   * language (English where a template has none).
   */
  async list(
    limit?: number,
    offset?: number,
    locale?: string,
  ): Promise<PublicTemplatesResponseDto> {
    const take = Math.min(
      Math.max(limit ?? PUBLIC_TEMPLATES_MAX_LIMIT, 1),
      PUBLIC_TEMPLATES_MAX_LIMIT,
    );
    const [rows, total] = await Promise.all([
      this.prisma.template.findMany({
        where: PUBLIC_TEMPLATE_WHERE,
        orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
        skip: Math.max(offset ?? 0, 0),
        take,
        select: PUBLIC_TEMPLATE_SELECT,
      }),
      this.prisma.template.count({ where: PUBLIC_TEMPLATE_WHERE }),
    ]);

    const language = siteLocale(locale);
    return {
      data: rows.flatMap((row) => toPublicTemplate(row, language)),
      total,
    };
  }

  /**
   * One public template by its seed key. Throws NotFoundException for a key
   * of another shape (without reading the database) or a template that is
   * not public with a seed key and a card image.
   */
  async findOne(key: string, locale?: string): Promise<PublicTemplateDto> {
    if (!SEED_KEY.test(key)) {
      throw new NotFoundException('No such template');
    }
    const row = await this.prisma.template.findFirst({
      where: { ...PUBLIC_TEMPLATE_WHERE, seed_key: key },
      select: PUBLIC_TEMPLATE_SELECT,
    });
    const [template] = row ? toPublicTemplate(row, siteLocale(locale)) : [];
    if (!template) {
      throw new NotFoundException('No such template');
    }
    return template;
  }

  /**
   * Where a public template's image is: the stored file's cacheable URL (a
   * `/static/...` one is put under `BACKEND_URL`). Throws NotFoundException
   * for another file name, a template that is not public with a seed key, a
   * page (or a locale's image) it has not got, or a stored key that is not
   * the template's own file.
   */
  async imageLocation(key: string, file: string): Promise<string> {
    const match = IMAGE_FILE.exec(file);
    const locale = match?.[3];
    // A locale is a site language other than English, never any two letters
    if (
      !match ||
      (locale !== undefined &&
        (locale === 'en' || siteLocale(locale) !== locale))
    ) {
      throw new NotFoundException('No such template image');
    }
    const isCard = match[1] === 'card';
    const pageIndex = isCard ? 0 : Number(match[2]) - 1;
    const template = await this.prisma.template.findFirst({
      where: { ...PUBLIC_TEMPLATE_WHERE, seed_key: key },
      select: {
        id: true,
        auth0_user_id: true,
        preview_image_url: true,
        preview_pages: true,
        localized_previews: true,
      },
    });
    const own = localizedPreviewOf(
      template?.localized_previews,
      locale ?? 'en',
    );
    const storageKey = locale
      ? isCard
        ? own.card
        : own.pages[pageIndex]
      : isCard
        ? template?.preview_image_url
        : pageKeysOf(template?.preview_pages)[pageIndex];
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
