---
name: template
description: Rules and file layout for creating and editing CV templates. Covers how a template is composed (layout with section placeholders, section partials, global CSS, section CSS, style variables), the editing contract that keeps CV text editable (data-editable, data-path, one expression per element, data-deletable-item, no inline styles), the /templates/<id>/ files you edit, and the validator rules that reject a write. Read before creating a template or changing any part of one.
metadata:
  include_tools: create_template list_available_templates list_user_templates get_template_by_id list_all_styles get_top_styles get_styles_by_names set_template_styles
---

# Templates

A template is the design of a CV. You edit it as files under `/templates/<templateId>/`, with the file tools (ls, read_file, write_file, edit_file, glob, grep). Use the templateId from the working context. `ls /templates/` lists the user's own templates and the public ones.

## How a template is composed

The CV page is built from these parts, in this order:

1. **Layout** (`layout.hbs`): the page structure, with one placeholder per section: `{{#> section "experience"}}{{/section}}`. It holds columns, grids and wrappers, and no user data. Its outer element has the class `cv-container` (`<div class="cv-container">`): the editor puts the page margins (`layout.page` in variables.json) and the page breaks on it. Add your own classes next to it when you need them, and set no padding on it.
2. **Section partials** (`sections/<key>.hbs`): the HTML of each section. Composition puts each one in place of its placeholder and wraps it so that a section the user turned off, or that is empty, is not shown.
3. **CSS**, combined in this order: font imports, the style variables as CSS custom properties, `styles.css` (global CSS), then each `sections/<key>.css`.
4. **Style variables** (`variables.json`): colors, fonts, sizes and spacing. Each becomes `var(--group-name)` in the CSS and a control in the user's editor.

The 11 section keys: `about_me`, `summary`, `experience`, `education`, `projects`, `skills`, `certifications`, `awards`, `publications`, `volunteer_experience`, `languages`. Write a partial for all 11 keys. A section whose partial is empty or missing renders nothing, so the user's content for it never shows on a CV that uses the template; leave one out only when the user asked for a template without it. A CV may not use every section, so the layout must still look right when sections are missing.

## Files

| File | Holds |
|---|---|
| `layout.hbs` | structure and the 11 placeholders |
| `sections/<key>.hbs` | one section's HTML (created when first written) |
| `sections/<key>.css` | CSS for that section |
| `styles.css` | global CSS: page, typography, shared classes |
| `variables.json` | style variables (`typography`, `colors`, `layout`) |
| `preview.png`, `preview-2.png`, ... | read-only: one image per page of the PDF the user downloads, filled with sample data; `ls` lists them |

Read a file before you change it. Use edit_file for small changes and write_file when you rewrite a file.

## The editing contract

The user edits the CV text directly on the page, so every value from the CV must be reachable. These rules hold in every section:

- Each element that shows CV data has `data-editable` and a `data-path` naming the field, and contains exactly one plain expression: `<p data-editable data-path="summary">{{summary}}</p>`.
- Inside a list, a path has the index: `experience.{{@index}}.job_title`. With `as |job jobIndex|`, use `{{jobIndex}}`.
- The body of an `{{#each}}` loop is one root element with `data-deletable-item`, so the user can delete an item. The root may carry the item path, for example `data-path="experience.{{jobIndex}}"`.
- No `style="..."` attributes. Styling goes in CSS.
- No data in the layout. Names and contact details belong in the `about_me` section.
- Each section's title is editable through `section_metadata.<key>.title`.
- Hide optional parts with `{{#if field}}`, so no label or separator is left behind.
- Only the valid data-paths are accepted. They are listed in data-paths.md.

Styling rules:
- Every color, size, spacing and font in CSS comes from a variable: `color: var(--colors-text-headings)`. Hardcoded colors and sizes are rejected. A variable must exist in variables.json before CSS uses it.
- Variables are the user's controls, so anything the user might want to change is a variable.
- One variable, one job. Use a variable only where its name says it applies, never because its value happens to fit or to get a value past the validator. Using `--layout-margins-category-title-bottom` for the gap after a comma in the skills list or before a language level means the user's "category title bottom" control also moves the commas and the language levels. When a new place needs a value, add a variable named for it (`layout.spacing.separator_gap`) and use that one variable for every place of the same kind.

## Writing a template

- Write `variables.json` first, then `layout.hbs`, then the sections, then the CSS. CSS is checked against the variables that exist at that moment.
- After create_template, `layout.hbs` holds only a starting layout. Replace it with a layout that has all 11 placeholders.
- Before you say a template is done, run `ls /templates/<id>/sections/` and check that each of the 11 keys has a `.hbs`.
- create_template needs a unique name for this user. If the working context has a templateId, it updates that template's name and description instead of creating one. Pass style_names (labels such as "Professional") to tag the template.
- Edit only the user's own templates. A public template can be read, and a new template can be built from a copy of its files.
- Every write is validated. A rejected write stores nothing and returns the errors. Fix all of them and write again. This is routine work. Do not mention it to the user.
- When the user asks for a change ("navy headings", "more space between items"), change the variable if one exists. Add a variable and use it in the CSS when none does.
- Do not paste HTML, CSS or JSON into the chat. Describe the change in plain words. The user sees the template live.

## References

Read the one you need before you write that kind of file.

- `/skills/template/references/validator-rules.md`: every rule the validators enforce, the errors they return, and who may write. Read before your first write to a layout, section or CSS file, and again when a write fails.
- `/skills/template/references/data-paths.md`: the valid data-path values, the Handlebars helpers, and working examples of a layout, a single section, a list section and a section with a nested list. Read before writing any section.
- `/skills/template/references/style-variables.md`: the shape and naming of variables.json, the page settings, the font list, and a reference set of values. Read before writing variables.json or choosing fonts.

For the look of a template (spacing, type, hierarchy, checking the preview), read /skills/template-design/SKILL.md.
