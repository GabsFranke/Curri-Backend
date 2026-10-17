/**
 * How each language of the Careerjet sites states where a job is done, for
 * `careerjetArrangement` and `careerjetRemoteReach`.
 *
 * Every entry is matched against folded text ({@link foldText}: lowercase,
 * accents removed). A string entry is a phrase written naturally (it is
 * folded the same way); `*` in it stands for any letters (word endings:
 * "etätyö*"). A RegExp entry is a pattern source over folded text, for the
 * cases a phrase cannot say (exclusions, digits).
 *
 * In spaced scripts an entry matches whole words only; in Chinese,
 * Japanese and Korean (no spaces between words) it matches anywhere.
 * Remote words are work nouns ("télétravail", "uzaktan çalışma",
 * "在宅勤務", "远程办公"), never a bare "remote" or "at a distance" that
 * also names technology ("remote access", "điều khiển từ xa", "在宅介護").
 */
export interface ArrangementVocabulary {
  /**
   * Fully remote work, stated so strongly that an office mention does not
   * make it on-site ("フルリモート、月1回出社あり").
   */
  fullRemote: VocabEntry[];
  /** Remote work. */
  remote: VocabEntry[];
  /** Remote some of the time: read as hybrid ("Homeoffice möglich"). */
  partialRemote: VocabEntry[];
  /** Hybrid work stated as such (never "hybrid cloud": see TECH_AFTER). */
  hybrid: VocabEntry[];
  /** On-site work stated as such; checked before (plain) remote. */
  onSite: VocabEntry[];
  /**
   * Remote open to anyone (title only): "worldwide", "work from anywhere".
   */
  worldwide: VocabEntry[];
  /** "Remote" as its own word, in a title only ("Developer - Remote"). */
  titleMarker: VocabEntry[];
  /**
   * Spaced scripts: words that negate a phrase within the two words after
   * them ("kein Homeoffice", "pas de télétravail", "bez pracy zdalnej").
   */
  negations: string[];
  /** Unspaced scripts: text right before a phrase that negates it ("不坐班"). */
  negationsBefore?: string[];
  /**
   * Text after a phrase that negates it: in spaced scripts within the next
   * four words ("Homeoffice ist leider nicht möglich", "uzaktan çalışma
   * yok"), in unspaced ones right after it ("リモート不可", "재택 불가").
   */
  negationsAfter?: string[];
  /**
   * Spaced scripts: the word for "day(s)" (a pattern source over folded
   * text). A remote phrase with "1 to 4 days" near it is part-time remote,
   * read as hybrid ("Télétravail : 2 jours", "smart working 2 giorni").
   */
  dayWords?: string;
  /** Chinese, Japanese, Korean: match anywhere, not whole words. */
  unspaced?: boolean;
}

type VocabEntry = string | RegExp;

/** Lowercase, accents removed, dotless i read as i, whitespace collapsed. */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Exclusions of technical "remote" ("remote sensing", "remote teams"). */
const NOT_REMOTE_WORK =
  '(?! (?:sensing|sensors?|teams?|monitoring|controls?|access|desktop))';

/**
 * Words around a hybrid word that make it technology, in every language:
 * "Hybrid Cloud", "cloud hybride", "cloud ibrido", "hybride Apps",
 * "applications hybrides", "Hybridfahrzeug" is a word of its own.
 */
const TECH_BEFORE = [
  'cloud',
  'nube',
  'nuvem',
  'nuage',
  'apps?',
  'applications?',
  'aplicaciones',
  'aplicativos',
  'applicazioni',
  'solutions?',
  'soluciones',
];
const TECH_AFTER = [
  'cloud\\p{L}*',
  'nube',
  'nuvem',
  'apps?',
  'app\\p{L}*',
  'applications?',
  'aplicaciones',
  'aplicativos',
  'applicazioni',
  'mobile',
  'it',
  'infra\\p{L}*',
  'integration',
  'fahrzeug\\p{L}*',
  'antrieb\\p{L}*',
  'motor\\p{L}*',
  'vehicles?',
  'cars?',
];
/** The same for unspaced scripts (folded): "ハイブリッドクラウド", "混合云". */
const TECH_AFTER_UNSPACED = [
  'クラウド',
  'アプリ',
  '車',
  '클라우드',
  '앱',
  '云',
  '雲',
];

/**
 * The vocabulary of each language of {@link CAREERJET_LOCALES}. English,
 * Spanish and Portuguese keep the rules the provider shipped with.
 */
export const ARRANGEMENT_VOCABULARY: Readonly<
  Record<string, ArrangementVocabulary>
> = {
  en: {
    fullRemote: [
      /full[ -]?remote/,
      'fully remote',
      /100 ?% ?remote/,
      /work from home full[ -]?time/,
    ],
    remote: [/remote (?:position|role|job)/, 'work from anywhere'],
    partialRemote: [],
    hybrid: [/hybrid(?! (?:cloud|apps?|mobile))/],
    onSite: [],
    worldwide: [
      'worldwide',
      'anywhere in the world',
      /global(?:ly)? remote/,
      /anywhere(?! in(?![\p{L}\p{N}]))/u,
    ],
    titleMarker: [new RegExp(`remote${NOT_REMOTE_WORK}`)],
    negations: ['no', 'not', 'non', 'without'],
    dayWords: 'days?',
  },
  es: {
    fullRemote: [/100 ?% ?remot[oae]/],
    remote: ['trabajo remoto', 'modalidad remota', 'teletrabajo'],
    partialRemote: [],
    hybrid: [/(?<!nube )hibrid[oa]/],
    onSite: ['presencial'],
    worldwide: ['cualquier parte del mundo', 'cualquier lugar del mundo'],
    titleMarker: [/remot[oa]/],
    negations: ['no', 'sin'],
    negationsAfter: ['no disponible', 'no es posible', 'no posible'],
    dayWords: 'dias?',
  },
  pt: {
    fullRemote: [/100 ?% ?remot[oa]/],
    remote: ['trabalho remoto', 'teletrabalho'],
    partialRemote: [],
    hybrid: [/hibrid[oa]/],
    onSite: ['presencial'],
    worldwide: ['qualquer lugar do mundo'],
    titleMarker: [/remot[oa]/],
    negations: ['nao', 'sem'],
    negationsAfter: ['não disponível', 'não é possível', 'não possível'],
    dayWords: 'dias?',
  },
  de: {
    fullRemote: [
      '100% remote',
      'vollständig remote',
      'komplett remote',
      /100 ?% (?:homeoffice|home-office|home office|mobiles arbeiten)/,
    ],
    remote: [
      'homeoffice',
      'home-office',
      'home office',
      'mobiles arbeiten',
      'remote-arbeit',
      'fernarbeit',
    ],
    partialRemote: [
      'homeoffice möglich',
      'home-office möglich',
      'home office möglich',
      'mobiles arbeiten möglich',
      'teilweise homeoffice',
      'teilweise remote',
      /\d+ tage? (?:homeoffice|home-office|remote|mobil)/,
      // "Bis zu 50% Homeoffice": part of the time (100% is remote).
      /[1-9]\d? ?% (?:homeoffice|home-office|home office|remote|mobiles arbeiten)/,
    ],
    hybrid: [
      'hybrid',
      'hybrides arbeiten',
      'hybridregelung',
      'hybridmodell',
      'hybrides modell',
    ],
    onSite: ['vor ort', 'präsenz', 'präsenzpflicht', 'im büro'],
    worldwide: ['weltweit'],
    titleMarker: [],
    negations: ['kein', 'keine', 'keinem', 'nicht', 'ohne'],
    negationsAfter: [
      'nicht möglich',
      'nicht vorgesehen',
      'nicht angeboten',
      'ausgeschlossen',
    ],
    dayWords: 'tag(?:en|e)?',
  },
  fr: {
    fullRemote: [
      'télétravail complet',
      'télétravail total',
      '100% télétravail',
      'full remote',
    ],
    remote: [
      'télétravail',
      'travail à distance',
      'poste à distance',
      'emploi à distance',
    ],
    partialRemote: [
      'télétravail partiel',
      'télétravail possible',
      'télétravail occasionnel',
      'possibilité de télétravail',
      /\d+ jours? de teletravail/,
      /teletravail \d+ jours?/,
    ],
    hybrid: ['hybride'],
    onSite: ['sur site', 'présentiel', 'en présentiel'],
    worldwide: ['partout dans le monde'],
    titleMarker: ['télétravail'],
    negations: ['pas', 'sans', 'aucun', 'aucune', 'non'],
    negationsAfter: [
      'non possible',
      'pas possible',
      'impossible',
      'non autorisé',
      'exclu',
    ],
    dayWords: 'jours?',
  },
  it: {
    fullRemote: [
      'full remote',
      '100% remoto',
      'completamente da remoto',
      'totalmente da remoto',
    ],
    remote: ['da remoto', 'lavoro da remoto', 'smart working', 'telelavoro'],
    partialRemote: [
      'smart working parziale',
      /\d+ giorni? di smart working/,
      'parzialmente da remoto',
    ],
    hybrid: ['ibrido', 'ibrida', 'modalità ibrida'],
    onSite: ['in sede', 'in presenza'],
    worldwide: ['ovunque nel mondo'],
    titleMarker: ['remoto'],
    negations: ['no', 'non', 'senza'],
    negationsAfter: ['non possibile', 'non previsto', 'non disponibile'],
    dayWords: 'giorn[io]',
  },
  nl: {
    fullRemote: ['volledig remote', '100% remote', 'volledig thuiswerken'],
    remote: ['thuiswerken', 'werken op afstand'],
    partialRemote: [
      'deels thuiswerken',
      'gedeeltelijk thuiswerken',
      /\d+ dag(?:en)? thuiswerken/,
      'thuiswerken mogelijk',
    ],
    hybrid: ['hybride', 'hybride werken'],
    onSite: ['op locatie', 'op kantoor'],
    worldwide: ['wereldwijd'],
    titleMarker: [],
    negations: ['geen', 'niet', 'zonder'],
    negationsAfter: ['niet mogelijk'],
    dayWords: 'dag(?:en)?',
  },
  pl: {
    fullRemote: [
      '100% zdalnie',
      'w pełni zdalna',
      'w pełni zdalnie',
      'całkowicie zdalna',
    ],
    remote: ['praca zdalna', 'pracy zdalnej', 'pracę zdalną', 'zdalnie'],
    partialRemote: [
      'częściowo zdalna',
      'częściowo zdalnie',
      'praca hybrydowa',
      'możliwość pracy zdalnej',
      /\d+ dni? zdalnie/,
    ],
    hybrid: ['hybrydowa', 'hybrydowo', 'hybrydowy', 'hybrydowej'],
    onSite: ['stacjonarna', 'stacjonarnie', 'w biurze'],
    worldwide: ['z dowolnego miejsca na świecie'],
    titleMarker: ['zdalna', 'zdalny'],
    negations: ['bez', 'nie'],
    negationsAfter: [
      'niemożliwa',
      'niemożliwe',
      'nie jest możliwa',
      'nie jest możliwe',
      'wykluczona',
    ],
    dayWords: 'dni|dzien',
  },
  sv: {
    fullRemote: ['100% distans', 'helt på distans'],
    remote: ['på distans', 'distansarbete', 'arbeta på distans'],
    partialRemote: ['delvis på distans', 'delvis distans'],
    hybrid: ['hybrid', 'hybridarbete'],
    onSite: ['på plats', 'på kontoret'],
    worldwide: ['var som helst i världen'],
    titleMarker: ['distans'],
    negations: ['inte', 'ej', 'utan', 'ingen'],
    negationsAfter: ['inte möjligt', 'ej möjligt'],
    dayWords: 'dagar|dag',
  },
  da: {
    fullRemote: ['100% remote', 'fuldt fjernarbejde'],
    remote: ['fjernarbejde', 'hjemmearbejde', 'hjemmekontor'],
    partialRemote: ['delvis hjemmearbejde', 'mulighed for hjemmearbejde'],
    hybrid: ['hybrid', 'hybridarbejde'],
    onSite: ['på kontoret', 'på stedet'],
    worldwide: [],
    titleMarker: [],
    negations: ['ikke', 'uden', 'ingen'],
    negationsAfter: ['ikke muligt'],
    dayWords: 'dage|dag',
  },
  no: {
    fullRemote: ['100% remote', 'fullt hjemmekontor'],
    remote: ['fjernarbeid', 'hjemmekontor', 'hjemmearbeid'],
    partialRemote: ['delvis hjemmekontor', 'mulighet for hjemmekontor'],
    hybrid: ['hybrid', 'hybridarbeid'],
    onSite: ['på kontoret', 'på stedet'],
    worldwide: [],
    titleMarker: [],
    negations: ['ikke', 'uten', 'ingen'],
    negationsAfter: ['ikke mulig'],
    dayWords: 'dager|dag',
  },
  fi: {
    fullRemote: ['täysin etänä'],
    remote: ['etätyö*', 'etänä'],
    partialRemote: [
      'osittain etänä',
      'osittainen etätyö',
      'etätyömahdollisuus',
    ],
    hybrid: ['hybridi', 'hybridityö', 'hybridimalli'],
    onSite: ['toimistolla', 'paikan päällä'],
    worldwide: [],
    titleMarker: [],
    negations: ['ei', 'ilman'],
    negationsAfter: ['ei mahdollista'],
    dayWords: 'paivaa|paiva',
  },
  cs: {
    fullRemote: ['100% remote', '100% home office'],
    remote: ['práce z domova', 'home office', 'práce na dálku'],
    partialRemote: [
      'možnost home office',
      'částečný home office',
      'částečně z domova',
    ],
    hybrid: ['hybridní', 'hybridně'],
    onSite: ['na pracovišti', 'v kanceláři'],
    worldwide: [],
    titleMarker: [],
    negations: ['bez', 'ne', 'není'],
    negationsAfter: ['není možný', 'není možná', 'není možné', 'nelze'],
    dayWords: 'dny|dni|den',
  },
  sk: {
    fullRemote: ['100% home office'],
    remote: [
      'práca z domu',
      'práca z domova',
      'home office',
      'práca na diaľku',
    ],
    partialRemote: ['možnosť home office', 'čiastočný home office'],
    hybrid: ['hybridná', 'hybridný', 'hybridne'],
    onSite: ['na pracovisku', 'v kancelárii'],
    worldwide: [],
    titleMarker: [],
    negations: ['bez', 'nie'],
    negationsAfter: ['nie je možný', 'nie je možná', 'nie je možné'],
    dayWords: 'dni|den',
  },
  hu: {
    fullRemote: ['100% remote', '100% home office', 'teljes távmunka'],
    remote: ['távmunka', 'home office', 'otthoni munkavégzés'],
    partialRemote: ['részleges home office', 'részben távmunka'],
    hybrid: ['hibrid'],
    onSite: ['irodai', 'irodában', 'helyszíni'],
    worldwide: [],
    titleMarker: [],
    negations: ['nem', 'nincs', 'nélkül'],
    negationsAfter: ['nem lehetséges', 'nem biztosított'],
    dayWords: 'nap',
  },
  ru: {
    fullRemote: ['полностью удалённо', '100% удалённо', 'полная удалёнка'],
    remote: [
      'удалённо',
      'удалённая работа',
      'удалённый формат',
      'удалёнка',
      'дистанционно',
      'дистанционная работа',
    ],
    partialRemote: ['частично удалённо', 'частично удалённая'],
    hybrid: ['гибрид', 'гибридный', 'гибридная', 'гибридный формат'],
    onSite: ['в офисе', 'офисная работа'],
    worldwide: [],
    titleMarker: ['удалённо'],
    negations: ['не', 'без', 'нет'],
    negationsAfter: ['невозможно', 'не предусмотрена', 'не предусмотрено'],
    dayWords: 'дня|дней|день',
  },
  uk: {
    fullRemote: ['повністю віддалено', '100% віддалено'],
    remote: ['віддалено', 'дистанційно', 'віддалена робота'],
    partialRemote: ['частково віддалено', 'частково дистанційно'],
    hybrid: ['гібрид', 'гібридний', 'гібридна'],
    onSite: ['в офісі', 'в офисі'],
    worldwide: [],
    titleMarker: ['віддалено'],
    negations: ['не', 'без', 'немає'],
    negationsAfter: ['неможливо'],
    dayWords: 'дні|днів|день',
  },
  tr: {
    fullRemote: ['tam uzaktan', '%100 uzaktan', '100% uzaktan'],
    remote: ['uzaktan çalışma', 'evden çalışma'],
    partialRemote: ['kısmen uzaktan'],
    hybrid: ['hibrit', 'hibrit çalışma'],
    onSite: ['ofisten', 'ofisten çalışma', 'ofiste'],
    worldwide: ['dünyanın her yerinden'],
    // "Geliştirici (Uzaktan)", not "Uzaktan Erişim Uzmanı".
    titleMarker: [
      /uzaktan(?! (?:erisim|destek|kontrol|izleme|baglanti|egitim|algilama))/,
    ],
    negations: [],
    negationsAfter: ['yok', 'değil', 'mümkün değil'],
    dayWords: 'gun',
  },
  vi: {
    fullRemote: ['làm việc từ xa hoàn toàn', 'hoàn toàn từ xa'],
    remote: ['làm việc từ xa', 'làm từ xa'],
    partialRemote: ['một phần từ xa'],
    hybrid: ['hybrid', 'làm việc kết hợp', 'mô hình kết hợp'],
    onSite: ['tại văn phòng', 'làm việc tại văn phòng'],
    worldwide: [],
    titleMarker: [],
    negations: ['không'],
    dayWords: 'ngay',
  },
  ja: {
    fullRemote: ['フルリモート', '完全リモート', '完全在宅', '出社不要'],
    remote: [
      'リモートワーク',
      'リモート勤務',
      '在宅勤務',
      'テレワーク',
      /リモート(?:可|ok)/,
      // Not 在宅介護, 在宅医療 (home care, home medicine).
      /在宅(?!介護|医療|看護|ケア|診療|療養|支援|酸素)/,
    ],
    partialRemote: [
      '一部リモート',
      'リモート併用',
      '一部在宅',
      /週\d+日(?:リモ|在宅)/,
    ],
    hybrid: ['ハイブリッド'],
    onSite: ['出社必須', '全日出社', '完全出社', 'フル出社', '常駐'],
    worldwide: [],
    titleMarker: [],
    negations: [],
    negationsAfter: ['不可', 'なし', '無し', '不要'],
    unspaced: true,
  },
  ko: {
    fullRemote: ['풀재택', '전면 재택', '완전 재택', /100 ?% ?재택/],
    remote: [
      '재택근무',
      '재택 근무',
      '원격근무',
      '원격 근무',
      /재택(?! ?(?:요양|간호|의료|치료|돌봄))/,
    ],
    partialRemote: ['부분 재택', '일부 재택', /주 ?\d일 ?재택/],
    hybrid: ['하이브리드'],
    onSite: ['출근 필수', '사무실 상주', '상주 근무', '전일 출근', '상주'],
    worldwide: [],
    titleMarker: [],
    negations: [],
    negationsAfter: ['불가', '없음'],
    unspaced: true,
  },
  zh: {
    fullRemote: ['全远程', '完全远程', '100%远程'],
    remote: [
      '远程办公',
      '远程工作',
      '远程岗位',
      '可远程',
      '居家办公',
      '在家办公',
    ],
    partialRemote: ['部分远程', '混合远程'],
    hybrid: ['混合办公'],
    onSite: ['坐班', '驻场', '现场办公'],
    worldwide: [],
    titleMarker: [],
    negations: [],
    negationsBefore: ['不', '无需', '不需要', '非'],
    negationsAfter: ['不可'],
    unspaced: true,
  },
};

/** Languages applied without a site language: the provider's first three. */
const DEFAULT_LANGUAGES = ['en', 'es', 'pt'];

/** One category of one language, ready to match folded text. */
export interface CompiledPhrases {
  pattern: RegExp;
  unspaced: boolean;
}

/** The vocabulary of a set of languages, ready to match folded text. */
export interface CompiledVocabulary {
  fullRemote: CompiledPhrases[];
  /** Remote and full-remote phrases. */
  remote: CompiledPhrases[];
  /** Hybrid words and partial-remote phrases. */
  hybrid: CompiledPhrases[];
  onSite: CompiledPhrases[];
  worldwide: CompiledPhrases[];
  titleMarker: CompiledPhrases[];
  /** Every language's negation words (spaced scripts). */
  negations: Set<string>;
  negationsBefore: string[];
  /** Negations within the next words (spaced scripts). */
  negationsAfterSpaced: string[];
  /** Negations right after a phrase (unspaced scripts). */
  negationsAfterUnspaced: string[];
  /** "1 to 4 days" in any active spaced language; null when none. */
  days: RegExp | null;
}

const compiled = new Map<string, CompiledVocabulary>();

/**
 * The vocabulary of a site's language plus English (English, Spanish and
 * Portuguese without a language), built once per language.
 */
export function arrangementVocabulary(language?: string): CompiledVocabulary {
  const languages = language
    ? [...new Set([language.toLowerCase(), 'en'])].filter(
        (code) => code in ARRANGEMENT_VOCABULARY,
      )
    : DEFAULT_LANGUAGES;
  const key = languages.join('+');
  let vocabulary = compiled.get(key);
  if (!vocabulary) {
    const of = (category: VocabCategory) =>
      languages.flatMap((code) =>
        compilePhrases(ARRANGEMENT_VOCABULARY[code], category),
      );
    const all = languages.map((code) => ARRANGEMENT_VOCABULARY[code]);
    const negationsAfter = (unspaced: boolean) =>
      all
        .filter((each) => (each.unspaced === true) === unspaced)
        .flatMap((each) =>
          (each.negationsAfter ?? []).map((text) => foldText(text)),
        );
    const dayWords = all
      .flatMap((each) => (each.dayWords ? [each.dayWords] : []))
      .join('|');
    vocabulary = {
      fullRemote: of('fullRemote'),
      remote: [...of('fullRemote'), ...of('remote')],
      hybrid: [...of('hybrid'), ...of('partialRemote')],
      onSite: of('onSite'),
      worldwide: of('worldwide'),
      titleMarker: of('titleMarker'),
      negations: new Set(
        all.flatMap((each) => each.negations.map((word) => foldText(word))),
      ),
      negationsBefore: all.flatMap((each) =>
        (each.negationsBefore ?? []).map((text) => foldText(text)),
      ),
      negationsAfterSpaced: negationsAfter(false),
      negationsAfterUnspaced: negationsAfter(true),
      days: dayWords
        ? new RegExp(
            `(?<![\\p{L}\\p{N}])[1-4] ?(?:${dayWords})(?![\\p{L}\\p{N}])`,
            'u',
          )
        : null,
    };
    compiled.set(key, vocabulary);
  }
  return vocabulary;
}

type VocabCategory =
  | 'fullRemote'
  | 'remote'
  | 'partialRemote'
  | 'hybrid'
  | 'onSite'
  | 'worldwide'
  | 'titleMarker';

/**
 * One category of a language as one pattern (none when it is empty). The
 * longest alternatives come first, so a phrase wins over a word it starts
 * with ("uzaktan çalışma" over "uzaktan") and its negation is read after
 * the whole phrase. Hybrid words get the technology exclusions.
 */
function compilePhrases(
  vocabulary: ArrangementVocabulary,
  category: VocabCategory,
): CompiledPhrases[] {
  const entries = vocabulary[category];
  if (entries.length === 0) {
    return [];
  }
  const alternatives = entries
    .map((entry) =>
      typeof entry === 'string'
        ? escapeRegExp(foldText(entry)).replace(/\\\*/g, '\\p{L}*')
        : entry.source.normalize('NFD').replace(/\p{M}/gu, ''),
    )
    .sort((a, b) => b.length - a.length)
    .join('|');
  const unspaced = vocabulary.unspaced === true;
  const hybrid = category === 'hybrid';
  let source: string;
  if (unspaced) {
    const notTech = hybrid
      ? `(?!${TECH_AFTER_UNSPACED.map((word) => escapeRegExp(foldText(word))).join('|')})`
      : '';
    source = `(?:${alternatives})${notTech}`;
  } else {
    const notTechBefore = hybrid ? `(?<!(?:${TECH_BEFORE.join('|')})[ -])` : '';
    const notTechAfter = hybrid
      ? `(?![ -](?:${TECH_AFTER.join('|')})(?![\\p{L}\\p{N}]))`
      : '';
    source = `(?<![\\p{L}\\p{N}])${notTechBefore}(?:${alternatives})${notTechAfter}(?![\\p{L}\\p{N}])`;
  }
  return [{ pattern: new RegExp(source, 'gu'), unspaced }];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Where a phrase was found in a text. */
export interface PhraseMatch {
  start: number;
  end: number;
}

/**
 * The first of `phrases` in folded `text` that no negation cancels, or
 * null: in spaced scripts no negation word among the two words before it
 * and no negation phrase among the four words after it; in unspaced ones
 * no negation right before or right after it.
 */
export function findStated(
  text: string,
  phrases: readonly CompiledPhrases[],
  vocabulary: Pick<
    CompiledVocabulary,
    | 'negations'
    | 'negationsBefore'
    | 'negationsAfterSpaced'
    | 'negationsAfterUnspaced'
  >,
): PhraseMatch | null {
  for (const { pattern, unspaced } of phrases) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      const before = text.slice(0, start);
      const after = text.slice(end);
      const negated = unspaced
        ? vocabulary.negationsBefore.some((negation) =>
            before.replace(/ $/, '').endsWith(negation),
          ) ||
          vocabulary.negationsAfterUnspaced.some((negation) =>
            after.replace(/^ /, '').startsWith(negation),
          )
        : before
            .split(/[^\p{L}\p{N}%]+/u)
            .filter((word) => word !== '')
            .slice(-2)
            .some((word) => vocabulary.negations.has(word)) ||
          negatedAfter(after, vocabulary.negationsAfterSpaced);
      if (!negated) {
        return { start, end };
      }
    }
  }
  return null;
}

/** Whether any of `phrases` is stated in `text` ({@link findStated}). */
export function stated(
  text: string,
  phrases: readonly CompiledPhrases[],
  vocabulary: Parameters<typeof findStated>[2],
): boolean {
  return findStated(text, phrases, vocabulary) !== null;
}

/** Whether a negation phrase is among the next four words of `after`. */
function negatedAfter(after: string, negations: readonly string[]): boolean {
  if (negations.length === 0) {
    return false;
  }
  const next = ` ${after
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')
    .slice(0, 4)
    .join(' ')} `;
  return negations.some((negation) => next.includes(` ${negation} `));
}

/**
 * Whether "1 to 4 days" is near a remote phrase (in the 40 characters
 * before it or the 50 after it): part-time remote.
 */
export function partTimeNear(
  text: string,
  match: PhraseMatch,
  vocabulary: Pick<CompiledVocabulary, 'days'>,
): boolean {
  if (!vocabulary.days) {
    return false;
  }
  return vocabulary.days.test(
    text.slice(Math.max(0, match.start - 40), match.end + 50),
  );
}
