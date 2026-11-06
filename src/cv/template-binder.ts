import * as Handlebars from 'handlebars';
import { Parser } from 'htmlparser2';

/**
 * Adds the attributes the inline editor needs (data-editable, data-path,
 * data-deletable-item, data-editable-image) to template source, from the
 * Handlebars expressions alone. Authors write plain HTML, CSS and {{fields}}.
 * The app runs this when it composes a template, so stored source stays as
 * written and a change here reaches every template. Pure: no database.
 *
 * It never refuses or restructures a design. What it cannot place safely it
 * leaves unbound, and the template check reports that field.
 */

type Stmt = hbs.AST.Statement;
type Expr = hbs.AST.Expression;
type Mustache = hbs.AST.MustacheStatement;
type Block = hbs.AST.BlockStatement;
type Path = hbs.AST.PathExpression;
type Pos = hbs.AST.Position;

/** Helpers that print their one argument, so the field is that argument. */
const VALUE_HELPERS = new Set(['formatDate', 'toLowerCase']);

/**
 * The CV sections that are one value or one object, not a list: a loop over
 * one has no items to point at. As CV_SINGLETON_SECTION_KEYS in cv-fields.ts,
 * a literal for the reason PHOTO_IMG is one.
 */
const SINGLETON_SECTIONS = new Set(['about_me', 'summary', 'skills']);

/** Every section a layout can place, as CV_SECTION_KEYS in cv-fields.ts. */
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
];

/** A path part the binder will put in an attribute. */
const SAFE_PART = /^[A-Za-z0-9_$-]+$/;
const FORBIDDEN_PARTS = new Set(['__proto__', 'constructor', 'prototype']);

/** Text of these elements is not content the editor can edit. */
const NO_BIND = new Set(['style', 'script', 'title', 'textarea']);

/** A <span> here would break the HTML, so a value that needs one stays unbound. */
const NO_WRAP = new Set([
  'option',
  'select',
  'optgroup',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'colgroup',
]);

/** Table parts: a <div> wrapper around loop roots is invalid among them. */
const TABLE_PARTS = new Set([
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'caption',
  'colgroup',
  'col',
]);

/** A <div> inside these would close or break them, so the wrapper is a <span>. */
const INLINE_PARENTS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'span',
  'a',
  'b',
  'i',
  'em',
  'strong',
  'small',
  'u',
  's',
  'label',
  'q',
  'cite',
  'code',
  'mark',
  'sub',
  'sup',
  'time',
  'abbr',
  'dt',
]);

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

/** Block and comment tags that print nothing, so they do not count as content. */
const CONTROL =
  /\{\{!--[\s\S]*?--\}\}|\{\{![^}]*\}\}|<!--[\s\S]*?-->|\{\{~?[#/^][^}]*\}\}|\{\{~?\s*else\b[^}]*\}\}/g;

interface Scope {
  /** Path of the current context, '' at the root. */
  base: string;
  /** Block params in reach, name to the path they stand for. */
  params: Map<string, string>;
  parent: Scope | null;
  /** How many {{#each}} are open. */
  loopDepth: number;
  /** The context cannot be named, so relative paths are not bound. */
  dead: boolean;
  loop: Loop | null;
}

interface Loop {
  /** Just after the opening tag of the block, and the start of {{else}} or the closing tag. */
  openEnd: number;
  closeStart: number;
  /** Item path, with the markers for its own and outer indexes. */
  path: string;
}

interface Found {
  start: number;
  end: number;
  path: string;
  loop: Loop | null;
}

interface El {
  name: string;
  start: number;
  nameEnd: number;
  openEnd: number;
  closeStart: number;
  parent: El | null;
  attribs: Record<string, string>;
  /** This element or one above it is in NO_BIND. */
  noBind: boolean;
  /** SVG text cannot be edited in place; <foreignObject> holds HTML again. */
  inSvg: boolean;
  /** An element above this one is wired by the author. */
  editableAbove: boolean;
}

const IDX = /<<IDX:(\d+)>>/g;

/** Index markers become the {{@index}} the attribute needs at this loop depth. */
const withIndexes = (path: string, depth: number): string =>
  path.replace(IDX, (_, level: string) => {
    return `{{@${'../'.repeat(depth - Number(level))}index}}`;
  });

function resolve(node: Expr | undefined, scope: Scope): string | null {
  if (!node || node.type !== 'PathExpression') return null;
  const path = node as Path;
  // @root.a.b is the top-level path a.b wherever it stands; no other @ value is bound
  const fromRoot =
    path.data && path.depth === 0 && path.original.startsWith('@root.');
  if (path.data && !fromRoot) return null;
  const parts = (fromRoot ? path.parts.slice(1) : path.parts).map(String);
  if (parts.some((p) => FORBIDDEN_PARTS.has(p) || !SAFE_PART.test(p))) {
    return null;
  }
  if (fromRoot) return parts.join('.');
  if (path.depth === 0 && parts.length > 0 && scope.params.has(parts[0])) {
    return [scope.params.get(parts[0]), ...parts.slice(1)].join('.');
  }
  let at = scope;
  for (let d = 0; d < path.depth && at.parent; d++) at = at.parent;
  if (at.dead) return null;
  if (parts.length === 0) return at.base || null;
  return at.base ? `${at.base}.${parts.join('.')}` : parts.join('.');
}

/**
 * The last index below `length` where `holds` is true, for a `holds` that is
 * true up to some index and false after it; -1 when it is never true. The
 * lookups below run once per expression, so they search instead of scanning.
 */
function lastWhere(length: number, holds: (index: number) => boolean): number {
  let low = 0;
  let high = length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (holds(mid)) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

/**
 * Finds the element of the source that holds a position between its tags,
 * innermost: the last one opened that has not closed yet. A max tree over the
 * closing positions finds it without scanning every element.
 */
function innermostFinder(elements: El[]): (pos: number) => El | undefined {
  let size = 1;
  while (size < elements.length) size *= 2;
  const closes = new Array<number>(2 * size).fill(-1);
  elements.forEach((el, i) => (closes[size + i] = el.closeStart));
  for (let i = size - 1; i > 0; i--) {
    closes[i] = Math.max(closes[2 * i], closes[2 * i + 1]);
  }
  /** The rightmost index up to `last` whose element closes after `pos`. */
  const search = (
    node: number,
    from: number,
    to: number,
    last: number,
    pos: number,
  ): number => {
    if (from > last || closes[node] <= pos) return -1;
    if (from === to) return from;
    const mid = (from + to) >> 1;
    const right = search(2 * node + 1, mid + 1, to, last, pos);
    return right >= 0 ? right : search(2 * node, from, mid, last, pos);
  };
  return (pos) => {
    // Tags end before the next one starts, so this is a prefix of the elements
    const last = lastWhere(elements.length, (i) => elements[i].openEnd <= pos);
    return elements[search(1, 0, size - 1, last, pos)];
  };
}

export function bindTemplateSource(source: string): string {
  let ast: hbs.AST.Program;
  try {
    ast = Handlebars.parse(source);
  } catch {
    // Rendering reports the error
    return source;
  }

  // Handlebars counts \r\n, \n and a lone \r as one line break each
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n' || (source[i] === '\r' && source[i + 1] !== '\n')) {
      lineStarts.push(i + 1);
    }
  }
  const at = (p: Pos) => lineStarts[p.line - 1] + p.column;

  const found: Found[] = [];
  const loops: Loop[] = [];

  const walk = (body: Stmt[], scope: Scope) => {
    for (const node of body) {
      if (node.type === 'MustacheStatement') {
        const m = node as Mustache;
        if (m.path.type !== 'PathExpression') continue;
        let target: Expr = m.path;
        let key = '';
        if (m.params.length > 0) {
          const helper = (m.path as Path).original;
          const keyed = m.params[1];
          if (
            helper === 'lookup' &&
            m.params.length === 2 &&
            keyed.type === 'StringLiteral'
          ) {
            // {{lookup about_me "photo"}} prints the field about_me.photo
            key = (keyed as hbs.AST.StringLiteral).value;
            if (FORBIDDEN_PARTS.has(key) || !SAFE_PART.test(key)) continue;
          } else if (!VALUE_HELPERS.has(helper) || m.params.length !== 1) {
            // Two dates in one spot are two fields: left for the check to report
            continue;
          }
          target = m.params[0];
        }
        const base = resolve(target, scope);
        const full = base && key ? `${base}.${key}` : base;
        if (full) {
          found.push({
            start: at(m.loc.start),
            end: at(m.loc.end),
            path: withIndexes(full, scope.loopDepth),
            loop: scope.loop,
          });
        }
      } else if (node.type === 'BlockStatement') {
        const block = node as Block;
        const name = block.path.original;
        const resolved = resolve(block.params[0], scope);
        const blockParams = block.program.blockParams ?? [];
        if (name === 'each') {
          // A loop over a singleton section has no list items to point at
          const arg =
            resolved && SINGLETON_SECTIONS.has(resolved) ? null : resolved;
          const loopDepth = scope.loopDepth + 1;
          // Never the author's index name: an inner loop may reuse it
          const index = `<<IDX:${loopDepth}>>`;
          const item = arg ? `${arg}.${index}` : '';
          const params = new Map(scope.params);
          if (arg && blockParams[0]) params.set(blockParams[0], item);
          // {{else}} of an each is outside the loop
          const blockStart = at(block.loc.start);
          const blockEnd = at(block.loc.end);
          const openEnd = source.indexOf('}}', blockStart) + 2;
          // The else tag follows the last statement of the loop body, whether
          // it is {{else}}, {{else if}} or {{else}} with nothing after it
          const bodyEnd = block.program.body.at(-1)?.loc.end;
          const loop: Loop = {
            openEnd,
            closeStart: block.inverse
              ? source.indexOf('{{', bodyEnd ? at(bodyEnd) : openEnd)
              : source.lastIndexOf('{{', blockEnd - 1),
            path: arg ? withIndexes(item, loopDepth) : '',
          };
          if (arg) loops.push(loop);
          walk(block.program.body, {
            base: item,
            params,
            parent: scope,
            loopDepth,
            dead: !arg,
            loop,
          });
          if (block.inverse) walk(block.inverse.body, scope);
        } else if (name === 'with') {
          const params = new Map(scope.params);
          if (resolved && blockParams[0]) params.set(blockParams[0], resolved);
          walk(block.program.body, {
            base: resolved ?? '',
            params,
            parent: scope,
            loopDepth: scope.loopDepth,
            dead: !resolved,
            loop: scope.loop,
          });
          if (block.inverse) walk(block.inverse.body, scope);
        } else {
          walk(block.program.body, scope);
          if (block.inverse) walk(block.inverse.body, scope);
        }
      }
    }
  };
  walk(ast.body, {
    base: '',
    params: new Map(),
    parent: null,
    loopDepth: 0,
    dead: false,
    loop: null,
  });
  if (found.length === 0 && loops.length === 0) return source;

  // Every element with its tag positions, and the comments, from the HTML parser
  const elements: El[] = [];
  const comments: [number, number][] = [];
  const stack: El[] = [];
  const parser: Parser = new Parser(
    {
      onopentag(name, attribs) {
        const start = parser.startIndex;
        const parent = stack[stack.length - 1] ?? null;
        const el: El = {
          name,
          start,
          nameEnd: start + 1 + name.length,
          openEnd: parser.endIndex + 1,
          closeStart: -1,
          parent,
          attribs,
          noBind: NO_BIND.has(name) || (parent?.noBind ?? false),
          inSvg:
            name === 'svg' ||
            ((parent?.inSvg ?? false) &&
              parent?.name.toLowerCase() !== 'foreignobject'),
          editableAbove:
            parent !== null &&
            (parent.editableAbove ||
              parent.attribs['data-editable'] !== undefined),
        };
        elements.push(el);
        stack.push(el);
      },
      onclosetag() {
        const el = stack.pop();
        if (!el) return;
        const selfClosed = source[el.openEnd - 2] === '/';
        if (VOID.has(el.name) || selfClosed) el.closeStart = el.openEnd;
        else if (parser.startIndex >= el.openEnd) {
          el.closeStart = parser.startIndex;
        } else el.closeStart = source.length;
      },
      oncomment() {
        comments.push([parser.startIndex, parser.endIndex]);
      },
    },
    {},
  );
  parser.write(source);
  parser.end();
  for (const el of stack) el.closeStart = source.length;

  // Tags and comments never overlap and are in source order
  const inTag = (pos: number) => {
    const el =
      elements[lastWhere(elements.length, (i) => elements[i].start < pos)];
    return el && pos < el.openEnd ? el : undefined;
  };
  const inComment = (pos: number) => {
    const at =
      comments[lastWhere(comments.length, (i) => comments[i][0] <= pos)];
    return at !== undefined && pos <= at[1];
  };
  const has = (el: El, attr: string) => el.attribs[attr] !== undefined;

  // Edits: attributes at the end of a tag name, wrappers around text
  const attrs = new Map<number, string[]>();
  const addAttr = (el: El, attr: string) => {
    const list = attrs.get(el.nameEnd) ?? [];
    list.push(attr);
    attrs.set(el.nameEnd, list);
  };
  const pending = (el: El, prefix: string) =>
    (attrs.get(el.nameEnd) ?? []).some((a) => a.startsWith(prefix));
  /** At one position: span ends, wrapper ends, wrapper starts, span starts. */
  const inserts: {
    pos: number;
    rank: number;
    text: string;
    /** For a span that is its loop's whole item. */
    itemOf?: Loop;
    /** Source up to here is dropped: the space a ~ strips. */
    skipTo?: number;
  }[] = [];
  // A ~ strips the whitespace next to its tag when Handlebars renders, but an
  // element we put in between would keep it, so the whitespace is dropped here
  const skipSpaceBefore = (pos: number) => {
    let from = pos;
    while (from > 0 && /\s/.test(source[from - 1])) from--;
    if (from < pos)
      inserts.push({ pos: from, rank: -1, text: '', skipTo: pos });
  };
  const skipSpaceAfter = (pos: number) => {
    let to = pos;
    while (to < source.length && /\s/.test(source[to])) to++;
    if (to > pos) inserts.push({ pos, rank: -1, text: '', skipTo: to });
  };

  // The element each value sits in as text (not in a tag or a comment)
  const innermost = innermostFinder(elements);
  const hosts = found.map((expr) =>
    inComment(expr.start) || inTag(expr.start)
      ? undefined
      : innermost(expr.start),
  );
  const textStarts = found
    .filter((_, i) => hosts[i])
    .map((expr) => expr.start)
    .sort((a, b) => a - b);
  const textValuesBefore = (pos: number) =>
    lastWhere(textStarts.length, (i) => textStarts[i] < pos) + 1;

  /**
   * Whether a loop body prints anything beside its one root element: text, or
   * a value. Looks only at what lies between the root and the loop's ends, so
   * the whole body is read once.
   */
  const hasLooseContent = (loop: Loop, root: El): boolean => {
    const noCloseTag = VOID.has(root.name) || source[root.openEnd - 2] === '/';
    const closeTagEnd =
      !noCloseTag && source.startsWith('</', root.closeStart)
        ? source.indexOf('>', root.closeStart) + 1 || source.length
        : root.closeStart;
    const covered: [number, number][] = [[root.start, closeTagEnd]];
    for (
      let i = lastWhere(comments.length, (j) => comments[j][0] < loop.openEnd);
      ++i < comments.length && comments[i][0] < loop.closeStart;
    ) {
      covered.push([comments[i][0], comments[i][1] + 1]);
    }
    covered.sort((a, b) => a[0] - b[0]);
    covered.push([loop.closeStart, loop.closeStart]);
    let cursor = loop.openEnd;
    for (const [from, to] of covered) {
      const gap = source.slice(cursor, Math.min(from, loop.closeStart));
      if (gap.replace(CONTROL, '').trim() !== '') return true;
      cursor = Math.max(cursor, to);
    }
    return false;
  };

  /** Each loop's value spans that are its whole item. */
  const itemSpans = new Map<Loop, (typeof inserts)[number][]>();

  for (const [index, expr] of found.entries()) {
    if (inComment(expr.start)) continue;
    const tag = inTag(expr.start);
    if (tag) {
      // Only <img src="{{field}}"> (or src={{field}}) binds; other attribute values stay as written
      // What src needs sits right before the value and has no braces, so the
      // text from the last brace on is enough (the whole tag made a tag with
      // thousands of values slow)
      const before =
        tag.name === 'img'
          ? source.slice(
              Math.max(tag.start, source.lastIndexOf('}', expr.start - 1) + 1),
              expr.start,
            )
          : '';
      const after = source.slice(expr.end);
      // Not data-src or any other name that ends in src
      const quoted =
        /(?<![\w:-])src\s*=\s*["']\s*$/i.test(before) && /^\s*["']/.test(after);
      const bare =
        /(?<![\w:-])src\s*=\s*$/i.test(before) && /^(\s|\/?>)/.test(after);
      if (
        tag.name === 'img' &&
        (quoted || bare) &&
        !has(tag, 'data-path') &&
        !has(tag, 'data-editable') &&
        !has(tag, 'data-editable-image') &&
        !pending(tag, 'data-path')
      ) {
        addAttr(tag, 'data-editable-image');
        addAttr(tag, `data-path="${expr.path}"`);
      }
      continue;
    }

    const el = hosts[index];
    if (el?.noBind) continue;
    // contentEditable does nothing on SVG text, so no path is offered for it
    if (el?.inSvg) continue;
    // Already wired by the author: left exactly as it is
    if (el && has(el, 'data-editable')) continue;
    if (el?.editableAbove) continue;

    // The element can carry the path only when it sits inside the same loop
    const inside =
      !expr.loop ||
      (el !== undefined &&
        el.start >= expr.loop.openEnd &&
        el.closeStart <= expr.loop.closeStart);
    // Another value in the element, at any depth, stays beside this one. So
    // the text is read only when this is the one value in it, and then no two
    // reads overlap (reading it for each of thousands made an element slow)
    let rest = 'outside';
    if (el) {
      const inner = source.slice(el.openEnd, el.closeStart);
      rest =
        textValuesBefore(el.closeStart) - textValuesBefore(el.openEnd) > 1
          ? 'other value'
          : (
              inner.slice(0, expr.start - el.openEnd) +
              inner.slice(expr.end - el.openEnd)
            )
              .replace(CONTROL, '')
              .trim();
    }
    if (el && inside && rest === '') {
      // An element wired with a path alone is left as it is
      if (!has(el, 'data-path') && !pending(el, 'data-path')) {
        addAttr(el, 'data-editable');
        addAttr(el, `data-path="${expr.path}"`);
      }
      continue;
    }

    // Beside other content: its own span, where HTML allows one
    if (el && NO_WRAP.has(el.name)) continue;
    const span = {
      pos: expr.start,
      rank: 3,
      text: `<span data-editable data-path="${expr.path}">`,
      itemOf: expr.loop?.path === expr.path ? expr.loop : undefined,
    };
    inserts.push(span);
    if (span.itemOf) {
      itemSpans.set(span.itemOf, [...(itemSpans.get(span.itemOf) ?? []), span]);
    }
    inserts.push({ pos: expr.end, rank: 0, text: '</span>' });
    // {{~x~}} strips the space beside it, but the span now stands between
    if (source[expr.start + 2] === '~') skipSpaceBefore(expr.start);
    if (source[expr.end - 3] === '~') skipSpaceAfter(expr.end);
  }

  // Last first, so an inner loop claims a root it shares with an outer one
  for (const loop of [...loops].reverse()) {
    if (inTag(loop.openEnd) || inComment(loop.openEnd)) continue;
    const roots: El[] = [];
    for (
      let i =
        lastWhere(elements.length, (j) => elements[j].start < loop.openEnd) + 1;
      i < elements.length && elements[i].start < loop.closeStart;
      i++
    ) {
      const e = elements[i];
      if (!(e.parent && e.parent.start >= loop.openEnd)) roots.push(e);
    }
    if (roots.length === 0) {
      // {{#each tags}}{{this}}, {{/each}}: the value's own span is the item
      const spans = itemSpans.get(loop) ?? [];
      if (spans.length === 1) {
        spans[0].text = spans[0].text.replace(
          'data-editable',
          'data-deletable-item data-editable',
        );
      }
      continue;
    }
    // Marked by the author: kept as written, but a root with no path gets the
    // item path, or the editor would report an id that does not exist
    const marked = roots.filter((r) => has(r, 'data-deletable-item'));
    if (marked.length > 0) {
      for (const root of marked) {
        if (!has(root, 'data-path') && !pending(root, 'data-path')) {
          addAttr(root, `data-path="${loop.path}"`);
        }
      }
      continue;
    }
    if (roots.some((r) => pending(r, 'data-deletable-item'))) continue;
    if (roots[0].noBind) continue;

    const mark = (root: El) => {
      addAttr(root, 'data-deletable-item');
      if (!has(root, 'data-path') && !pending(root, 'data-path')) {
        addAttr(root, `data-path="${loop.path}"`);
      }
    };
    const among = roots[0].parent;
    const inTable =
      (among !== null && TABLE_PARTS.has(among.name)) ||
      roots.some((r) => TABLE_PARTS.has(r.name));
    if (inTable) {
      // Known limit: a table cannot hold a wrapper, so only the first root of
      // each item is marked and deleting an item removes just that row
      mark(roots[0]);
    } else if (roots.length === 1 && !hasLooseContent(loop, roots[0])) {
      mark(roots[0]);
    } else {
      // Several roots, or one with text or a value beside it: the item is the
      // wrapper, or deleting it would leave the rest behind
      let tag = 'div';
      if (among?.inSvg && among.name.toLowerCase() !== 'foreignobject')
        tag = 'g';
      else if (among && INLINE_PARENTS.has(among.name)) tag = 'span';
      inserts.push({
        pos: loop.openEnd,
        rank: 2,
        text: `<${tag} data-deletable-item data-path="${loop.path}" style="display:contents">`,
      });
      inserts.push({ pos: loop.closeStart, rank: 1, text: `</${tag}>` });
      if (source[loop.openEnd - 3] === '~') skipSpaceAfter(loop.openEnd);
      if (source[loop.closeStart + 2] === '~') skipSpaceBefore(loop.closeStart);
    }
  }

  for (const [pos, list] of attrs) {
    inserts.push({ pos, rank: 0, text: ` ${list.join(' ')}` });
  }
  inserts.sort((a, b) => a.pos - b.pos || a.rank - b.rank);
  let out = '';
  let cursor = 0;
  for (const insert of inserts) {
    out += source.slice(cursor, insert.pos) + insert.text;
    cursor = Math.max(cursor, insert.skipTo ?? insert.pos);
  }
  return out + source.slice(cursor);
}

/**
 * The photo field, as CV_PHOTO_FIELD in cv-fields.ts. A literal here: that
 * file pulls in the agent schemas, and prisma/seed.ts imports this one under
 * plain ts-node.
 */
const PHOTO_IMG = /<img\b[^>]*\bdata-path="about_me\.photo"/i;

/**
 * A layout's section placeholder, the form TemplateCompositionService
 * replaces. A section the layout does not place is never rendered.
 */
const PLACEHOLDER = new RegExp(
  `\\{\\{#>\\s*section\\s+"(${SECTION_KEYS.join('|')})"\\s*\\}\\}\\{\\{\\/section\\}\\}`,
  'g',
);

/**
 * Whether a template has a photo spot: an <img> the binder ties to the photo
 * field, in the layout or in a section the layout places.
 */
export function hasPhotoSpot(
  layoutHtml: string,
  sections: Record<string, string>,
): boolean {
  const placed = new Set(
    [...layoutHtml.matchAll(PLACEHOLDER)].map((m) => m[1]),
  );
  return [
    layoutHtml,
    ...Object.entries(sections)
      .filter(([name]) => placed.has(name))
      .map(([, source]) => source),
  ].some((source) => PHOTO_IMG.test(bindTemplateSource(source)));
}
