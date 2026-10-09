/**
 * Relevance guard for providers whose keyword search matches the full text
 * (Jobicy's `tag`): a "developer" search also returns a "Marketing
 * Manager" whose description mentions developers. {@link titleMatchesQuery}
 * keeps a job only when its title is about what the query asks for.
 */

/** Marker of the developer role class among normalized words. */
const ROLE = '~role';

/** Compound terms written several ways, joined into one word. */
const COMPOUNDS: ReadonlyArray<[RegExp, string]> = [
  [/\bfull[\s-]*stack\b/g, 'fullstack'],
  [/\bfront[\s-]*end\b/g, 'frontend'],
  [/\bback[\s-]*end\b/g, 'backend'],
  [/\bdev[\s-]*ops\b/g, 'devops'],
  [/\bnode[\s-]*js\b/g, 'nodejs'],
  [/\b([a-z0-9]+)\.js\b/g, '$1js'],
];

/**
 * Words (lowercase, accents removed, plural "s" stripped) read as one
 * English word: developer role synonyms (the role class), common job and
 * tech terms in Spanish and Portuguese.
 */
const SYNONYMS: Readonly<Record<string, string>> = {
  developer: ROLE,
  engineer: ROLE,
  programmer: ROLE,
  desarrollador: ROLE,
  desenvolvedor: ROLE,
  ingeniero: ROLE,
  engenheiro: ROLE,
  programador: ROLE,
  analista: 'analyst',
  gerente: 'manager',
  especialista: 'specialist',
  consultor: 'consultant',
  coordinador: 'coordinator',
  coordenador: 'coordinator',
  jefe: 'head',
  lider: 'lead',
  administrador: 'administrator',
  asistente: 'assistant',
  assistente: 'assistant',
  tecnico: 'technician',
  dato: 'data',
  dado: 'data',
  desarrollo: 'development',
  desenvolvimento: 'development',
  ingenieria: 'engineering',
  engenharia: 'engineering',
  sistema: 'system',
  seguridad: 'security',
  seguranca: 'security',
  rede: 'network',
  soporte: 'support',
  suporte: 'support',
  venta: 'sale',
  venda: 'sale',
  disenador: 'designer',
  diseno: 'design',
  producto: 'product',
  produto: 'product',
  proyecto: 'project',
  projeto: 'project',
  calidad: 'quality',
  qualidade: 'quality',
  prueba: 'test',
  teste: 'test',
  nube: 'cloud',
  nuvem: 'cloud',
  movil: 'mobile',
  movel: 'mobile',
  aplicacion: 'application',
  aplicacione: 'application',
  aplicacao: 'application',
  mercadeo: 'marketing',
};

/**
 * Qualifiers that do not narrow a developer role ("software engineer" is
 * any engineer to a candidate): they count only when the query has nothing
 * else, and then match themselves. Compared after synonyms and plural
 * stripping ("sistemas" is "system", "aplicaciones" is "application").
 */
const NEUTRAL_QUALIFIERS = new Set([
  'software',
  'web',
  'application',
  'app',
  'system',
  'it',
  'ti',
  'digital',
]);

/**
 * Role nouns that do not say which job it is ("manager" of what?): they
 * count only when the query has nothing more specific, and then match the
 * same noun.
 */
const GENERIC_ROLES = new Set([
  'manager',
  'lead',
  'head',
  'specialist',
  'analyst',
  'consultant',
  'coordinator',
  'director',
  'officer',
  'administrator',
  'assistant',
  'associate',
  'representative',
  'technician',
]);

/**
 * Query words that say nothing about the role: function words (English,
 * Spanish, Portuguese), job-search words and seniority words.
 */
const IGNORED = new Set([
  'an',
  'and',
  'at',
  'for',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
  'con',
  'da',
  'das',
  'de',
  'del',
  'do',
  'dos',
  'el',
  'em',
  'en',
  'la',
  'las',
  'lo',
  'los',
  'para',
  'job',
  'remote',
  'entry',
  'jr',
  'junior',
  'level',
  'mid',
  'senior',
  'semi',
  'sr',
  'ssr',
]);

/**
 * Whether a job title is about what the query asks for. Both are compared
 * as words: lowercase, accents removed, compound terms joined ("Full
 * Stack", "full-stack" and "fullstack" are one word; so are "Node.js" and
 * "nodejs"), a plural "s" stripped and Spanish and Portuguese terms read
 * in English ("analista de datos" is "analyst data"). A query word
 * matches the start of a title word ("develop" matches "Developer").
 *
 * - One-letter words and {@link IGNORED} words (seniority words among
 *   them) do not count.
 * - When the query has a specific word (not a developer role word, not a
 *   generic role noun such as "manager", not a neutral qualifier such as
 *   "software" or "web"), at least one specific word must match:
 *   "marketing manager" drops "Engineering Manager", "frontend engineer
 *   react" drops "Support Engineer".
 * - Otherwise a developer role word (developer, engineer, programmer,
 *   desarrollador, desenvolvedor, ingeniero, programador) matches any of
 *   them, and a generic role noun matches itself: "software engineer"
 *   keeps "Senior Backend Engineer".
 * - A query of neutral qualifiers only matches them.
 * - A query without any counted word keeps every job.
 */
export function titleMatchesQuery(title: string, query: string): boolean {
  const queryWords = words(query).filter(
    (word) => word.length >= 2 && !IGNORED.has(word),
  );
  if (queryWords.length === 0) {
    return true;
  }
  const titleWords = new Set(
    words(title).flatMap((word) => {
      const canonical = SYNONYMS[word];
      return canonical ? [word, canonical] : [word];
    }),
  );
  const matches = (queryWord: string): boolean =>
    [...titleWords].some((titleWord) => titleWord.startsWith(queryWord));

  const canonical = queryWords.map((word) => SYNONYMS[word] ?? word);
  const roles = canonical.filter(
    (word) => word === ROLE || GENERIC_ROLES.has(word),
  );
  const specific = canonical.filter(
    (word) =>
      word !== ROLE &&
      !GENERIC_ROLES.has(word) &&
      !NEUTRAL_QUALIFIERS.has(word),
  );
  if (specific.length > 0) {
    return specific.some(matches);
  }
  if (roles.length > 0) {
    return roles.some((word) =>
      word === ROLE ? titleWords.has(ROLE) : matches(word),
    );
  }
  return canonical.some(matches);
}

/**
 * Normalized words: lowercase, accents removed, compounds joined, split on
 * anything but letters, digits, `+` and `#` ("c++", "c#"), and a plural
 * "s" stripped from words of four letters or more ("developers" is
 * "developer", "business" stays).
 */
function words(text: string): string[] {
  let normalized = (typeof text === 'string' ? text : '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
  for (const [pattern, replacement] of COMPOUNDS) {
    normalized = normalized.replace(pattern, replacement);
  }
  return normalized
    .split(/[^\p{L}\p{N}+#]+/u)
    .filter((word) => word !== '')
    .map((word) =>
      word.length >= 4 && word.endsWith('s') && !word.endsWith('ss')
        ? word.slice(0, -1)
        : word,
    );
}
