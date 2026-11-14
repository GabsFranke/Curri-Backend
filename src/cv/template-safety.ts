import * as Handlebars from 'handlebars';
import { Parser } from 'htmlparser2';
import * as postcss from 'postcss';
import sanitizeHtml from 'sanitize-html';

/**
 * Safety checks for CV templates (HTML/Handlebars and CSS written by users or
 * an AI). Design freedom stays wide, but scripts, event handlers, outside URLs
 * and <style> breakouts never get through saving or rendering. Pure functions,
 * no NestJS imports.
 */

/**
 * The one tag allowlist, used by the save-time check and the render-time
 * sanitizer. SVG names are lower case because the HTML parser restores the
 * camelCase ones (linearGradient, clipPath) inside <svg>.
 */
export const ALLOWED_TAGS: readonly string[] = [
  // layout and text
  'address',
  'article',
  'aside',
  'footer',
  'header',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hgroup',
  'main',
  'nav',
  'section',
  'blockquote',
  'dd',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'hr',
  'li',
  'menu',
  'ol',
  'p',
  'pre',
  'ul',
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'br',
  'cite',
  'code',
  'data',
  'dfn',
  'em',
  'i',
  'kbd',
  'mark',
  'q',
  'rb',
  'rp',
  'rt',
  'rtc',
  'ruby',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
  'wbr',
  'caption',
  'col',
  'colgroup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'img',
  'details',
  'summary',
  // old but harmless presentational elements
  'ins',
  'del',
  'label',
  'center',
  'font',
  'big',
  'tt',
  'strike',
  // basic SVG shapes
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
  'text',
  'tspan',
  'pattern',
];

const ALLOWED_TAG_SET = new Set(ALLOWED_TAGS);

/** Document wrappers that carry no behaviour. meta is checked on its own. */
const WRAPPER_TAGS = new Set(['html', 'head', 'body', 'title', 'meta']);

/**
 * Handlebars tags that are not output: blocks, partials, comments and else.
 * Replaced by a space before parsing, so `<div {{#if x}}class="a"{{/if}}>`
 * reads as `<div class="a">`. Plain {{x}} expressions are left alone.
 */
const HANDLEBARS_CONTROL =
  /\{\{!--[\s\S]*?--\}\}|\{\{~?[#/^>!][^}]*\}\}|\{\{~?\s*else\b[^}]*\}\}/g;

/** Exactly one expression, {{x}} or {{{x}}}, with nothing around it. */
const SINGLE_EXPRESSION = /^(?:\{\{[^{}]+\}\}|\{\{\{[^{}]+\}\}\})$/;

/** A URL with whitespace and control characters removed, lower case. */
const cleanUrl = (value: string): string =>
  // eslint-disable-next-line no-control-regex
  value.replace(/[\u0000- \u007f-\u009f]/g, '').toLowerCase();

/**
 * Finds markup in raw template source (Handlebars included) that must not be
 * saved. One message per problem, written for an author to act on.
 */
export function findUnsafeMarkup(source: string): string[] {
  const problems = new Set<string>();
  let currentTag = '';

  const parser = new Parser(
    {
      onopentagname(rawName: string) {
        // The parser restores SVG casing (linearGradient), the lists are lower case
        const name = rawName.toLowerCase();
        currentTag = name;
        if (ALLOWED_TAG_SET.has(name) || WRAPPER_TAGS.has(name)) return;
        problems.add(
          `The <${name}> element is not allowed. Remove it: templates may only use layout, text, table, img and basic SVG shape elements.`,
        );
      },
      onattribute(name: string, value: string) {
        // Control tags between attributes are blanked before parsing, so a brace
        // left in a name means an expression is building the name, as in on{{x}}click
        if (/[{}]/.test(name)) {
          problems.add(
            `The attribute name "${name}" on <${currentTag}> contains a Handlebars expression. Handlebars cannot build attribute names: write the name out, and put the expression in the value.`,
          );
          return;
        }

        if (name.startsWith('on')) {
          problems.add(
            `The ${name} attribute on <${currentTag}> is an event handler and is not allowed. Remove it.`,
          );
          return;
        }
        if (name === 'style') {
          // Expressions are removed: the rendered value is checked again by the sanitizer
          if (isUnsafeInlineStyle(value.replace(/\{\{[^{}]*\}\}/g, ''))) {
            problems.add(
              `The style attribute on <${currentTag}> uses something unsafe in its CSS (url(), image-set(), expression(), a comment, an escape or a brace). Remove it, or put the styling in the CSS.`,
            );
          }
          return;
        }
        if (name === 'srcset') {
          problems.add(
            `The srcset attribute on <${currentTag}> is not allowed. Remove it.`,
          );
          return;
        }
        if (name === 'http-equiv' && currentTag === 'meta') {
          problems.add(
            'A <meta> element with http-equiv is not allowed. Remove it.',
          );
          return;
        }
        if (name === 'href' || name === 'src' || name === 'xlink:href') {
          const url = cleanUrl(value);
          const isImageData = url.startsWith('data:image/');
          const scheme = /^(javascript|vbscript|data):/.exec(url)?.[1];
          if (
            scheme &&
            !(isImageData && name === 'src' && currentTag === 'img')
          ) {
            problems.add(
              `The ${name} on <${currentTag}> starts with "${scheme}:", which is not allowed. Use an http(s), mailto or tel link, or a {{...}} expression.`,
            );
          } else if (
            name === 'src' &&
            currentTag === 'img' &&
            url !== '' &&
            !SINGLE_EXPRESSION.test(value.trim()) &&
            !isImageData
          ) {
            problems.add(
              'An <img> src must be exactly one {{...}} expression (for example {{about_me.photo}}) or a data:image/ URL, not a literal URL and not an expression with text around it.',
            );
          }
        }
      },
    },
    { decodeEntities: true, xmlMode: false },
  );
  parser.write(source.replace(HANDLEBARS_CONTROL, ' '));
  parser.end();

  for (const message of findUnsafeHandlebars(source)) problems.add(message);

  return [...problems];
}

/**
 * Helpers an author may call: the Handlebars built-ins they need plus the ones
 * HandlebarsService registers. A spec keeps this in step with the service.
 * lookup and log are left out on purpose.
 */
export const ALLOWED_HELPERS: readonly string[] = [
  'each',
  'if',
  'unless',
  'with',
  'formatDate',
  'cvText',
  'eq',
  'or',
  'not',
  'and',
  'toLowerCase',
  'ifHasTechnicalSkills',
  'render_section',
  'ordered_sections',
  'findByProperty',
  'joinArray',
];

const ALLOWED_HELPER_SET = new Set(ALLOWED_HELPERS);

/** Names that reach Object.prototype or define accessors when walked. */
const FORBIDDEN_PATH_SEGMENTS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

interface HbsNode {
  type: string;
  [key: string]: unknown;
}

const asNodes = (value: unknown): HbsNode[] =>
  Array.isArray(value) ? (value as HbsNode[]) : [];

/**
 * Far deeper than a real template: the seeds reach 4. Handlebars parses deep
 * nesting slowly, and nothing else runs meanwhile: 40 KB of nested
 * subexpressions took 21 s.
 */
export const MAX_NESTING_DEPTH = 32;

/** All the text of a template, layout, sections, CSS and variables together. */
export const MAX_TEMPLATE_BYTES = 200 * 1024;

/** The parts of Handlebars' generated parser that nestingDepth reads. Not in its types. */
const { lexer: hbsLexer, symbols_: HBS_TOKEN } = (
  Handlebars as unknown as {
    Parser: {
      lexer: {
        EOF: number;
        setInput(input: string): void;
        lex(): number | string;
      };
      symbols_: Record<string, number>;
    };
  }
).Parser;

/**
 * How deep a source nests in Handlebars' parser, whose every step costs more the
 * deeper its stack is. Blocks, {{else if}} links and subexpressions are what
 * deepen it. Counted with the parser's own lexer, which reads comments and
 * strings as the parser does: a {{/if}} in a comment closes nothing. It stops
 * past the limit. Past a syntax error the count no longer matters, since the
 * parser stops there.
 */
export function nestingDepth(source: string): number {
  const lexer = Object.create(hbsLexer) as typeof hbsLexer;
  lexer.setInput(source);
  // The levels of each open block: itself and its {{else if}} links
  const blocks: number[] = [];
  let depth = 0;
  let deepest = 0;
  try {
    while (deepest <= MAX_NESTING_DEPTH) {
      const token = lexer.lex();
      // INVALID is where the parser stops. Reading on can be slow: an unclosed [
      // makes the lexer scan the rest of the source each time.
      if (token === lexer.EOF || token === 'INVALID') break;
      if (
        token === HBS_TOKEN.OPEN_BLOCK ||
        token === HBS_TOKEN.OPEN_INVERSE ||
        token === HBS_TOKEN.OPEN_PARTIAL_BLOCK
      ) {
        blocks.push(1);
        depth++;
      } else if (token === HBS_TOKEN.OPEN_INVERSE_CHAIN) {
        if (blocks.length > 0) blocks[blocks.length - 1]++;
        depth++;
      } else if (token === HBS_TOKEN.OPEN_ENDBLOCK) {
        depth -= blocks.pop() ?? 0;
      } else if (token === HBS_TOKEN.OPEN_SEXPR) {
        depth++;
      } else if (token === HBS_TOKEN.CLOSE_SEXPR) {
        depth--;
      }
      deepest = Math.max(deepest, depth);
    }
  } catch {
    // A lexical error: the parser stops there too
  }
  return deepest;
}

/**
 * Far more than a real template: the seeds have none. Handlebars' lexer re-reads
 * the whole source at each one: 28,000 in 195 KB took 2 s to parse, and a save
 * parses a layout several times.
 */
export const MAX_DASHED_COMMENTS = 1000;

/** Why parsing this source would hold the server, or null if it can be parsed. */
export function parseCostProblem(source: string): string | null {
  // First: nestingDepth reads the tokens, which is what these comments make slow
  const dashed = source.match(/\{\{~?!--/g)?.length ?? 0;
  if (dashed > MAX_DASHED_COMMENTS) {
    return `There are ${dashed} dashed comments ({{!-- --}}), over the limit of ${MAX_DASHED_COMMENTS}. Use fewer.`;
  }
  if (nestingDepth(source) > MAX_NESTING_DEPTH) {
    return `Blocks, {{else if}} chains and (subexpressions) are nested more than ${MAX_NESTING_DEPTH} levels deep. Nest them less.`;
  }
  return null;
}

/**
 * Finds Handlebars that must not be saved: decorators and partials (nested
 * partials can blow up exponentially, and composition adds its own), paths
 * that reach the prototype, and helpers that are not registered. Only the
 * section placeholder {{#> section "key"}}{{/section}} is allowed as a
 * partial. A parse error gives no messages, since the syntax check reports it.
 */
export function findUnsafeHandlebars(source: string): string[] {
  const tooCostly = parseCostProblem(source);
  if (tooCostly) return [tooCostly];

  let ast: HbsNode;
  try {
    ast = Handlebars.parse(source) as unknown as HbsNode;
  } catch {
    return [];
  }

  const problems = new Set<string>();

  const checkPath = (node: HbsNode): void => {
    const parts = Array.isArray(node.parts) ? (node.parts as string[]) : [];
    for (const part of parts) {
      if (FORBIDDEN_PATH_SEGMENTS.has(part)) {
        problems.add(
          `The expression "${String(node.original)}" uses "${part}", which is not allowed in a template. Remove it.`,
        );
      }
    }
  };

  const checkValue = (node: HbsNode): void => {
    if (node.type === 'PathExpression') checkPath(node);
    else if (node.type === 'SubExpression') visit(node);
  };

  const checkCall = (node: HbsNode, isBlock: boolean): void => {
    const path = node.path as HbsNode;
    const params = asNodes(node.params);
    const pairs = asNodes((node.hash as HbsNode | undefined)?.pairs);
    if (path.type === 'PathExpression') checkPath(path);
    params.forEach(checkValue);
    pairs.forEach((pair) => checkValue(pair.value as HbsNode));

    const isHelperCall =
      node.type === 'SubExpression' || params.length > 0 || pairs.length > 0;
    const name = String(path.original);
    if (isHelperCall && !ALLOWED_HELPER_SET.has(name)) {
      problems.add(
        `The helper "${name}" is not available. ${isBlock ? 'Blocks' : 'Expressions'} with arguments may only use: ${ALLOWED_HELPERS.join(', ')}.`,
      );
    }
  };

  const isSectionPlaceholder = (node: HbsNode): boolean => {
    const name = node.name as HbsNode;
    const params = asNodes(node.params);
    const body = (node.program as HbsNode | undefined)?.body;
    return (
      name.type === 'PathExpression' &&
      name.original === 'section' &&
      params.length === 1 &&
      params[0].type === 'StringLiteral' &&
      asNodes((node.hash as HbsNode | undefined)?.pairs).length === 0 &&
      asNodes(body).length === 0
    );
  };

  const visit = (node: HbsNode | undefined): void => {
    if (!node) return;
    switch (node.type) {
      case 'Program':
        asNodes(node.body).forEach(visit);
        break;
      case 'MustacheStatement':
      case 'SubExpression':
        checkCall(node, false);
        break;
      case 'BlockStatement':
        checkCall(node, true);
        visit(node.program as HbsNode | undefined);
        visit(node.inverse as HbsNode | undefined);
        break;
      case 'Decorator':
      case 'DecoratorBlock':
        problems.add(
          'Handlebars decorators such as {{#*inline}} are not allowed in a template. Remove them.',
        );
        break;
      case 'PartialStatement':
        problems.add(
          'Handlebars partials such as {{> name}} are not allowed in a template. Only {{#> section "key"}}{{/section}} is.',
        );
        break;
      case 'PartialBlockStatement':
        if (!isSectionPlaceholder(node)) {
          problems.add(
            'Handlebars partial blocks are not allowed in a template. Only {{#> section "key"}}{{/section}} is.',
          );
        }
        break;
      default:
        break;
    }
  };

  visit(ast);
  return [...problems];
}

/** Resolves CSS escapes: \75 rl( becomes url(, a backslash-newline vanishes. */
function decodeCssEscapes(text: string): string {
  return text.replace(
    /\\(?:([0-9a-fA-F]{1,6})[ \t\r\n\f]?|(\r\n|[\s\S]))/g,
    (_match, hex: string | undefined, char: string | undefined) => {
      if (hex) {
        const code = parseInt(hex, 16);
        const valid =
          code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
        return valid ? String.fromCodePoint(code) : '�';
      }
      return /^[\r\n\f]/.test(char ?? '') ? '' : (char ?? '');
    },
  );
}

/** A name; it may hold escapes, as in u\72 l */
const CSS_NAME =
  /(?:[\w-]|[\u0080-￿]|\\(?:[0-9a-f]{1,6}[ \t\n\r\f]?|[^\n\r\f0-9a-f]))+/iy;

/**
 * Removes the comments a browser sees. A comment opener inside a string or an
 * unquoted url() is plain text there, so it stays and gets scanned. That is
 * how `u\72l(#,/*);background:url(https://x.test/a);` hides from a parser that
 * reads the `/*` as a comment. Escapes are decoded afterwards.
 */
function stripCssComments(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const c = css[i];
    if (c === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2);
      i = close === -1 ? css.length : close + 2;
      out += ' ';
      continue;
    }
    let end = i + 1;
    if (c === '"' || c === "'") {
      // A string ends at its quote or, unclosed, at the line break
      while (end < css.length && css[end] !== c && !/[\n\r\f]/.test(css[end])) {
        end += css[end] === '\\' ? 2 : 1;
      }
      if (css[end] === c) end++;
    } else {
      CSS_NAME.lastIndex = i;
      const name = CSS_NAME.exec(css)?.[0];
      if (name) {
        end = i + name.length;
        let k = end + 1;
        while (/\s/.test(css[k] ?? '')) k++;
        if (
          css[end] === '(' &&
          css[k] !== '"' &&
          css[k] !== "'" &&
          decodeCssEscapes(name).toLowerCase() === 'url'
        ) {
          // An unquoted url ends at its first unescaped `)`, whatever is inside
          for (end = k; end < css.length && css[end] !== ')';) {
            end += css[end] === '\\' ? 2 : 1;
          }
          end++;
        }
      } else if (c === '\\') {
        end = i + 2;
      }
    }
    out += css.slice(i, end);
    i = end;
  }
  return out;
}

/** Checks decoded CSS source. */
function scanCssText(decoded: string, problems: Set<string>): void {
  // A url( is fine only when it points at an inline image or an #id
  for (const match of decoded.matchAll(/url\(\s*['"]?\s*(data:image\/|#)?/gi)) {
    if (match[1]) continue;
    const snippet = decoded.slice(match.index, match.index + 60).trim();
    problems.add(
      `CSS may only use url(data:image/...) or url(#id), found: ${snippet}`,
    );
  }
  if (/image-set\(/i.test(decoded)) {
    problems.add('CSS image-set() is not allowed. Use url(data:image/...).');
  }
  if (/\bsrc\(/i.test(decoded)) {
    problems.add('CSS src() is not allowed. Use url(data:image/...).');
  }
  if (/expression\(/i.test(decoded)) {
    problems.add('CSS expression() is not allowed. Remove it.');
  }
  if (/@\s*import(?![\w-])/i.test(decoded)) {
    problems.add('CSS @import is not allowed. Remove it.');
  }
  for (const [, prop] of decoded.matchAll(
    /(?<![\w-])(behavior|-moz-binding)\s*:/gi,
  )) {
    problems.add(
      `The CSS property ${prop.toLowerCase()} is not allowed. Remove it.`,
    );
  }
}

/**
 * Finds CSS that must not be saved: </style breakouts, @import, outside
 * urls, scripting hooks. The decoded source is scanned as a whole, not the
 * pieces a parser makes of it, because a browser can read the same text as
 * different pieces.
 */
export function findUnsafeCss(css: string): string[] {
  const problems = new Set<string>();

  // Raw text, so comments and strings are covered too: this ends the <style> tag
  if (/<\/style/i.test(css)) {
    problems.add(
      'CSS must not contain "</style": it would end the <style> tag the CSS is placed in. Remove it, also from comments and strings.',
    );
  }

  let source = stripCssComments(css);
  try {
    postcss.parse(css);
  } catch {
    // Not parseable, so scan the comments too rather than let anything through
    source = css;
  }
  scanCssText(decodeCssEscapes(source), problems);
  return [...problems];
}

const STYLE_KEY = /^[\w.-]+$/;
/** The longest key in any seed is 26. */
const MAX_STYLE_KEY = 64;
const STYLE_VALUE_FORBIDDEN =
  /[<>{};@\\]|\/\*|url\(|image-set\(|src\(|expression\(/i;

/** Names that reach Object.prototype when a dotted key is walked into an object. */
const FORBIDDEN_KEY_SEGMENTS = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

/** True when any dot-separated segment of a key is a prototype-reaching name. */
export function hasForbiddenKeySegment(key: string): boolean {
  return key.split('.').some((segment) => FORBIDDEN_KEY_SEGMENTS.has(segment));
}

/**
 * Finds style variable keys or values that could break out of a CSS
 * declaration. Walks nested objects. Overrides are partial, so no section is
 * required here.
 */
export function findUnsafeStyleValues(variables: unknown, path = ''): string[] {
  if (variables === null || variables === undefined) return [];

  if (typeof variables === 'string') {
    const bad = STYLE_VALUE_FORBIDDEN.exec(variables);
    if (!bad) return [];
    return [
      `Style value "${path}" contains "${bad[0]}", which is not allowed in a style value. Use a plain CSS value such as #333333, 15mm or 'Inter', sans-serif.`,
    ];
  }
  if (typeof variables !== 'object') return [];

  const problems: string[] = [];
  for (const [key, value] of Object.entries(variables)) {
    if (key.length > MAX_STYLE_KEY) {
      problems.push(
        `Style key "${key.slice(0, 24)}..." is ${key.length} characters long: a key may have at most ${MAX_STYLE_KEY}.`,
      );
      continue;
    }
    const keyPath = path ? `${path}.${key}` : key;
    if (!STYLE_KEY.test(key)) {
      problems.push(
        `Style key "${keyPath}" is not allowed: keys may only contain letters, digits, underscore, dot and hyphen.`,
      );
      continue;
    }
    if (hasForbiddenKeySegment(key)) {
      problems.push(
        `Style key "${keyPath}" is not allowed: a key may not contain __proto__, prototype or constructor.`,
      );
      continue;
    }
    problems.push(...findUnsafeStyleValues(value, keyPath));
  }
  return problems;
}

const GLOBAL_ATTRIBUTES = [
  'class',
  'id',
  'title',
  'role',
  'lang',
  'dir',
  'hidden',
  'data-*',
  'aria-*',
  // Saving refuses inline styles, but stored templates may have them. The safe
  // ones stay, so those templates keep their look (see UNSAFE_INLINE_STYLE).
  'style',
];

// The parser restores the camelCase names inside <svg>, so those are listed too
const SVG_CAMEL_CASE_TAGS = ['linearGradient', 'radialGradient', 'clipPath'];

const SVG_TAGS = [
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
  'text',
  'tspan',
  'pattern',
];

// Lower case: the parser lower-cases names and the HTML parser restores them in <svg>
const SVG_ATTRIBUTES = [
  'viewbox',
  'xmlns',
  'd',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'fill-rule',
  'clip-rule',
  'clip-path',
  'mask',
  'opacity',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'fx',
  'fy',
  'width',
  'height',
  'points',
  'transform',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'preserveaspectratio',
  'text-anchor',
  'font-size',
  'font-family',
  'font-weight',
  'font-style',
  'letter-spacing',
  'fill-opacity',
  'stroke-opacity',
  'stroke-miterlimit',
  'dx',
  'dy',
  'rotate',
  'patternunits',
  'patterntransform',
];

const SVG_PAINT_ATTRIBUTES = ['fill', 'stroke', 'clip-path', 'mask'];

const IMAGE_DATA_URL = /^data:image\/(jpeg|png|webp|gif|svg\+xml)[;,]/i;

// What could load something or hide it behind an escape. A backslash covers
// `\75rl(`, so the check needs no CSS decoding here.
const UNSAFE_INLINE_STYLE = /[<>{}@\\]|\/\*|url\(|image-set\(|expression\(/i;

/**
 * The only inline style with url() that may reach a rendered page: the baked
 * picture of a background scene spot (see scene-inject.util.ts), on an element
 * marked data-scene, and nothing else in the value.
 */
const SCENE_BACKGROUND_STYLE =
  /^--scene:url\(data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}\)$/;

/** The one rule for an inline style, used when saving and when rendering. */
export const isUnsafeInlineStyle = (style: string): boolean =>
  UNSAFE_INLINE_STYLE.test(style);

const TABLE_PRESENTATION_ATTRIBUTES = [
  'width',
  'height',
  'align',
  'valign',
  'border',
  'cellpadding',
  'cellspacing',
  'bgcolor',
];

/**
 * Sanitizes final rendered HTML, the last step of every server render. It
 * drops anything outside the allowlist, so a hostile value that reached the
 * output through a helper or a data field cannot run.
 */
export function sanitizeRenderedHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [...ALLOWED_TAGS, ...SVG_CAMEL_CASE_TAGS],
    allowedAttributes: {
      '*': GLOBAL_ATTRIBUTES,
      a: ['href', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height'],
      td: [
        'colspan',
        'rowspan',
        'scope',
        'headers',
        ...TABLE_PRESENTATION_ATTRIBUTES,
      ],
      th: [
        'colspan',
        'rowspan',
        'scope',
        'headers',
        ...TABLE_PRESENTATION_ATTRIBUTES,
      ],
      table: TABLE_PRESENTATION_ATTRIBUTES,
      tr: TABLE_PRESENTATION_ATTRIBUTES,
      tbody: TABLE_PRESENTATION_ATTRIBUTES,
      thead: TABLE_PRESENTATION_ATTRIBUTES,
      tfoot: TABLE_PRESENTATION_ATTRIBUTES,
      details: ['open'],
      ins: ['cite', 'datetime'],
      del: ['cite', 'datetime'],
      label: ['for'],
      font: ['color', 'face', 'size'],
      ol: ['start', 'reversed', 'type'],
      li: ['value'],
      time: ['datetime'],
      blockquote: ['cite'],
      q: ['cite'],
      col: ['span', ...TABLE_PRESENTATION_ATTRIBUTES],
      colgroup: ['span', ...TABLE_PRESENTATION_ATTRIBUTES],
      ...Object.fromEntries(
        [...SVG_TAGS, ...SVG_CAMEL_CASE_TAGS].map((tag) => [
          tag,
          SVG_ATTRIBUTES,
        ]),
      ),
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['data'] },
    allowProtocolRelative: false,
    // Defaults plus the elements whose text is not content
    nonTextTags: [
      'script',
      'style',
      'textarea',
      'option',
      'xmp',
      'title',
      'iframe',
      'object',
      'embed',
    ],
    // <path/> and <circle/> must close themselves, as the browser does in <svg>
    parser: { decodeEntities: true, recognizeSelfClosing: true },
    // Checked whole in the transform below, not property by property
    parseStyleAttributes: false,
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', {
        target: '_blank',
        rel: 'noopener noreferrer',
      }),
      // Even a relative src would call the app with the viewer's cookies
      img: (tagName, attribs) => {
        if (attribs.src !== undefined && !IMAGE_DATA_URL.test(attribs.src)) {
          delete attribs.src;
        }
        return { tagName, attribs };
      },
      '*': (tagName, attribs) => {
        if (
          attribs.style &&
          isUnsafeInlineStyle(attribs.style) &&
          !(
            attribs['data-scene'] !== undefined &&
            SCENE_BACKGROUND_STYLE.test(attribs.style)
          )
        ) {
          delete attribs.style;
        }
        for (const name of SVG_PAINT_ATTRIBUTES) {
          const value = attribs[name];
          if (value === undefined) continue;
          // url(#id) points inside the svg, anything else loads something. A
          // backslash is an escape, as in u\72l(, and no paint needs one.
          if (value.includes('\\') || /url\((?!['"]?#)/.test(cleanUrl(value))) {
            delete attribs[name];
          }
        }
        return { tagName, attribs };
      },
    },
  });
}
