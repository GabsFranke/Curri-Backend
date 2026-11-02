# Validator rules

Every write to a template file is validated before it is stored. A failed write stores nothing and returns the errors below as text. Fix every error and write again. The user never sees these errors, so do not report them as problems.

Sources: `layout-validation.service.ts`, `section-validation.service.ts`, `auto-fix.service.ts`, `css-validation.service.ts`, `template-composition.service.ts`.

## Who may write

- Only the template's owner can write it. Writing a public template or another user's template fails with "Template ... is read-only: it is public or belongs to another user. Duplicate it to get a copy you can edit." You can read those templates.
- To adapt one: create_template for a new template, read the source files, and write adapted copies into the new template.
- preview.png is read-only.
- Only these paths can be written: layout.hbs, styles.css, variables.json, sections/<key>.hbs and sections/<key>.css. A section file does not exist until you write it.
- Writing variables.json fills in missing layout.page defaults (15mm margins, section breaks allowed, item breaks not allowed).

## layout.hbs

All checks must pass.

1. **All 11 placeholders.** Each of `about_me`, `summary`, `experience`, `education`, `projects`, `skills`, `certifications`, `awards`, `publications`, `volunteer_experience`, `languages` appears. Error: `Missing placeholder for section: <key>. Expected pattern: {{#> section "<key>"}}{{/section}}`.
2. **Write the placeholder exactly as `{{#> section "key"}}{{/section}}`**, with nothing between the two tags. The validator tolerates extra whitespace and content between them, but composition only recognizes the exact form, so anything else leaves the section out of the CV.
3. **Valid HTML.** Tags balanced and nested. Error: `HTML parsing error: ...`.
4. **No `data-path` attribute anywhere.** Error: `Layout should not contain data-path attributes. User data should be rendered in sections, not in the layout.` The name, title and contact details therefore live in the `about_me` section.
5. **No `{{#render_section`.** Error: `Layout should use {{#> section "name"}}{{/section}} partials.` Composition adds render_section itself, and it hides a section that is turned off or empty.
6. **An element with class `cv-container`.** The class must be a whole class name, so `class="cv cv-container"` passes and `class="cv-container-x"` does not. The editor puts the page margins and page breaks on this element only; without it the margins never apply. Error: `The layout needs one outer element with class "cv-container" (for example <div class="cv-container">): the editor puts the page margins and page breaks on it.`

Placeholders next to each other, with only whitespace or comments between them, form a run (one column). A run renders its sections in the CV's own section order, so users can reorder sections inside a column. Text or markup between two placeholders of a run is kept with the section that follows it. Put wrappers (columns, grids) around runs, not between the sections of a run.

## sections/<key>.hbs

The key must be one of the 11 section keys. First the auto-fix runs, then these checks.

Auto-fix (applied silently, listed in the result): replaces `{{..@index}}` and `{{../@index}}` with `{{@index}}`; adds `data-deletable-item` to the single root element of a loop; inserts `{{@index}}` in data-paths inside loops; wraps loose expressions in an editable span; adds `target="_blank"` and `rel` to links. It does not fix the errors below.

**All sections**
- **Handlebars compiles.** Error: `Handlebars syntax error: ...`. `||` and `&&` do not work inside `{{#if}}`. Use the helpers: `{{#if (or a b)}}`, `{{#if (and a b)}}`, `{{#if (not a)}}`, `{{#if (eq a "x")}}`.
- **Editability.** A plain expression such as `{{summary}}` or `{{job.job_title}}` must sit inside an element that has `data-editable`. A bare one-word expression inside an `{{#each}}` loop is a loop variable and is exempt. Control tags (`{{#if}}`, `{{else}}`, `{{@index}}`) are exempt. Error: `Expression {{x}} is not wrapped in a data-editable element (editability contract violation)`.
- **Rule of One.** Each `data-editable` element contains exactly one data expression. Two: `Element with data-path="..." contains 2 expressions, but should contain exactly one`. None: `... contains no expressions (should contain exactly one)`. A data expression is a plain path (`{{job_title}}`, `{{{description}}}`) or a helper call with one data path, such as `{{formatDate start_date}}`; literal arguments do not count. Print dates with `formatDate`, as the shipped templates do.
- **Valid data-paths.** Every element with a `data-path` attribute is checked, editable or not. Indexes (`{{@index}}`, `{{jobIndex}}`) are treated as wildcards. The path must be a field from data-paths.md. On a `data-deletable-item` container, the item path (`experience.{{jobIndex}}`, `projects.{{projIndex}}.highlights.{{highlightIndex}}`) is also valid, as in the shipped templates; anywhere else a path to an object or a whole item (`about_me`) is invalid. Error: `Invalid data-path="..." in section '<key>'. Did you mean: ...?`.
- **No inline styles.** Any `style="..."` attribute fails. Error: `Inline style attribute found on <tag>: ... All styling must be in CSS layer, not inline.` Use classes.

**List sections** (`experience`, `education`, `projects`, `certifications`, `awards`, `publications`, `volunteer_experience`, `languages`)
- At least one `{{#each}}`. Error: `Array section '<key>' should contain at least one {{#each}} loop`.
- The body of each loop is exactly one root element, and that element has `data-deletable-item`. Errors: `Empty content inside {{#each x}} loop`; `Content inside {{#each x}} must be wrapped in a single container with data-deletable-item`; `Container in {{#each x}} is missing 'data-deletable-item' attribute`.
- A data-path inside the loop that starts with the array name contains the loop index. With `{{#each experience}}` the index is `{{@index}}`. With `{{#each experience as |job jobIndex|}}` it is `{{jobIndex}}`. Error: `data-path="..." inside {{#each x}} loop is missing {{@index}} placeholder`.

**Single sections** (`summary`, `skills`; `about_me` is not on the validator's list, so it gets only the all-sections checks plus an "Unknown section type" warning, which is harmless)
- A loop at the top level may only run over a nested array with a dot in its name (`skills.categorized`, `about_me.links`). Error: `Singleton section '<key>' should not loop over top-level arrays`.
- Such a nested loop follows the same single-root, `data-deletable-item` and index rules as list sections.

## <key>.css and styles.css

- **Valid CSS.** Error: `CSS syntax error: ...`.
- **No hardcoded colors.** A declaration with no `var(...)` in its value and a hex, `rgb()`, `rgba()`, `hsl()` or `hsla()` color fails (`HARDCODED_COLOR`). Use `var(--colors-...)`.
- **No hardcoded sizes** in these properties: width, height, min-width, min-height, max-width, max-height, padding (and -top, -right, -bottom, -left), margin (and -top, -right, -bottom, -left), gap, row-gap, column-gap, font-size, line-height, border-width, border-radius, top, right, bottom, left, z-index, opacity, flex, flex-grow, flex-shrink, order. A value with a unit (px, rem, em, vh, vw) fails (`HARDCODED_SIZE`); a percentage such as `width: 100%` is not caught and passes. A bare number fails too (`HARDCODED_NUMERIC`), so `margin: 0`, `flex: 1` and `z-index: 1` fail. Keywords (`auto`, `none`, `inherit`) pass.
- **A declaration whose value contains `var(` is never checked for hardcoded values**, so `margin: 0 var(--layout-spacing-item)` passes. A fallback inside `var(--x, 4px)` is allowed.
- Properties outside that list (for example `border`, `box-shadow`, `font-weight`, `grid-template-columns`) are only checked for colors. `border-bottom: 1px solid var(--colors-border)` passes.
- **Every `var(--name)` must exist** in variables.json after kebab-case conversion. Error: `CSS variable '--x' is not defined in style_variables`, with suggestions. Write variables.json before the CSS that uses it.
- Variables that this CSS file does not use produce warnings only. Ignore them.
- Composition runs the same undefined-variable check on the combined CSS, so deleting a variable that some CSS still uses breaks the template.

## variables.json

- A JSON object with the three top-level objects `typography`, `colors` and `layout`. Error: `Invalid style variables structure. Must have typography, colors, and layout sections.`
- Nested objects only. Dotted keys such as `"font_size.body"` are converted to nested objects, but write them nested.
- Values are strings or numbers. See style-variables.md.
