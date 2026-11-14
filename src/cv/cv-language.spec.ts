import {
  CV_LANGUAGE_PATTERN,
  cvDateLocale,
  cvWord,
  defaultSectionTitles,
  isCvWordKey,
} from './cv-language';

const SECTIONS = [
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
];

describe('cv-language', () => {
  it('accepts two lowercase letters and nothing else', () => {
    expect(CV_LANGUAGE_PATTERN.test('es')).toBe(true);
    for (const value of ['', 'e', 'ES', 'eng', 'e1', 'es ']) {
      expect(CV_LANGUAGE_PATTERN.test(value)).toBe(false);
    }
  });

  describe('defaultSectionTitles', () => {
    it('has a title for each of the 11 sections in every language', () => {
      for (const language of ['en', 'es', 'pt', 'fr', 'de', 'it']) {
        const titles = defaultSectionTitles(language);
        expect(Object.keys(titles)).toEqual(SECTIONS);
        for (const key of SECTIONS) {
          expect(titles[key as keyof typeof titles]?.title).toBeTruthy();
        }
      }
    });

    it('gives the English defaults of before', () => {
      expect(defaultSectionTitles('en')).toEqual({
        about_me: { title: 'About Me' },
        summary: { title: 'Summary' },
        experience: { title: 'Experience' },
        education: { title: 'Education' },
        projects: { title: 'Projects' },
        skills: { title: 'Skills' },
        certifications: { title: 'Certifications' },
        awards: { title: 'Awards' },
        publications: { title: 'Publications' },
        volunteer_experience: { title: 'Volunteer Experience' },
        languages: { title: 'Languages' },
      });
    });

    it('gives Spanish titles for es', () => {
      expect(defaultSectionTitles('es')).toMatchObject({
        about_me: { title: 'Sobre mí' },
        summary: { title: 'Perfil' },
        volunteer_experience: { title: 'Voluntariado' },
      });
    });

    it.each([[undefined], [null], [''], ['ja'], ['constructor']])(
      'falls back to English for %p',
      (language) => {
        expect(defaultSectionTitles(language)).toEqual(
          defaultSectionTitles('en'),
        );
      },
    );
  });

  describe('cvWord', () => {
    it('gives the word of the language', () => {
      expect(cvWord('de', 'to')).toBe('bis');
      expect(cvWord('fr', 'present')).toBe("Aujourd'hui");
      expect(cvWord('it', 'contact')).toBe('Contatti');
    });

    it.each([[undefined], [null], ['ja'], ['__proto__']])(
      'falls back to English for %p',
      (language) => {
        expect(cvWord(language, 'present')).toBe('Present');
        expect(cvWord(language, 'to')).toBe('to');
      },
    );
  });

  it('knows the keys of the words', () => {
    expect(['to', 'present', 'contact'].every(isCvWordKey)).toBe(true);
    expect(isCvWordKey('nope')).toBe(false);
    expect(isCvWordKey(undefined)).toBe(false);
  });

  describe('cvDateLocale', () => {
    it('is the language when the runtime has dates for it', () => {
      expect(cvDateLocale('es')).toBe('es');
    });

    it.each([[undefined], [null], [''], ['en'], ['xx']])(
      'is null for %p',
      (language) => {
        expect(cvDateLocale(language)).toBeNull();
      },
    );
  });
});
