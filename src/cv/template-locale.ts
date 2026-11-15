import { SITE_LANGUAGES, type SiteLanguage } from '../users/site-languages';
import { localizedPreviewOf } from './template-thumbnail.store';

/** A site language, or English for anything else (no value, a language the site is not in). */
export function siteLocale(value: unknown): SiteLanguage {
  return SITE_LANGUAGES.find((language) => language === value) ?? 'en';
}

/** A locale's entry of a JSON object keyed by locale (`{ "es": ... }`); undefined when there is none. */
export function translationOf(translations: unknown, locale: string): unknown {
  return translations !== null &&
    typeof translations === 'object' &&
    !Array.isArray(translations) &&
    Object.hasOwn(translations, locale)
    ? (translations as Record<string, unknown>)[locale]
    : undefined;
}

/** The description in the locale (`description_translations[locale]`); the English one when it has none. */
export function localizedDescription(
  description: string | null,
  translations: unknown,
  locale: string,
): string | null {
  const text =
    locale === 'en' ? undefined : translationOf(translations, locale);
  return typeof text === 'string' && text.trim() !== '' ? text : description;
}

/**
 * The template as the locale shows it: the description in that language and
 * its own card and page images, each falling back to the English one. The
 * template itself is not changed.
 */
export function withLocale<
  T extends {
    description: string | null;
    preview_image_url: string | null;
    preview_pages: unknown;
    description_translations?: unknown;
    localized_previews?: unknown;
  },
>(template: T, locale?: string): T {
  const language = siteLocale(locale);
  if (language === 'en') return template;
  const preview = localizedPreviewOf(template.localized_previews, language);
  return {
    ...template,
    description: localizedDescription(
      template.description,
      template.description_translations,
      language,
    ),
    preview_image_url: preview.card ?? template.preview_image_url,
    preview_pages:
      preview.pages.length > 0 ? preview.pages : template.preview_pages,
  };
}
