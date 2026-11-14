import type { SectionMetadataRecord } from '../agent/schemas/cv-preview-content.schema';

/** A language code is two lowercase letters (ISO 639-1), such as en or es. */
export const CV_LANGUAGE_PATTERN = /^[a-z]{2}$/;

export type CvWordKey = 'to' | 'present' | 'contact';

type CvWords = Record<CvWordKey, string>;

/** In order: about_me, summary, experience, education, projects, skills, certifications, awards, publications, volunteer_experience, languages. */
const SECTION_KEYS = [
  'about_me',
  'summary',
  'experience',
  'education',
  'projects',
  'skills',
  'certifications',
  'awards',
  'publications',
  'volunteer_experience',
  'languages',
] as const;

interface LanguageWords {
  words: CvWords;
  titles: readonly string[];
}

const ENGLISH: LanguageWords = {
  words: { to: 'to', present: 'Present', contact: 'Contact' },
  titles: [
    'About Me',
    'Summary',
    'Experience',
    'Education',
    'Projects',
    'Skills',
    'Certifications',
    'Awards',
    'Publications',
    'Volunteer Experience',
    'Languages',
  ],
};

const LANGUAGES: Record<string, LanguageWords> = {
  en: ENGLISH,
  es: {
    words: { to: 'a', present: 'Actualidad', contact: 'Contacto' },
    titles: [
      'Sobre mí',
      'Perfil',
      'Experiencia',
      'Formación',
      'Proyectos',
      'Habilidades',
      'Certificaciones',
      'Premios',
      'Publicaciones',
      'Voluntariado',
      'Idiomas',
    ],
  },
  pt: {
    words: { to: 'a', present: 'Atual', contact: 'Contato' },
    titles: [
      'Sobre mim',
      'Resumo',
      'Experiência',
      'Formação',
      'Projetos',
      'Habilidades',
      'Certificações',
      'Prêmios',
      'Publicações',
      'Voluntariado',
      'Idiomas',
    ],
  },
  fr: {
    words: { to: 'à', present: "Aujourd'hui", contact: 'Contact' },
    titles: [
      'À propos',
      'Profil',
      'Expérience',
      'Formation',
      'Projets',
      'Compétences',
      'Certifications',
      'Distinctions',
      'Publications',
      'Bénévolat',
      'Langues',
    ],
  },
  de: {
    words: { to: 'bis', present: 'Heute', contact: 'Kontakt' },
    titles: [
      'Über mich',
      'Profil',
      'Berufserfahrung',
      'Ausbildung',
      'Projekte',
      'Kenntnisse',
      'Zertifikate',
      'Auszeichnungen',
      'Publikationen',
      'Ehrenamt',
      'Sprachen',
    ],
  },
  it: {
    words: { to: 'a', present: 'Oggi', contact: 'Contatti' },
    titles: [
      'Chi sono',
      'Profilo',
      'Esperienza',
      'Istruzione',
      'Progetti',
      'Competenze',
      'Certificazioni',
      'Premi',
      'Pubblicazioni',
      'Volontariato',
      'Lingue',
    ],
  },
};

// Own keys only, so a code such as "constructor" never reaches Object.prototype
const wordsFor = (language?: string | null): LanguageWords =>
  language && Object.hasOwn(LANGUAGES, language)
    ? LANGUAGES[language]
    : ENGLISH;

/** One of the words a template prints, in the CV's language (English when it has none). */
export function cvWord(
  language: string | null | undefined,
  key: CvWordKey,
): string {
  return wordsFor(language).words[key];
}

/** Whether a template's {{cvText "key"}} names a word cvWord has. */
export function isCvWordKey(key: unknown): key is CvWordKey {
  return key === 'to' || key === 'present' || key === 'contact';
}

/** The default title of every section, in the CV's language (English when it has none). */
export function defaultSectionTitles(
  language?: string | null,
): SectionMetadataRecord {
  const { titles } = wordsFor(language);
  return Object.fromEntries(
    SECTION_KEYS.map((key, i) => [key, { title: titles[i] }]),
  );
}

/**
 * The locale to print dates in, or null to keep the English format: for no
 * language, English, and a code the runtime has no dates for.
 */
export function cvDateLocale(language?: string | null): string | null {
  if (!language || language === 'en') return null;
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([language]).length > 0
      ? language
      : null;
  } catch {
    return null;
  }
}
