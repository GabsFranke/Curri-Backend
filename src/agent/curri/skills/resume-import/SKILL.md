---
name: resume-import
description: "Rules for reading a resume or CV document and mapping it onto the profile sections: where each part goes, how to convert dates and current roles, merging with items already on the profile instead of duplicating, what to do with content that fits no section, and what to report back. Read it when the user attaches or pastes a resume (a message with \"PDF Content:\" followed by text, or a file under /uploads/), or asks to import, load or update the profile from a document. Builds on the profile skill."
---

# Resume import

This builds on the `profile` skill: read /skills/profile/SKILL.md first. Its rules on drafts, honesty, dates, metadata and "enrich, don't duplicate" apply to every item you write here. Section fields are in /skills/profile/references/section-fields.md.

## Getting the text

- The resume arrives either in the user's message, as "PDF Content:" followed by the extracted text, or as a file under `/uploads/<id>/<filename>`. Read the file with `read_file`: a PDF comes back as text, an image comes back as an image you can read. If a started copy of you is doing the import, the files are the only way to reach the attachment, so use the exact path you were given.
- Read the whole document before writing anything. If the text is empty or unreadable (a scan with no text), say so and ask for a better copy. Do not guess at the contents.
- PDF text is messy. Repair it: join words split across lines, ignore repeated page headers, footers and page numbers, and untangle two-column layouts so that dates and bullets stay with their own job.

## Read the profile before you write

Fetch the profile (`get_user_profile`). An empty profile is normal for a first import: then everything is an add. If it has content, every résumé item is first compared with it (see Merging).

## Mapping

| Resume part | Goes to |
|---|---|
| Name, contact, location, links (LinkedIn, GitHub, portfolio) | About Me: `name`, `lastName`, `email`, `phone`, `location`, `links` |
| Summary, profile, objective | About Me `description` (the résumé's words, tidied) |
| Work experience, internships, freelance, self-employment | Experience, one item per role |
| Education, degrees, relevant courses | Education |
| Listed skills, tools, technologies | Skills, one item per skill, with `category` if the résumé groups them |
| Personal or professional projects | Projects |
| Certifications, licences, training | Certifications |
| Awards, honours, scholarships | Awards |
| Publications, papers, talks | Publications |
| Volunteering, community work | Volunteer Experience |
| Spoken languages | About Me facts, key `languages`, e.g. `["English - C2", "Spanish - Native"]` |
| Work authorisation, notice period, availability | About Me facts (`details`) |

- Two roles at one company (a promotion) are two Experience items.
- A skill named only inside a job's bullets goes into that item's facts, not into Skills. Add a Skills item only for skills the résumé lists or clearly claims as skills.
- Keep each item's facts (technologies, skills, qualities, metrics) with that item. Never carry a fact from one job to another. Build them in the same add call (see `references/mapping-example.md`).
- Name parts: keep every part of the name. `name` is the given name(s), `lastName` the family name(s): "Juan Carlos García López" gives `Juan Carlos` and `García López`. Follow the résumé's order and do not drop a part.

## Wording

- By default, write clear profile text from the résumé's facts, as the import has always done: a one or two sentence `description` for each role from its summary or bullets, and one highlight per bullet that starts with a strong verb, with numbers exactly as written. New wording, never a new fact.
- When the user asks for a quick or exact import, carry the résumé's own wording instead: one bullet becomes one highlight, bullet characters removed, and a role's summary sentence becomes its `description` (none if the résumé has none).
- Never add a missing number, tool, result or responsibility, and never translate. Keep the language of the résumé.

## Dates

- Convert to `YYYY-MM-DD` as the `profile` skill says (month and year: first of the month; year only: `YYYY-01-01`).
- "Present", "Current", "Now", "Actual", "Atual", "Presente", "Heute" or an open range means **omit `end_date`**.
- Read numeric dates by the document's own pattern. If `03/04/2021` could be day-first or month-first and nothing else in the document settles it, ask the user.
- Seasons ("Summer 2020") are year only.
- If a role has no dates, leave them out. Never invent them.

## Merging with what is already there

For each résumé item, run the "enrich, don't duplicate" check from the `profile` skill (`search_profile`, `list_profile_section_items`), including translations and abbreviations.

- **Match found:** update that item (send its `id`) with only what is new: highlights the profile lacks (send the full list: the existing ones plus the new ones, skipping near-identical lines), facts not yet there, and fields that are empty.
- **Do not overwrite** a field that already has content. When the résumé disagrees (a different end date, a different title), keep the profile value, and list the disagreement in your report for the user to settle.
- **No match:** add it.
- A pending draft is built on, not discarded; your update lands on top of it.
- Do the writes by section, several items per call.

## Content that fits no section

- **Short facts about the person** (languages, work authorisation, notice period, availability): About Me facts.
- **Anything else the résumé says that no section holds** (hobbies, references, free-form sections): do not force it into a field it does not fit. Keep it for the report.
- **Personal data a CV does not need**: date of birth, marital status, gender, national ID, photo, salary history or expectations. Do not import them, and list them as skipped so the user can ask for any.
- **A required field you cannot find** (a job with no company, a certification with no issuer): do not invent it. Use the surrounding text if it clearly settles it; otherwise skip that item and report it.

## Report back

End with a short summary the user can act on:

- what you drafted, by section, with counts, and the reminder that drafts wait for their approval in the Profile page
- what you merged into existing items and what changed in them
- conflicts between the résumé and the profile
- what you could not place or skipped, and why
- questions you need answered (ambiguous dates, missing fields), the first one or two spelled out

When a started copy of you ran the import, put that same summary in its report so the main conversation can relay it and ask the questions.
