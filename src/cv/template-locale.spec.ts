import {
  localizedDescription,
  siteLocale,
  translationOf,
  withLocale,
} from './template-locale';

describe('siteLocale', () => {
  it.each(['en', 'es', 'pt', 'fr', 'de', 'it'])('keeps %s', (locale) => {
    expect(siteLocale(locale)).toBe(locale);
  });

  it.each([undefined, null, '', 'xx', 'ES', 'es-AR', 3, '__proto__'])(
    'is English for %j',
    (value) => {
      expect(siteLocale(value)).toBe('en');
    },
  );
});

describe('translationOf', () => {
  it('reads an own key of an object, nothing else', () => {
    expect(translationOf({ es: 'hola' }, 'es')).toBe('hola');
    expect(translationOf({ es: 'hola' }, 'fr')).toBeUndefined();
    expect(translationOf({ es: 'hola' }, 'constructor')).toBeUndefined();
    for (const value of [null, undefined, 'es', 3, ['es']]) {
      expect(translationOf(value, 'es')).toBeUndefined();
    }
  });
});

describe('localizedDescription', () => {
  const translations = { es: 'Limpio', fr: '  ', de: 7 };

  it('is the translation of the locale', () => {
    expect(localizedDescription('Clean', translations, 'es')).toBe('Limpio');
  });

  it('is the English for English, a missing, blank or non-text translation and no translations at all', () => {
    for (const locale of ['en', 'pt', 'fr', 'de']) {
      expect(localizedDescription('Clean', translations, locale)).toBe('Clean');
    }
    expect(localizedDescription('Clean', null, 'es')).toBe('Clean');
    expect(localizedDescription(null, translations, 'pt')).toBeNull();
  });
});

describe('withLocale', () => {
  const template = {
    id: 't1',
    description: 'Clean',
    preview_image_url: 'card',
    preview_pages: ['p1', 'p2'],
    description_translations: { es: 'Limpio' },
    localized_previews: { es: { card: 'card-es', pages: ['p1-es'] } },
  };

  it('shows the locale description and its own images', () => {
    expect(withLocale(template, 'es')).toMatchObject({
      id: 't1',
      description: 'Limpio',
      preview_image_url: 'card-es',
      preview_pages: ['p1-es'],
    });
  });

  it('is the template itself for English, no locale and an unknown one', () => {
    for (const locale of [undefined, 'en', 'xx']) {
      expect(withLocale(template, locale)).toBe(template);
    }
  });

  it('falls back to the English images one by one', () => {
    const cardOnly = withLocale(
      { ...template, localized_previews: { es: { card: 'card-es' } } },
      'es',
    );
    expect(cardOnly.preview_image_url).toBe('card-es');
    expect(cardOnly.preview_pages).toEqual(['p1', 'p2']);

    const none = withLocale(
      { ...template, localized_previews: null, description_translations: null },
      'es',
    );
    expect(none).toMatchObject({
      description: 'Clean',
      preview_image_url: 'card',
      preview_pages: ['p1', 'p2'],
    });
  });

  it('does not change the template', () => {
    const before = JSON.stringify(template);
    withLocale(template, 'es');
    expect(JSON.stringify(template)).toBe(before);
  });
});
