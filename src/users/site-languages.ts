/** The languages the site is translated into; the user's `preferences.language` is one of these. */
export const SITE_LANGUAGES = ['en', 'es', 'pt', 'fr', 'de', 'it'] as const;

export type SiteLanguage = (typeof SITE_LANGUAGES)[number];
