---
name: template
description: How to create and edit CV templates as plain HTML, CSS and {{fields}}. Covers the files under /templates/<id>/, how the layout places the 11 sections, where fields may go, style variables, the photo spot, and the check you read before calling a template done. Read before creating a template or changing any part of one.
metadata:
  include_tools: create_template list_available_templates list_user_templates get_template_by_id list_all_styles get_top_styles get_styles_by_names set_template_styles
---

# Templates

A template is the design of a CV. You edit it as files under `/templates/<templateId>/`, with the file tools (ls, read_file, write_file, edit_file, glob, grep). Use the templateId from the working context. `ls /templates/` lists the user's own templates and the public ones.

## What you write

Plain HTML, CSS and Handlebars `{{fields}}` that print the CV's values. The list of fields is in data-paths.md. The app makes the text editable by itself when it puts the template together, so you never write editing attributes (the app adds `data-editable`, `data-path` and the rest on its own).

The design is yours. Any HTML structure and any CSS the save rules allow is fine: columns, a diagonal header, a timeline, a grid of cards, a table. Fields can go anywhere, in a section or straight in the layout. The save rules refuse only what is unsafe or does not parse; they are in `validator-rules.md`.

## How a template is composed

The CV page is built from these parts, in this order:

1. **Layout** (`layout.hbs`): the page structure. Its outer element has the class `cv-container` (`<div class="cv-container">`), or the write is refused. The page margins (`layout.page` in variables.json) are the padding of that element on screen and the page margins of the PDF, so give it no padding of your own: on screen it is overridden. Add your own classes next to it when you need them.
2. **Section placeholders**: write `{{#> section "experience"}}{{/section}}` in the layout where a section goes. Write it exactly in that form, with nothing between the two tags; composition recognises no other form, and a section with no placeholder is not on the page.
3. **Section partials** (`sections/<key>.hbs`): the HTML of each section. Composition puts each one in place of its placeholder and wraps it, so a section the user turned off, or that has no content, is not shown and takes its spacing with it.
4. **CSS**, combined in this order: font imports, the style variables as CSS custom properties, `styles.css` (global CSS), then each `sections/<key>.css`.
5. **Style variables** (`variables.json`): colors, fonts, sizes and spacing. Each becomes `var(--group-name)` in the CSS and a control in the user's editor.

The 11 section keys: `about_me`, `summary`, `experience`, `education`, `projects`, `skills`, `certifications`, `awards`, `publications`, `volunteer_experience`, `languages`. All 11 sections and every field must show on the page. The check proves it (see below), so there is no rule about how the markup must look: print each field however the design wants, in its partial or in the layout. Leave something out only when the user asks for that: `check.md` will then list it, and you can leave those lines unfixed. People using the template see a note naming what it leaves out.

Two things to know when you place fields:
- A field printed straight in the layout is not wrapped like a section, so it always shows, even when its section is off or empty. Put optional ones in `{{#if field}}...{{/if}}`, so no label or separator is left behind.
- Placeholders next to each other, with only whitespace or comments between them, form a run (one column). A run renders its sections in the CV's own section order, so users can reorder the sections inside a column, except `about_me`, which keeps its place. Put wrappers (columns, grids) around runs, not between the sections of a run.

A CV may not use every section, so the layout must still look right when sections are missing.

Page breaks follow `layout.page` (`allow_section_breaks`, `allow_item_breaks`). The section setting applies to every `<section>` element and to `.cv-section`. The item setting applies to these classes: `.experience-item`, `.education-item`, `.project-item`, `.certification-item`, `.award-item`, `.publication-item`, `.volunteer-item`, `.skill-category`, `.language-item`. Use `<section>` for a section's wrapper, and those class names on items, when the user should control where pages break. `h1` to `h6` are kept with the text that follows them; a title in another element is not, so use a heading element for titles.

## Files

| File | Holds |
|---|---|
| `layout.hbs` | structure and the section placeholders |
| `sections/<key>.hbs` | one section's HTML (created when first written) |
| `sections/<key>.css` | CSS for that section |
| `styles.css` | global CSS: page, typography, shared classes |
| `variables.json` | style variables (`typography`, `colors`, `layout`) |
| `persona.json` | the sample persona of the template's previews (listed only when the template has one; see The sample persona) |
| `preview.png`, `preview-2.png`, ... | read-only: one image per page of the PDF the user downloads, filled with sample data; `ls` lists them |
| `check.md` | read-only: the result of the template check, made when you read it |

Read a file before you change it. Use edit_file for small changes and write_file when you rewrite a file.

## Variables

Colors, fonts, sizes and spacing come from `variables.json`, so the user's style panel controls them: `color: var(--colors-text-headings)`.

- A hardcoded color or size is accepted. The write returns a warning that the style panel cannot control it. Take the value from a variable when the user might want to change it.
- The CSS name of a variable is its path joined with hyphens, with underscores turned into hyphens: `typography.font_size.page_title` is `var(--typography-font-size-page-title)`.
- A `var(--name)` must be defined, either in variables.json or as a custom property in the template's own CSS (`--rule: 1px;` in a rule of styles.css). An undefined one is refused.
- One variable, one job. Use a variable only where its name says it applies, never because its value happens to fit. Using `--layout-margins-category-title-bottom` for the gap after a comma in the skills list means the user's "category title bottom" control also moves the commas. When a new place needs a value, add a variable named for it (`layout.spacing.separator_gap`) and use that one variable for every place of the same kind.

## 3D templates

A template can have a `scene.js`: three.js code that the server renders into 3D pictures. You can write one for the user's own templates. Read /skills/template-3d/SKILL.md before you add, change or remove 3D.

- The 3D settings are in a `scene` group of variables.json, next to `typography`, `colors` and `layout`. Changing a value there is how most 3D requests are done ("make the planet bigger", "a warmer glow"); the picture follows in a second or two.
- In the markup of a 3D template, keep every element that has a `data-scene` attribute, with its classes, exactly as it is: the 3D pictures are placed there.
- A `data-scene` element only shows something when `scene.js` has a spot of that name. Without one it shows nothing.

## The photo spot

A template either has a photo spot or it does not. There is no optional photo. To give it one, write

```handlebars
<img src="{{about_me.photo}}" alt="">
```

where the photo goes. Inside `{{#with about_me}}` the field is `{{photo}}`. A class on the `<img>` is fine, and CSS gives the photo its shape (see the template-design skill).

- The app fills the photo at render: the user's upload, or a grey placeholder portrait when there is none. Never print the field as text, never use it anywhere but `<img src>`, and never give it a fallback such as `{{#if about_me.photo}}`: it is always filled.
- A CV on a template with a photo spot cannot be exported until the user has a photo.
- So add a spot only when the user asks for a photo, or the design is clearly built around one. Then tell the user the template has a photo spot.

## The sample persona

`persona.json` names the made-up person whose CV fills the template's previews in the gallery and on the template's own page. The file is listed only once the template has one; without it the app picks a persona for the template itself. You write it in one of two forms:

- `{"persona": "<id>"}`: a built-in persona. Every id, with the person's job, place and photo, is in `/skills/template/references/personas.md`.
- `{"cv": {...}, "photo": "<id>"}`: a persona you write, with the portrait of the built-in persona `<id>`.

`{}` clears it, back to the automatic pick.

Set one when the template is made for a field, a profession or a country: pick the persona who fits it (the nurse for a nurses' template, a Lyon analyst for a French one). Write a new persona only when none fits or the user asks for one. Its `cv` has the same fields as a CV (see data-paths.md) with every section filled: `about_me` with `full_name` and `target_job_title`, `summary`, `experience`, `education`, `projects`, `skills`, `certifications`, `awards`, `publications`, `volunteer_experience` and `languages`. Give it about as much text as the built-in personas, so the previews fill two pages. Leave out `about_me.photo`: the portrait you borrow goes there. Pick the portrait of a built-in persona that looks right for the person.

`preview.png` and `check.md` still use the check's sample CV, not the persona.

## Writing a template

- Write `variables.json` first, then `layout.hbs`, then the sections, then the CSS. A `var()` in the CSS must already be defined when you write it.
- create_template starts a template with a layout that holds a `cv-container` and one placeholder per section, no sections, no CSS and empty variables. Replace the layout with your design.
- **Before you say a template is done, read `/templates/<id>/check.md` and fix everything it lists.** It renders the template with a full sample CV in Chrome and reports every field that is missing, hidden or not editable, and a photo spot that does not work. It is made each time you read it, so read it again after your fixes, until it says the check passed. It runs Chrome, so reading it takes a moment.
- create_template always creates a new template and needs a unique name for this user. Pass template_id only to rename one of the user's own templates (name and description, nothing else). Pass style_names (labels such as "Professional") to tag the template.
- Edit only the user's own templates. A public template can be read, and a new template can be built from a copy of its files.
- Every write is validated. A rejected write stores nothing and returns the errors. Fix all of them and write again. Rejections and check findings are routine work. Do not mention them to the user.
- When the user asks for a change ("navy headings", "more space between items"), change the variable if one exists. Add a variable and use it in the CSS when none does.
- Do not paste HTML, CSS or JSON into the chat. Describe the change in plain words. The user sees the template live.

## References

Read the one you need before you write that kind of file.

- `/skills/template/references/validator-rules.md`: what saving refuses, with the errors it returns, who may write, and what the check reports and how to fix each finding. Read before your first write, and again when a write fails or `check.md` lists something.
- `/skills/template/references/data-paths.md`: the CV fields, the Handlebars helpers, and working examples of a header, a single section, a list section and a section with a nested list. Read before writing any section.
- `/skills/template/references/style-variables.md`: the shape and naming of variables.json, the page settings, the font list, and a reference set of values. Read before writing variables.json or choosing fonts.
- `/skills/template/references/personas.md`: the built-in personas, one row each with id, name, job, place and what the photo shows. Read before setting a persona.

For the look of a template (spacing, type, hierarchy, photo, checking the preview), read /skills/template-design/SKILL.md.
