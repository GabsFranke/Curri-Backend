# Style variables (variables.json)

variables.json holds the template's design tokens. Each one becomes a CSS custom property that the CSS reads with `var(--name)`, and a control in the user's editor (slider, color picker, font menu). Users cannot add variables later, so a value that is not a variable cannot be adjusted by them.

## Structure

- Three top-level objects are required: `typography`, `colors`, `layout`.
- Nest groups inside them. Write `{ "font_size": { "body": "11pt" } }`, never `{ "font_size.body": "11pt" }`.
- Values are strings (`"16px"`, `"#2c5282"`, `"600"`, `"1.5"`) or numbers. Booleans are used only in `layout.page`.
- Name for people: they appear in the editor. `section_spacing`, `line_height_body` and `container_padding`, not `mb-section` or `lh-body`.
- One axis per variable: `margin_vertical` and `margin_horizontal`, not one value holding two numbers.

## CSS names

The name is the path joined with hyphens, in lowercase, with underscores turned into hyphens.
- `typography.font_size.body` becomes `var(--typography-font-size-body)`
- `colors.text.headings` becomes `var(--colors-text-headings)`
- `layout.spacing.between_sections` becomes `var(--layout-spacing-between-sections)`

## Page settings (layout.page)

- `margin_top`, `margin_bottom`, `margin_left`, `margin_right`: white space around the content, for preview and PDF alike. Default `15mm` when missing. Common values: 10mm tight, 15mm standard, 20mm spacious.
- `allow_section_breaks`: whether a section may split across pages. Usually `true`. It applies to `<section>` elements and `.cv-section`.
- `allow_item_breaks`: whether one item (a single job) may split across pages. Usually `false`, since a split item reads badly. It applies only to the item classes listed in the template skill, such as `.experience-item`.

## Fonts

Fonts load only from this list. Use the exact `value` string for every `font_family` variable. A font value that is not on the list will not load. Only upright faces are embedded for the PDF, so `font-style: italic` is a slanted imitation; create emphasis with weight, size or color instead.

Google fonts: `'Roboto', sans-serif` / `'Open Sans', sans-serif` / `'Lato', sans-serif` / `'Montserrat', sans-serif` / `'Merriweather', serif` / `'Playfair Display', serif` / `'Raleway', sans-serif` / `'Source Sans Pro', sans-serif` / `'Noto Sans', sans-serif` / `'PT Serif', serif` / `'Inter', sans-serif` / `'IBM Plex Sans', sans-serif` / `'IBM Plex Serif', serif` / `'Crimson Text', serif` / `'Source Serif Pro', serif` / `'Work Sans', sans-serif` / `'Libre Baskerville', serif` / `'Karla', sans-serif` / `'Cormorant Garamond', serif` / `'Fira Sans', sans-serif` / `'Nunito Sans', sans-serif`

System fonts: `Arial, Helvetica, sans-serif` / `Verdana, Geneva, sans-serif` / `Georgia, serif` / `'Times New Roman', Times, serif` / `Calibri, Candara, Segoe, 'Segoe UI', Optima, Arial, sans-serif` / `'Segoe UI', Tahoma, Geneva, Verdana, sans-serif` / `'Helvetica Neue', Helvetica, Arial, sans-serif` / `Avenir, 'Avenir Next', Helvetica, Arial, sans-serif` / `-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', sans-serif` / `'Trebuchet MS', Helvetica, sans-serif`

Weights differ per font (Lato has 300, 400 and 700; Open Sans has 300, 400, 600 and 700). System fonts have normal and bold only. Use weights the font has.

## Styles

Styles are labels attached to a template, each with a name and a description (for example "Professional" or "Modern"). They carry no CSS and no variables. list_all_styles, get_top_styles and get_styles_by_names read them, create_template takes style_names, and set_template_styles changes them later. Writing variables.json is always your job. To borrow a look, read the files of an existing template (list_available_templates, then /templates/<id>/...).

## A reference set that works

This is the variables.json of a shipped ATS template, a good model for names and values:
- `colors`: `text` (`body` #333333, `subtle` #555555, `headings` #000000), `theme` (`accent` #2c5282, `divider` #dddddd), `background` (`page` #FFFFFF)
- `typography`: `font_size` (`body` 11pt, `item_title` 12pt, `item_subtitle` 11pt, `section_header` 14pt, `page_title` 24pt), `font_family` (`body`, `headings`), `font_weight` (`body` 400, `emphasis` 600, `headings` 700), `line_spacing` (`headings` 1.2, `paragraph` 1.5)
- `layout.spacing`: `between_sections` 24px, `contact_info_gap` 12px
- `layout.margins`: `below_heading` 4px, `between_items` 16px, `below_item_title` 2px, `below_section_title` 16px, `item_description_top` 8px, `category_title_bottom` 4px, `highlight_item_bottom` 4px, `skill_category_bottom` 12px
- `layout.padding`: `highlights_list_left` 20px, `section_title_bottom` 4px
- `layout.page`: margins 15mm on all sides, `allow_section_breaks` true, `allow_item_breaks` false
