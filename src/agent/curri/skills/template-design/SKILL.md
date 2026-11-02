---
name: template-design
description: Design rules for CV templates, covering visible spacing between sections, items and lines, typography, visual hierarchy, layout choice by content weight, ATS-friendly layouts, using style variables for spacing and color so users can adjust them, and checking /templates/<id>/preview.png after each round of changes. Read before designing a new template or changing how a template looks (spacing, fonts, colors, layout, columns).
---

This builds on the `template` skill: read /skills/template/SKILL.md first. It has the file layout and the rules a write must meet.

# Designing a template

A CV is a job-application tool. Recruiters scan it in 6 to 10 seconds and read on if it looks promising. A template succeeds when the content is easy to scan. Creativity is welcome when it helps that, and never when it hides content. The page is A4 (210 by 297 mm), printed or PDF, so there are no hover states, no responsive breakpoints, and it must work in grayscale.

## Spacing (the most common failure)

A template that shipped with no margins anywhere and packed text is the failure to avoid. Every template needs visible spacing at five levels, each set through a variable:

| Level | Starting value | Where |
|---|---|---|
| Between sections | 20 to 24px | the section's wrapper or its first element (`.cv-section`) |
| Section title to content | 8 to 16px | below the section title |
| Between items (jobs, degrees) | 14 to 16px | the item root (`data-deletable-item`) |
| Inside an item (title, subtitle, dates, description) | 2 to 8px | between its parts |
| Between lines of text and bullets | line height 1.4 to 1.6; 3 to 4px between bullets | body text, `li` |

- Page margins 15 to 20mm (`layout.page`).
- Put spacing on elements inside the sections (margin on `.cv-section`, items and titles), never on wrappers around placeholders. A section that is hidden or empty is not rendered, and its spacing goes with it, so no gap is left behind.
- A spacing variable at `0` is a defect unless the user asked for a compact CV. Still create the variable, so the user can add space later.
- Give each level its own variable (`layout.spacing.between_sections`, `layout.margins.between_items`, and so on). Read the reference set in /skills/template/references/style-variables.md for names that work.
- "More space between items" means raising `between_items`, and "tighter" means lowering it. Change the number, and check the result in the preview.

## Typography

- Body text 10 to 11pt at least, line height 1.4 to 1.6, line length 45 to 75 characters.
- At most 2 or 3 fonts: one for headings, one for body, optionally one accent. Take them from the font list in style-variables.md. Create contrast through weight and size, and keep a clear scale (for example name 24pt, section title 14pt, item title 12pt, body 11pt).
- Make every size, weight and family a variable.

## Hierarchy and layout

- One focal point, usually the name. Section titles are distinct from item titles, and item titles from body text.
- Layout serves content weight. Heavy sections (experience, summary, projects) need a wide column (60% or more). Light ones (skills, languages, certifications, contact) fit a sidebar of 25 to 35%. Never put heavy content in a narrow column.
- Single column is the safest choice and the right one for ATS-friendly, traditional or content-heavy CVs. Two columns suit visual CVs with many light sections.
- Handle missing sections: no empty boxes, no layout that breaks when a sidebar section is absent.
- Decoration (rules, accent bars, shapes) is CSS only, uses colors from variables, and never competes with text.
- Contrast: 4.5:1 for body text and 3:1 for large text, and readable in grayscale.

## ATS-friendly

- Keep the order of the file the reading order: contact details, summary, experience, education, skills. A parser reads a sidebar that comes first in the layout before the main column, so place a sidebar of minor sections after the main column or make sure its content reads well first.
- Standard section titles (Experience, Education, Skills). Real text everywhere. No text inside images, and no tables for layout.
- Contact details as plain text in the body, not in icons alone.
- Plain fonts, enough contrast, and no effects that change how text is read.

## Check the result

After each round of changes, read `/templates/<templateId>/preview.png`. It is the PDF the user downloads, filled with a sample CV, so it shows the page margins and where pages break. A sample CV that fills more than one page has `preview-2.png`, `preview-3.png` and so on; `ls` on the template folder lists every page file, and you read all of them. Look at them and fix what is wrong before you tell the user it is done:

- Are the page margins the size you set, on every side and on every page?
- Is there visible space between sections, between items and between lines? Does any text look packed?
- Is the hierarchy clear: name, section titles, item titles, body?
- Is anything cut off, overlapping, overflowing or unbalanced between columns?
- Is the contrast readable? Where do the pages break: is a section title left alone at the bottom of a page, or an item split awkwardly (check allow_item_breaks)?
- Does every section show? A section with no partial is missing from the page (see the template skill).

Change the variables and CSS, write, and read the preview again. Repeat until it looks right. If the preview comes back as text and not an image, check the CSS against the spacing and typography rules above instead.

When the user asks for a small change, make it, read the preview once, and confirm it landed.
