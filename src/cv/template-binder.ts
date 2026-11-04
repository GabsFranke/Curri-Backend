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

/** The element of the source that holds `pos` between its tags, innermost. */
function innermost(elements: El[], pos: number): El | undefined {
  let found: El | undefined;
  for (const el of elements) {
    if (el.openEnd <= pos && pos < el.closeStart) found = el;
  }
  return found;
}

export function bindTemplateSource(source: string): string {
  let ast: hbs.AST.Program;
  try {
    ast = Handlebars.parse(source);
  } catch {
    // Rendering reports the error
    return source;
  }

  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') lineStarts.push(i + 1);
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
        if (m.params.length > 0) {
          // Two dates in one spot are two fields: left for the check to report
          if (
            !VALUE_HELPERS.has((m.path as Path).original) ||
            m.params.length !== 1
          ) {
            continue;
          }
          target = m.params[0];
        }
        const full = resolve(target, scope);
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
        const arg = resolve(block.params[0], scope);
        const blockParams = block.program.blockParams ?? [];
        if (name === 'each') {
          const loopDepth = scope.loopDepth + 1;
          const index = blockParams[1]
            ? `{{${blockParams[1]}}}`
            : `<<IDX:${loopDepth}>>`;
          const item = arg ? `${arg}.${index}` : '';
          const params = new Map(scope.params);
          if (arg && blockParams[0]) params.set(blockParams[0], item);
          // {{else}} of an each is outside the loop
          const blockStart = at(block.loc.start);
          const blockEnd = at(block.loc.end);
          const inverse = block.inverse?.body[0];
          const loop: Loop = {
            openEnd: source.indexOf('}}', blockStart) + 2,
            closeStart: inverse
              ? source.lastIndexOf('{{', at(inverse.loc.start) - 1)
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
          if (arg && blockParams[0]) params.set(blockParams[0], arg);
          walk(block.program.body, {
            base: arg ?? '',
            params,
            parent: scope,
            loopDepth: scope.loopDepth,
            dead: !arg,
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
        const el: El = {
          name,
          start,
          nameEnd: start + 1 + name.length,
          openEnd: parser.endIndex + 1,
          closeStart: -1,
          parent: stack[stack.length - 1] ?? null,
          attribs,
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

  const inTag = (pos: number) =>
    elements.find((e) => e.start < pos && pos < e.openEnd);
  const inComment = (pos: number) =>
    comments.some(([from, to]) => from <= pos && pos <= to);
  const chain = (el: El | undefined): El[] => {
    const out: El[] = [];
    for (let e = el; e; e = e.parent ?? undefined) out.push(e);
    return out;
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
  }[] = [];

  for (const expr of found) {
    if (inComment(expr.start)) continue;
    const tag = inTag(expr.start);
    if (tag) {
      // Only <img src="{{field}}"> (or src={{field}}) binds; other attribute values stay as written
      const before = source.slice(tag.start, expr.start);
      const after = source.slice(expr.end);
      const quoted =
        /\bsrc\s*=\s*["']\s*$/i.test(before) && /^\s*["']/.test(after);
      const bare = /\bsrc\s*=\s*$/i.test(before) && /^(\s|\/?>)/.test(after);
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

    const el = innermost(elements, expr.start);
    const ancestors = chain(el);
    if (ancestors.some((e) => NO_BIND.has(e.name))) continue;
    // Already wired by the author: left exactly as it is
    if (el && has(el, 'data-editable')) continue;
    if (ancestors.slice(1).some((e) => has(e, 'data-editable'))) continue;

    // The element can carry the path only when it sits inside the same loop
    const inside =
      !expr.loop ||
      (el !== undefined &&
        el.start >= expr.loop.openEnd &&
        el.closeStart <= expr.loop.closeStart);
    const inner = el ? source.slice(el.openEnd, el.closeStart) : '';
    const rest = el
      ? (
          inner.slice(0, expr.start - el.openEnd) +
          inner.slice(expr.end - el.openEnd)
        )
          .replace(CONTROL, '')
          .trim()
      : 'outside';
    if (el && inside && rest === '') {
      // An element wired with a path alone is left as it is
      if (!has(el, 'data-path') && !pending(el, 'data-path')) {
        addAttr(el, 'data-editable');
        addAttr(el, `data-path="${expr.path}"`);
      }
      continue;
    }

    // Beside other content: its own span, where HTML allows one
    const inSvg = ancestors.some((e) => e.name === 'svg');
    let wrapper = 'span';
    if (inSvg) {
      if (el?.name !== 'text' && el?.name !== 'tspan') continue;
      wrapper = 'tspan';
    } else if (el && NO_WRAP.has(el.name)) continue;
    inserts.push({
      pos: expr.start,
      rank: 3,
      text: `<${wrapper} data-editable data-path="${expr.path}">`,
      itemOf: expr.loop?.path === expr.path ? expr.loop : undefined,
    });
    inserts.push({ pos: expr.end, rank: 0, text: `</${wrapper}>` });
  }

  // Last first, so an inner loop claims a root it shares with an outer one
  for (const loop of [...loops].reverse()) {
    if (inTag(loop.openEnd) || inComment(loop.openEnd)) continue;
    const roots = elements.filter(
      (e) =>
        e.start >= loop.openEnd &&
        e.start < loop.closeStart &&
        !(e.parent && e.parent.start >= loop.openEnd),
    );
    if (roots.length === 0) {
      // {{#each tags}}{{this}}, {{/each}}: the value's own span is the item
      const spans = inserts.filter((i) => i.itemOf === loop);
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
    if (chain(roots[0]).some((e) => NO_BIND.has(e.name))) continue;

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
    if (roots.length === 1) {
      mark(roots[0]);
    } else if (inTable) {
      // Known limit: a table cannot hold a wrapper, so only the first root of
      // each item is marked and deleting an item removes just that row
      mark(roots[0]);
    } else {
      const tag = among && INLINE_PARENTS.has(among.name) ? 'span' : 'div';
      inserts.push({
        pos: loop.openEnd,
        rank: 2,
        text: `<${tag} data-deletable-item data-path="${loop.path}" style="display:contents">`,
      });
      inserts.push({ pos: loop.closeStart, rank: 1, text: `</${tag}>` });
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
    cursor = insert.pos;
  }
  return out + source.slice(cursor);
}

/**
 * The photo field, as CV_PHOTO_FIELD in cv-fields.ts. A literal here: that
 * file pulls in the agent schemas, and prisma/seed.ts imports this one under
 * plain ts-node.
 */
const PHOTO_IMG = /<img\b[^>]*\bdata-path="about_me\.photo"/;

/**
 * Whether a template has a photo spot: an <img> the binder ties to the photo
 * field, in the layout or in any section.
 */
export function hasPhotoSpot(
  layoutHtml: string,
  sections: Record<string, string>,
): boolean {
  return [layoutHtml, ...Object.values(sections)].some((source) =>
    PHOTO_IMG.test(bindTemplateSource(source)),
  );
}
