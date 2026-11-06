# What saving refuses, and what the check reports

Every write to a template file is validated before it is stored. A failed write stores nothing and returns the errors below as text. Fix every error and write again. After a write, `/templates/<id>/check.md` tells you whether the template shows and can edit every field. The user never sees either, so do not report them as problems.

Sources: `template-write.service.ts`, `layout-validation.service.ts`, `css-validation.service.ts`, `template-safety.ts`, `template-check.service.ts`, `template-check.util.ts`, `template-binder.ts`.

## Who may write

- Only the template's owner can write it, and not a public one. A public template, or another user's, fails with `Template '<id>' is read-only: it is public or belongs to another user. To adapt it, create a new template with create_template, read its files and write adapted copies into the new one.` You can read those templates.
- To adapt one: create_template for a new template, read the source files, and write adapted copies into the new template.
- `preview.png` and the later pages fail with `preview.png is read-only; the preview files are rendered from the template`. `check.md` fails with `check.md is read-only; it is the result of checking the template. Change the template files and read it again`.
- Only these paths can be written: layout.hbs, styles.css, variables.json, sections/<key>.hbs and sections/<key>.css. Anything else fails with `Error: '<file>' is not a template file. Writable files: layout.hbs, styles.css, variables.json, sections/<key>.hbs and sections/<key>.css, where <key> is one of about_me, summary, experience, education, projects, skills, certifications, awards, publications, volunteer_experience, languages.` A section file does not exist until you write it.
- Size: the whole template (layout, sections, CSS and variables together) may be 200 KB. A write that would pass it fails with `The template would be <N> KB with this write, over the 200 KB limit for a whole template. Shorten <file> or remove content from other files, then try again.`
- Writing variables.json fills in missing layout.page defaults (15mm margins, section breaks allowed, item breaks not allowed).

## layout.hbs

A refused layout returns `Layout validation failed:` and a numbered list, then `Fix these issues and try again.` The list holds any of:

1. **An element with class `cv-container`.** The class must be a whole class name, so `class="cv cv-container"` passes and `class="cv-container-x"` does not. The page margins go on this element. Error: `The layout needs one outer element with class "cv-container" (for example <div class="cv-container">): the editor puts the page margins and page breaks on it.`
2. **HTML that parses.** Error: `HTML parsing error: <message>`.
3. **Handlebars that parses.** Error: `Handlebars syntax error: <message>`. `||` and `&&` do not work inside `{{#if}}`; the message says so. Use the helpers: `{{#if (or a b)}}`, `{{#if (and a b)}}`, `{{#if (not a)}}`, `{{#if (eq a "x")}}`.
4. **Safe markup and Handlebars**, the same rules as sections (below).

Nothing else is required of a layout. It does not need placeholders and it may print fields. A section with no placeholder is simply not on the page, and the check then reports its fields as missing.

Write a placeholder exactly as `{{#> section "key"}}{{/section}}`, with nothing between the two tags; composition recognises no other form. Placeholders next to each other, with only whitespace or comments between them, form a run (one column) that renders in the CV's own section order. Text or markup between two placeholders ends the run: the second placeholder starts a new run, and each run is ordered on its own, so a section never moves past that text. A comment between two placeholders stays with the section that follows it. Put wrappers (columns, grids) around runs, not between the sections of a run.

## sections/<key>.hbs

The key must be one of the 11 section keys. A refused section returns `Validation failed for sections/<key>.hbs.` then `Errors:` and a numbered list, then `Fix these issues and try again.` The list holds Handlebars syntax errors and the safe markup rules below. There are no rules about where fields go, how many to an element, or whether a list uses `{{#each}}`.

## Safe markup and Handlebars (layout and sections)

Markup:
- **Elements.** Allowed: `address, article, aside, footer, header, h1 to h6, hgroup, main, nav, section, blockquote, dd, div, dl, dt, figcaption, figure, hr, li, menu, ol, p, pre, ul, a, abbr, b, bdi, bdo, br, cite, code, data, dfn, em, i, kbd, mark, q, rb, rp, rt, rtc, ruby, s, samp, small, span, strong, sub, sup, time, u, var, wbr, caption, col, colgroup, table, tbody, td, tfoot, th, thead, tr, img, details, summary, ins, del, label, center, font, big, tt, strike`, and the SVG shapes `svg, g, path, circle, ellipse, rect, line, polyline, polygon, defs, lineargradient, radialgradient, stop, clippath, mask, text, tspan, pattern`. `html`, `head`, `body`, `title` and `meta` pass as wrappers. So `<style>`, `<script>`, `<link>`, `<iframe>`, `<form>`, `<input>`, `<button>` and media elements are refused. Error: `The <x> element is not allowed. Remove it: templates may only use layout, text, table, img and basic SVG shape elements.` CSS goes in styles.css, not in a `<style>` element.
- **Event handlers.** Error: `The onclick attribute on <div> is an event handler and is not allowed. Remove it.` (any name starting with `on`).
- **`srcset`.** Error: `The srcset attribute on <img> is not allowed. Remove it.`
- **Inline styles are accepted** unless they hold something unsafe: `url(`, `image-set(`, `expression(`, a comment, a backslash, a brace, `<`, `>` or `@` (expressions are ignored when checking). Error: `The style attribute on <div> uses something unsafe in its CSS (url(), image-set(), expression(), a comment, an escape or a brace). Remove it, or put the styling in the CSS.` Prefer classes and the stylesheet: an inline value cannot be controlled by the style panel.
- **Link and image addresses.** `href`, `src` and `xlink:href` may not start with `javascript:`, `vbscript:` or `data:`. Error: `The href on <a> starts with "javascript:", which is not allowed. Use an http(s), mailto or tel link, or a {{...}} expression.` The one exception is `data:image/` on an `<img src>`. An `<img src>` must be exactly one `{{...}}` expression or a `data:image/` URL. Error: `An <img> src must be exactly one {{...}} expression (for example {{about_me.photo}}) or a data:image/ URL, not a literal URL and not an expression with text around it.` This is why the photo is the only picture a template can show from data.
- **Attribute names** cannot be built by an expression. Error: `The attribute name "on{{x}}" on <div> contains a Handlebars expression. Handlebars cannot build attribute names: write the name out, and put the expression in the value.`
- `<meta http-equiv>` is refused: `A <meta> element with http-equiv is not allowed. Remove it.`

Attributes outside a fixed list are removed when the CV is drawn, without an error. Kept: `class, id, title, role, lang, dir, hidden, style, data-*, aria-*`; `href, target, rel` on `<a>` (links open in a new tab); `src, alt, width, height` on `<img>`; the usual presentation and span attributes on tables, `<ol>`, `<li>`, `<time>`, `<label>`, `<details>` and a few more; and the common SVG attributes (`viewbox, d, fill, stroke, stroke-width, cx, cy, r, x, y, width, height, points, transform, offset, stop-color` and the like). An `<img src>` that is not a `data:image/` URL is removed too.

Handlebars:
- **Helpers.** A call with arguments, in an expression or a block, may only use the helpers in data-paths.md. Error: `The helper "lookup" is not available. Expressions with arguments may only use: each, if, unless, with, formatDate, ...` (`Blocks with arguments` for a block).
- **Partials and decorators.** Error: `Handlebars partials such as {{> name}} are not allowed in a template. Only {{#> section "key"}}{{/section}} is.` and, for a partial block that is not the section placeholder, `Handlebars partial blocks are not allowed in a template. Only {{#> section "key"}}{{/section}} is.` Decorators such as `{{#*inline}}` fail with `Handlebars decorators such as {{#*inline}} are not allowed in a template. Remove them.`
- **Prototype paths.** `__proto__`, `constructor`, `prototype` and the `__defineGetter__` family fail with `The expression "<x>" uses "<part>", which is not allowed in a template. Remove it.`

## styles.css and sections/<key>.css

A refused stylesheet returns `Global CSS validation failed.` (or `Section CSS validation failed for "<key>".`), `Errors:` and a numbered list, then `Fix these issues and try again.`

- **Valid CSS.** Error: `CSS syntax error: <message>`.
- **Safe CSS.** `@import` fails with `CSS @import is not allowed. Remove it.` `url()` may only hold `data:image/...` or `#id` (error: `CSS may only use url(data:image/...) or url(#id), found: <snippet>`). Also refused: `image-set()`, `src()`, `expression()`, the properties `behavior` and `-moz-binding`, and the text `</style` anywhere, comments and strings included. CSS escapes are decoded before this is checked.
- **Defined variables.** Every `var(--name)` must be a style variable (after kebab-case conversion) or a custom property that this template's CSS defines (`--rule: 1px;`). Error: `CSS variable '--x' is not defined in style_variables or in the template's CSS`. Write variables.json before the CSS that uses it. Composition runs the same check on the combined CSS, so deleting a variable that some CSS still uses breaks the template.

Warnings do not stop the write. They come back with the result:
- `<N> hardcoded color values (<examples>). They render fine, but the style panel cannot control them. Use var(--...) from style_variables to make them adjustable.` The same for sizes and bare numbers. A declaration that already holds a `var(` is not counted.
- `Style variable '--x' is defined but never used in CSS`. This is said once per variable each CSS file leaves unused. Ignore it.

## variables.json

- Valid JSON: `variables.json must be valid JSON: <message>`.
- A JSON object: `variables.json must be a JSON object with typography, colors and layout.`
- The three top-level objects `typography`, `colors` and `layout`, or `Style variables validation failed.` with `Invalid style variables structure. Must have typography, colors, and layout sections.`
- Values may not hold the characters `<`, `>`, `{`, `}`, `;`, `@` or a backslash, nor `/*`, `url(`, `image-set(`, `src(` or `expression(`, and keys may only hold letters, digits, underscore, dot and hyphen. The error names the value: `Style value "<path>" contains "<text>", which is not allowed in a style value. Use a plain CSS value such as #333333, 15mm or 'Inter', sans-serif.`
- Nested objects only. Dotted keys such as `"font_size.body"` are converted to nested objects, but write them nested. Values are strings or numbers. See style-variables.md.

## What the check reports (check.md)

The check puts the template together, fills a sample CV with a unique value in every field (every section on, two items in each list), draws it in Chrome at A4 width (794 px) with the template's CSS and variables, and looks for each value in the page text. For each field it asks whether the value is on the page, whether it can be seen, and whether editing it would change the right field. `check.md` is its report. It says `Every field shows on the page and can be edited.` when it passed, or lists what to change.

Field findings. Each is one bullet that names the field, with `*` for a list index (`awards.*.name`):

- **missing**: the value is not on the page. Cause: the field is not printed, its name is misspelled, its section has no placeholder in the layout, it sits in an `{{#if}}` that is false for a full CV, or it appears only inside an attribute. Fix: print it with a `{{field}}` as text, inside the `{{#each}}` of its list for a list field, and check the name against data-paths.md.
- **hidden**: the value is on the page but cannot be seen: zero size, `visibility: hidden`, `opacity` (own or inherited) near zero, or off the page. Cause: CSS. Fix: change the CSS. `display: none` is covered here too, since a hidden element has no size.
- **link_only**: the value appears only inside a link address (`<a href="{{url}}">link</a>`). Fix: print it as the link's text too: `<a href="{{url}}">{{url}}</a>`.
- **not_editable**: the value is shown but editing it would not change this field. The app wires editing from the Handlebars expressions, and it leaves unwired what it cannot place safely. Without a path named, the cause is a form it cannot wire: a helper that takes two values (`{{formatDate start end}}`), a `{{#with}}` or `{{#each}}` over a helper call such as `findByProperty`, or a path with an unusual part. Fix: print each value with its own plain `{{field}}`, one date per expression, and loop over the CV's own lists. With a path named (`it edits "<path>" instead`), the value sits in an element that edits another field. Cause: an editing attribute written by hand around it, a `joinArray` call, which writes its own path, or the app wiring this value under the other field because of how the layout nests them. Fix: remove any hand-written attributes (the app adds them), stop using `joinArray`, and print the value in its own element, outside the one that edits the other field.

Photo finding (only when the template prints the photo):

- **none**: the template has no photo spot. Fine.
- **ok**: the photo can be seen and replaced. Fine.
- **hidden**: the `<img>` has no size, is transparent, or is off the page. Fix: give it a width and a height in CSS.
- **covered**: another element is on top of the photo's centre and would take a click, or a box around the photo cuts it off, such as a fixed height with `overflow: hidden`. Fix: remove the overlay or give it `pointer-events: none`, or let the box grow.
- **not_editable**: the photo is shown but the app could not wire it. Fix: write the image as `<img src="{{about_me.photo}}">` (a class is fine), with no `data-path` or other editing attribute of its own.
- **as_text**: the photo field is printed as text or used outside `<img src>`. Fix: use it only as `<img src="{{about_me.photo}}">`.

Other lines:
- `The template does not compile: <message>`: the Handlebars cannot run. Fix what the message names.
- `The template throws on a CV with no content: <message>`: a helper fails when values are missing. Guard it with `{{#if}}`.
- `<N> of <M> list items cannot be deleted by the user (<paths>). The app marks each item of an {{#each}} itself, so one of these happened: a list item has a data-deletable-item or data-path of its own (remove it), the loop is over something that is not a list of the CV, or the app marked a field inside the item because the loop body has text or a value beside its element or more than one element. Keep each list item a single element that holds everything the item prints`: the app marks each item of an `{{#each}}` so the user can delete it. A hand-written `data-path` on an item breaks that, and so does a loop over something that is not a CV list. Keep the body of the loop a single root element where you can; with several roots the app wraps them, and in a table it marks only the first row of an item.
- `Warning: the page is <N> px wider than the 794 px A4 page. Narrow the layout so nothing sticks out.`: not a failure, but something sticks out of the page.
