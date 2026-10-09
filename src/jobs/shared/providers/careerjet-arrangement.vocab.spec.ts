import { titlePlaces } from '../countries/title-places.util';
import {
  ARRANGEMENT_VOCABULARY,
  arrangementVocabulary,
  foldText,
} from './careerjet-arrangement.vocab';
import {
  CAREERJET_LOCALES,
  careerjetArrangement,
  careerjetRemoteReach,
} from './careerjet.provider';

type Arrangement = 'hybrid' | 'remote' | 'onsite';

/**
 * Per language: [title, excerpt, expected]. At least a remote, a hybrid and
 * an on-site case, and a negation or a word that must not count.
 */
const CASES: Record<string, Array<[string, string, Arrangement]>> = {
  de: [
    ['Softwareentwickler (m/w/d) 100% Remote', '', 'remote'],
    [
      'Java Entwickler',
      'Arbeiten Sie vollständig remote aus dem Homeoffice',
      'remote',
    ],
    ['Backend Entwickler', 'Homeoffice möglich, 2 Tage im Büro', 'hybrid'],
    ['Frontend Developer (Hybrid)', '', 'hybrid'],
    [
      'Softwareentwickler vor Ort in München',
      'Gelegentlich Homeoffice',
      'onsite',
    ],
    ['Entwickler', 'Leider kein Homeoffice', 'onsite'],
    ['Entwickler', 'Mobiles Arbeiten', 'remote'],
    // Real de_DE titles and excerpts (live smoke, 2026-10-09).
    [
      'Software Developer (m/w/d)',
      'Wir suchen Dich als Software Developer (m/w/d) Bremen - Vollzeit Bis zu 50% Homeoffice',
      'hybrid',
    ],
    [
      'Embedded Software Developer (w/m/d) - Vor Ort am Hauptsitz in Weilheim mit optionaler Hybridregelung',
      '',
      'hybrid',
    ],
    [
      'Software-Entwickler (m/w/d) - Java Fullstack Developer',
      'Komm in unser Team als: Java Fullstack Developer, Homeoffice',
      'remote',
    ],
    ['Softwareentwickler (m/w/d)', '100% Homeoffice', 'remote'],
  ],
  fr: [
    ['Développeur Java - Télétravail complet', '', 'remote'],
    [
      'Développeur',
      'Télétravail partiel possible (2 jours par semaine)',
      'hybrid',
    ],
    ['Développeur full stack - hybride', '', 'hybrid'],
    ['Développeur', 'Poste en présentiel à Paris', 'onsite'],
    ['Développeur', 'Pas de télétravail', 'onsite'],
  ],
  it: [
    ['Sviluppatore Java da remoto', '', 'remote'],
    ['Sviluppatore', 'Modalità ibrida: 3 giorni in sede', 'hybrid'],
    ['Sviluppatore Java', 'Lavoro in sede a Milano', 'onsite'],
    ['Sviluppatore', 'Senza smart working', 'onsite'],
  ],
  nl: [
    ['Java ontwikkelaar', 'Volledig remote werken', 'remote'],
    ['Developer - thuiswerken', '', 'remote'],
    ['Ontwikkelaar', 'Hybride werken: 2 dagen thuiswerken', 'hybrid'],
    ['Ontwikkelaar', 'Je werkt op kantoor in Utrecht', 'onsite'],
    ['Ontwikkelaar', 'Geen thuiswerken mogelijk', 'onsite'],
  ],
  pl: [
    ['Programista Java - praca zdalna', '', 'remote'],
    ['Developer', 'Oferujemy pracę zdalną', 'remote'],
    ['Programista', 'Praca hybrydowa (2 dni w biurze)', 'hybrid'],
    ['Programista Java', 'Praca stacjonarna w biurze w Warszawie', 'onsite'],
    ['Programista', 'Oferta bez pracy zdalnej', 'onsite'],
  ],
  sv: [
    ['Systemutvecklare, distans', '', 'remote'],
    ['Utvecklare', 'Arbeta på distans från hela Sverige', 'remote'],
    ['Utvecklare', 'Hybridarbete, två dagar på kontoret', 'hybrid'],
    ['Utvecklare', 'Arbetet sker på plats i Göteborg', 'onsite'],
    ['Utvecklare', 'Ej distansarbete', 'onsite'],
  ],
  da: [
    ['Softwareudvikler', 'Fuldt fjernarbejde', 'remote'],
    [
      'Udvikler',
      'Hybrid arbejdsplads med mulighed for hjemmearbejde',
      'hybrid',
    ],
    ['Udvikler', 'Arbejdet foregår på kontoret i København', 'onsite'],
    ['Udvikler', 'Ingen hjemmearbejde', 'onsite'],
  ],
  no: [
    ['Utvikler', 'Fullt hjemmekontor', 'remote'],
    ['Utvikler', 'Delvis hjemmekontor', 'hybrid'],
    ['Utvikler', 'Jobben utføres på kontoret i Oslo', 'onsite'],
    ['Utvikler', 'Ikke hjemmekontor', 'onsite'],
  ],
  fi: [
    ['Ohjelmistokehittäjä, etätyö', '', 'remote'],
    ['Kehittäjä', 'Hybridimalli: osittain etänä', 'hybrid'],
    ['Kehittäjä', 'Työ tehdään toimistolla Helsingissä', 'onsite'],
    ['Kehittäjä', 'Ei etätyötä', 'onsite'],
  ],
  cs: [
    ['Programátor Java - práce z domova', '', 'remote'],
    ['Vývojář', '100% home office', 'remote'],
    ['Vývojář', 'Hybridní režim práce', 'hybrid'],
    ['Vývojář', 'Práce na pracovišti v Praze', 'onsite'],
    ['Vývojář', 'Bez home office', 'onsite'],
  ],
  sk: [
    ['Programátor', 'Práca z domu', 'remote'],
    ['Programátor', 'Hybridná forma práce', 'hybrid'],
    ['Programátor', 'Práca na pracovisku v Bratislave', 'onsite'],
    ['Programátor', 'Bez home office', 'onsite'],
  ],
  hu: [
    ['Java fejlesztő', 'Teljes távmunka', 'remote'],
    ['Fejlesztő', 'Hibrid munkavégzés', 'hybrid'],
    ['Fejlesztő', 'Irodai munkavégzés Budapesten', 'onsite'],
    ['Fejlesztő', 'Nincs home office', 'onsite'],
  ],
  ru: [
    ['Java разработчик (удалённо)', '', 'remote'],
    ['Разработчик удаленно', '', 'remote'],
    ['Разработчик', 'Гибридный формат работы', 'hybrid'],
    ['Разработчик', 'Работа в офисе в Москве', 'onsite'],
    ['Разработчик', 'Работа не удалённо', 'onsite'],
  ],
  uk: [
    ['Java розробник, віддалено', '', 'remote'],
    ['Розробник', 'Гібридний формат', 'hybrid'],
    ['Розробник', 'Робота в офісі у Києві', 'onsite'],
    ['Розробник', 'Не віддалено', 'onsite'],
  ],
  tr: [
    ['Java Geliştirici (Uzaktan)', '', 'remote'],
    ['Yazılım Geliştirici', 'Hibrit çalışma modeli', 'hybrid'],
    ['Yazılım Geliştirici', 'Ofisten çalışma, İstanbul', 'onsite'],
    ['Yazılım Geliştirici', 'Uzaktan çalışma yok', 'onsite'],
  ],
  vi: [
    ['Lập trình viên Java (làm việc từ xa)', '', 'remote'],
    ['Lập trình viên', 'Làm việc kết hợp (hybrid)', 'hybrid'],
    ['Lập trình viên', 'Làm việc tại văn phòng Hà Nội', 'onsite'],
    ['Lập trình viên', 'Không làm việc từ xa', 'onsite'],
  ],
  ja: [
    ['Javaエンジニア（フルリモート）', '', 'remote'],
    ['エンジニア', '出社不要・在宅勤務', 'remote'],
    ['エンジニア', 'リモート併用（週2日出社）', 'hybrid'],
    ['エンジニア', '原則出社', 'onsite'],
    ['エンジニア', 'リモート不可', 'onsite'],
  ],
  ko: [
    ['백엔드 개발자 (재택근무)', '', 'remote'],
    ['개발자', '하이브리드 근무', 'hybrid'],
    ['개발자', '사무실 근무 (서울)', 'onsite'],
    ['개발자', '재택 불가', 'onsite'],
  ],
  zh: [
    ['Java开发工程师（远程办公）', '', 'remote'],
    ['开发工程师', '不坐班，远程', 'remote'],
    ['开发工程师', '混合办公模式', 'hybrid'],
    ['开发工程师', '需要坐班', 'onsite'],
    ['开发工程师', '非远程岗位', 'onsite'],
  ],
};

describe('Careerjet arrangement vocabulary', () => {
  it('covers every language of the Careerjet sites', () => {
    const languages = new Set(
      Object.values(CAREERJET_LOCALES).map((locale) => locale.split('_')[0]),
    );

    for (const language of languages) {
      expect(ARRANGEMENT_VOCABULARY[language]).toBeDefined();
    }
    for (const language of Object.keys(CASES)) {
      expect(languages.has(language)).toBe(true);
    }
  });

  describe.each(Object.entries(CASES))('%s', (language, cases) => {
    it.each(cases)('reads %p with %p as %s', (title, excerpt, expected) => {
      expect(careerjetArrangement(title, excerpt, language)).toBe(expected);
    });

    it('has a remote, a hybrid and an on-site case', () => {
      const kinds = new Set(cases.map(([, , expected]) => expected));
      expect(kinds).toEqual(new Set(['remote', 'hybrid', 'onsite']));
    });
  });

  it('always applies English next to the site language', () => {
    expect(
      careerjetArrangement('Senior Developer (Fully Remote)', '', 'de'),
    ).toBe('remote');
    expect(
      careerjetArrangement('Developer', 'This is not a remote position', 'fr'),
    ).toBe('onsite');
  });

  it('keeps the other languages out of a site', () => {
    // German "Homeoffice" means nothing on a French site.
    expect(careerjetArrangement('Développeur', 'Homeoffice', 'fr')).toBe(
      'onsite',
    );
  });

  it('folds case, accents and the dotless i', () => {
    expect(foldText('  ÇALIŞMA  Télétravail\n ')).toBe('calisma teletravail');
    expect(arrangementVocabulary('de')).toBe(arrangementVocabulary('DE'));
  });
});

describe('Careerjet title places in the site language', () => {
  it.each([
    ['de', 'Softwareentwickler Remote - Deutschland', ['DE']],
    ['de', 'Remote (Österreich)', ['AT']],
    ['fr', 'Développeur en télétravail - Allemagne', ['DE']],
    ['it', 'Sviluppatore da remoto - Germania', ['DE']],
    ['pl', 'Programista zdalnie - Niemcy', ['DE']],
    ['ru', 'Разработчик удалённо, Германия', ['DE']],
    ['ja', 'エンジニア リモート・ドイツ', ['DE']],
    ['zh', '远程-美国', ['US']],
    [
      'de',
      'Entwickler Remote - Lateinamerika',
      expect.arrayContaining(['AR', 'BR']),
    ],
  ])('%s: reads %p', (language, title, codes) => {
    expect(titlePlaces(title, language).codes).toEqual(codes);
  });

  it.each([
    ['fr', 'Développeur télétravail sauf France'],
    ['fr', 'Développeur - Nouveau-Mexique (télétravail)'],
    ['de', 'Entwickler Remote, nicht Deutschland'],
  ])('%s: names no country in %p', (language, title) => {
    expect(titlePlaces(title, language).codes).toEqual([]);
  });

  it('reads site-language names only for that site', () => {
    expect(titlePlaces('Remote - Deutschland').codes).toEqual([]);
  });

  it('restricts a remote German job to the country its title names, or opens it worldwide', () => {
    expect(
      careerjetRemoteReach(
        'Softwareentwickler Remote - Österreich',
        'DE',
        'de',
      ),
    ).toEqual({
      remoteScope: 'restricted',
      locationRestrictions: ['AT'],
      location: 'Remote: Austria',
    });
    expect(
      careerjetRemoteReach('Entwickler (Homeoffice, weltweit)', 'DE', 'de'),
    ).toMatchObject({ remoteScope: 'worldwide' });
    expect(careerjetRemoteReach('Entwickler (Homeoffice)', 'DE', 'de')).toEqual(
      {
        remoteScope: 'restricted',
        locationRestrictions: ['DE'],
        location: 'Remote: Germany',
      },
    );
  });
});
