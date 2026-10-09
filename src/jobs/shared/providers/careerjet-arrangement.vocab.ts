/**
 * How each language of the Careerjet sites states where a job is done, for
 * `careerjetArrangement` and `careerjetRemoteReach`.
 *
 * Every entry is matched against folded text ({@link foldText}: lowercase,
 * accents removed). A string entry is a phrase written naturally (it is
 * folded the same way); `*` in it stands for any letters (word endings:
 * Polish "zdaln*"). A RegExp entry is a pattern source over folded text,
 * for the cases a phrase cannot say (exclusions, digits).
 *
 * In spaced scripts an entry matches whole words only; in Chinese,
 * Japanese and Korean (no spaces between words) it matches anywhere.
 */
export interface ArrangementVocabulary {
  /** Fully remote work. */
  remote: VocabEntry[];
  /** Remote some of the time: read as hybrid ("Homeoffice möglich"). */
  partialRemote: VocabEntry[];
  /** Hybrid work stated as such. */
  hybrid: VocabEntry[];
  /** On-site work stated as such; checked before remote. */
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
  /** Text right after a phrase (one space allowed) that negates it ("リモート不可"). */
  negationsAfter?: string[];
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
 * The vocabulary of each language of {@link CAREERJET_LOCALES}. English,
 * Spanish and Portuguese keep the rules the provider shipped with.
 */
export const ARRANGEMENT_VOCABULARY: Readonly<
  Record<string, ArrangementVocabulary>
> = {
  en: {
    remote: [
      /full[ -]?remote/,
      'fully remote',
      /remote (?:position|role|job)/,
      /work from home full[ -]?time/,
      'work from anywhere',
      /100 ?% ?remote/,
    ],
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
  },
  es: {
    remote: [
      /100 ?% ?remot[oae]/,
      'trabajo remoto',
      'modalidad remota',
      'teletrabajo',
    ],
    partialRemote: [],
    hybrid: [/(?<!nube )hibrid[oa]/],
    onSite: ['presencial'],
    worldwide: ['cualquier parte del mundo', 'cualquier lugar del mundo'],
    titleMarker: [/remot[oa]/],
    negations: ['no', 'sin'],
  },
  pt: {
    remote: [/100 ?% ?remot[oa]/, 'trabalho remoto', 'teletrabalho'],
    partialRemote: [],
    hybrid: [/hibrid[oa]/],
    onSite: ['presencial'],
    worldwide: ['qualquer lugar do mundo'],
    titleMarker: [/remot[oa]/],
    negations: ['nao', 'sem'],
  },
  de: {
    remote: [
      '100% remote',
      'vollständig remote',
      'komplett remote',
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
  },
  fr: {
    remote: [
      'télétravail',
      'télétravail complet',
      'télétravail total',
      '100% télétravail',
      'full remote',
      'à distance',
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
  },
  it: {
    remote: [
      'da remoto',
      'lavoro da remoto',
      'full remote',
      '100% remoto',
      'smart working',
      'telelavoro',
    ],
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
  },
  nl: {
    remote: [
      'thuiswerken',
      'op afstand',
      'volledig remote',
      '100% remote',
      'werken op afstand',
    ],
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
  },
  pl: {
    remote: [
      'praca zdalna',
      'pracy zdalnej',
      'pracę zdalną',
      'zdalnie',
      '100% zdalnie',
      'w pełni zdalna',
    ],
    partialRemote: [
      'częściowo zdalna',
      'częściowo zdalnie',
      'praca hybrydowa',
      /\d+ dni? zdalnie/,
    ],
    hybrid: ['hybrydowa', 'hybrydowo', 'hybrydowy', 'hybrydowej'],
    onSite: ['stacjonarna', 'stacjonarnie', 'w biurze'],
    worldwide: ['z dowolnego miejsca na świecie'],
    titleMarker: ['zdalna', 'zdalny'],
    negations: ['bez', 'nie'],
  },
  sv: {
    remote: [
      'på distans',
      'distansarbete',
      'arbeta på distans',
      '100% distans',
    ],
    partialRemote: ['delvis på distans', 'delvis distans'],
    hybrid: ['hybrid', 'hybridarbete'],
    onSite: ['på plats', 'på kontoret'],
    worldwide: ['var som helst i världen'],
    titleMarker: ['distans'],
    negations: ['inte', 'ej', 'utan', 'ingen'],
  },
  da: {
    remote: ['fjernarbejde', 'hjemmearbejde', 'hjemmekontor', '100% remote'],
    partialRemote: ['delvis hjemmearbejde', 'mulighed for hjemmearbejde'],
    hybrid: ['hybrid', 'hybridarbejde'],
    onSite: ['på kontoret', 'på stedet'],
    worldwide: [],
    titleMarker: [],
    negations: ['ikke', 'uden', 'ingen'],
  },
  no: {
    remote: ['fjernarbeid', 'hjemmekontor', 'hjemmearbeid', '100% remote'],
    partialRemote: ['delvis hjemmekontor', 'mulighet for hjemmekontor'],
    hybrid: ['hybrid', 'hybridarbeid'],
    onSite: ['på kontoret', 'på stedet'],
    worldwide: [],
    titleMarker: [],
    negations: ['ikke', 'uten', 'ingen'],
  },
  fi: {
    remote: ['etätyö*', 'etänä', 'täysin etänä'],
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
  },
  cs: {
    remote: ['práce z domova', 'home office', 'na dálku', '100% remote'],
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
  },
  sk: {
    remote: ['práca z domu', 'práca z domova', 'home office', 'na diaľku'],
    partialRemote: ['možnosť home office', 'čiastočný home office'],
    hybrid: ['hybridná', 'hybridný', 'hybridne'],
    onSite: ['na pracovisku', 'v kancelárii'],
    worldwide: [],
    titleMarker: [],
    negations: ['bez', 'nie'],
  },
  hu: {
    remote: ['távmunka', 'home office', 'otthoni munkavégzés', '100% remote'],
    partialRemote: ['részleges home office', 'részben távmunka'],
    hybrid: ['hibrid'],
    onSite: ['irodai', 'irodában', 'helyszíni'],
    worldwide: [],
    titleMarker: [],
    negations: ['nem', 'nincs', 'nélkül'],
  },
  ru: {
    remote: ['удалённо', 'удалённая работа', 'удалёнка', 'дистанционно'],
    partialRemote: ['частично удалённо', 'частично удалённая'],
    hybrid: ['гибрид', 'гибридный', 'гибридная', 'гибридный формат'],
    onSite: ['в офисе', 'офисная работа'],
    worldwide: [],
    titleMarker: ['удалённо'],
    negations: ['не', 'без', 'нет'],
  },
  uk: {
    remote: ['віддалено', 'дистанційно', 'віддалена робота'],
    partialRemote: ['частково віддалено', 'частково дистанційно'],
    hybrid: ['гібрид', 'гібридний', 'гібридна'],
    onSite: ['в офісі', 'в офисі'],
    worldwide: [],
    titleMarker: ['віддалено'],
    negations: ['не', 'без', 'немає'],
  },
  tr: {
    remote: ['uzaktan', 'uzaktan çalışma', 'evden çalışma', 'tam uzaktan'],
    partialRemote: ['kısmen uzaktan'],
    hybrid: ['hibrit', 'hibrit çalışma'],
    onSite: ['ofisten', 'ofisten çalışma', 'ofiste'],
    worldwide: ['dünyanın her yerinden'],
    titleMarker: [],
    negations: [],
    negationsAfter: ['yok', 'değil'],
  },
  vi: {
    remote: ['làm việc từ xa', 'từ xa', 'remote'],
    partialRemote: ['một phần từ xa'],
    hybrid: ['hybrid', 'kết hợp'],
    onSite: ['tại văn phòng', 'làm việc tại văn phòng'],
    worldwide: [],
    titleMarker: [],
    negations: ['không'],
  },
  ja: {
    remote: [
      'リモート',
      'フルリモート',
      '完全リモート',
      '在宅',
      '在宅勤務',
      'テレワーク',
      '出社不要',
    ],
    partialRemote: [
      '一部リモート',
      'リモート併用',
      '一部在宅',
      /週\d+日(?:リモ|在宅)/,
    ],
    hybrid: ['ハイブリッド'],
    onSite: ['出社', '常駐'],
    worldwide: [],
    titleMarker: [],
    negations: [],
    negationsAfter: ['不可', 'なし', '無し', '不要'],
    unspaced: true,
  },
  ko: {
    remote: ['재택', '재택근무', '원격', '원격근무', '풀재택'],
    partialRemote: ['부분 재택', '일부 재택', /주 ?\d일 ?재택/],
    hybrid: ['하이브리드'],
    onSite: ['사무실 근무', '상주', '출근'],
    worldwide: [],
    titleMarker: [],
    negations: [],
    negationsAfter: ['불가', '없음'],
    unspaced: true,
  },
  zh: {
    remote: ['远程', '远程办公', '远程工作', '居家办公', '在家办公'],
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
  remote: CompiledPhrases[];
  /** Hybrid words and partial-remote phrases. */
  hybrid: CompiledPhrases[];
  onSite: CompiledPhrases[];
  worldwide: CompiledPhrases[];
  titleMarker: CompiledPhrases[];
  /** Every language's negation words (spaced scripts). */
  negations: Set<string>;
  negationsBefore: string[];
  negationsAfter: string[];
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
    vocabulary = {
      remote: of('remote'),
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
      negationsAfter: all.flatMap((each) =>
        (each.negationsAfter ?? []).map((text) => foldText(text)),
      ),
    };
    compiled.set(key, vocabulary);
  }
  return vocabulary;
}

type VocabCategory =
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
 * the whole phrase.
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
  const source = unspaced
    ? `(?:${alternatives})`
    : `(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`;
  return [{ pattern: new RegExp(source, 'gu'), unspaced }];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Whether any of `phrases` occurs in folded `text` without a negation:
 * in spaced scripts no negation word among the two words before it; in
 * unspaced ones no negation right before or right after it.
 */
export function stated(
  text: string,
  phrases: readonly CompiledPhrases[],
  vocabulary: Pick<
    CompiledVocabulary,
    'negations' | 'negationsBefore' | 'negationsAfter'
  >,
): boolean {
  for (const { pattern, unspaced } of phrases) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      const before = text.slice(0, start);
      const after = text.slice(end);
      const next = after.replace(/^ /, '');
      const negatedAfter = vocabulary.negationsAfter.some(
        (negation) =>
          next.startsWith(negation) &&
          (unspaced || !/^[\p{L}\p{N}]/u.test(next.slice(negation.length))),
      );
      const negatedBefore = unspaced
        ? vocabulary.negationsBefore.some((negation) =>
            before.replace(/ $/, '').endsWith(negation),
          )
        : before
            .split(/[^\p{L}\p{N}%]+/u)
            .filter((word) => word !== '')
            .slice(-2)
            .some((word) => vocabulary.negations.has(word));
      if (!negatedBefore && !negatedAfter) {
        return true;
      }
    }
  }
  return false;
}
