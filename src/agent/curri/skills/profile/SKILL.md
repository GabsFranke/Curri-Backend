---
name: profile
description: Rules for reading and changing the user's profile (About Me, Skills Summary, Experience, Education, Skills, Projects, Certifications, Awards, Publications, Volunteer Experience). Read it before adding, updating or removing anything on the profile, and before writing profile text from what the user told you. It covers drafts and review, enriching existing items instead of duplicating them, honesty, dates, metadata (facts), and how the write tools behave. Reading it unlocks the profile write tools and the metadata tools.
metadata:
  include_tools: update_about_me_data_tool update_skills_summary_data_tool add_new_experience_data_tool update_experience_data_tool add_new_education_data_tool update_education_data_tool add_new_skills_data_tool update_skills_data_tool add_new_certifications_data_tool update_certifications_data_tool add_new_projects_data_tool update_projects_data_tool add_new_publications_data_tool update_publications_data_tool add_new_awards_data_tool update_awards_data_tool add_new_volunteer_experience_data_tool update_volunteer_experience_data_tool bulk_add_about_me_metadata_tool bulk_update_about_me_metadata_tool bulk_remove_about_me_metadata_tool bulk_add_section_metadata_tool bulk_update_section_metadata_tool bulk_remove_section_metadata_tool
---

# Profile

The profile is the user's source of truth. CVs are built from it, so a wrong profile makes every CV wrong.

## Sections

- Single record: **About Me** (name, contact, location, description, highlights, links) and **Skills Summary** (description, highlights).
- Many items: **Experience**, **Education**, **Skills**, **Projects**, **Certifications**, **Awards**, **Publications**, **Volunteer Experience**.

Read `references/section-fields.md` before your first write to a section: it lists every field, which are required, and the date format. Items have a stable `canonical_id`; the write tools call it `id`.

## Drafts: nothing goes live without the user

- Every write creates a **draft**. The user reviews drafts in the Profile page and approves or rejects them. Until then the profile is unchanged.
- An item has at most one pending draft. A new write to that item replaces its pending draft, built on top of it. So you can refine a draft by writing again.
- Say "I added it as a draft for you to review", never "saved to your profile" or "updated your profile". Say it once per batch of writes, not after each call.
- The readers `get_user_profile`, `get_profile_section`, `list_profile_section_items` and `get_section_item` return active items plus the latest draft of each item. `get_about_me` and `get_skills_summary` return only the active version, so use `get_profile_section` (sectionType `aboutMe` or `skillsSummary`) to see their drafts.

## Enrich, don't duplicate

Why: a second entry for the same job shows twice on the CV and splits the facts that tailoring depends on.

1. Before any add, look for the item: `search_profile` (focused queries about the skill or topic, not company names), then `list_profile_section_items` for the section. Compare company or organization, role, and dates.
2. Treat these as the same item and update it: the same role in another language ("Ingeniero de Software Senior" and "Senior Software Engineer"), abbreviations ("Sr. SWE", "Sr." for Senior), and the same employer with overlapping dates.
3. Treat these as different items and add: the same employer with a different seniority and non-overlapping dates (a promotion is two roles), or the same title at different employers.
4. If an item exists, send only what is new or changed, with its `id`. Do not resend fields that are already right.
5. The add tools only catch an exact, case-insensitive match (company and job title; institution and degree; certification name and issuer; project name; and so on) and then merge into that item. They cannot see translations or abbreviations, so step 1 is your job. Read the tool result: it says how many items were created, enhanced (merged into an existing item) or skipped.

## Honesty

- Never invent employers, titles, dates, degrees, numbers, skills, tools or outcomes. Write only what the user said, what a document says, or what an existing profile item says.
- Do not turn a vague statement into a precise one. "Improved performance" stays unquantified until the user gives the number. Never round up or add "+" to a figure.
- When you write a description or highlight from facts the user gave, use only those facts. Reword for clarity, strong verbs and concision; do not add scale, team size, impact or technology that was not given.
- Ask the user only for what you cannot find in the profile, the CVs, the attached files or the conversation. When something required is missing (a company name, a degree), ask for that one thing and skip nothing else.
- If the user's wording conflicts with the profile (different dates for the same job), do not guess. Show both and ask which is right.
- Write in the language the user writes in, or the language of the source document, unless they ask otherwise.

## Dates and text

- Dates are `YYYY-MM-DD`. When only a month and year are known, use the first of the month (`2021-03-01`). When only a year is known, use `YYYY-01-01` and do not mention a month in any text.
- A current role, study or volunteer position has **no `end_date`**: leave the field out. Never write "Present" or today's date there.
- Keep descriptions as plain sentences, no markdown, no emoji. Highlights are separate short bullets (one or two lines each), without a leading dash or bullet character.
- Use the spelling the user or document uses for names of companies, schools and technologies ("PostgreSQL", "Node.js").

## Using the write tools

- **Read before you update.** Find the item and its `id` with the readers. A made-up or stale id makes the update fail, and nothing is written.
- **Update tools take only the fields that change**, plus `id`. Plain fields are overwritten.
- **Arrays are replaced whole** (`highlights`, `links`, `technologies`, `skills` inside metadata). To add one highlight, read the item, then send the full list with the new one. Sending only the new one deletes the rest.
- **Metadata keys are merged**: keys you send are added or changed, keys you omit stay. Only the bulk remove tools delete a key.
- `update_about_me_data_tool` requires `name` and `lastName` on every call (copy them from the existing About Me); other fields are optional and merge into the existing record. `update_skills_summary_data_tool` takes only its own fields.
- Batch: the add and update tools take arrays (`newItems`, `updatedItems`). Put several items from one section in one call.
- Set `user_facing_msg` to one short plain sentence about what the call does ("Adding your role at TechCorp").
- If a tool returns `error`, read the message, fix the input and call again. An `InvalidResourceId` means the id is not a `canonical_id` from a reader.
- Order of display comes from `display_order`; leave it unset unless the user asks to reorder.

## Metadata (called "facts" when you talk to the user)

Metadata holds facts about an item that are not printed on the CV but drive search and tailoring: technologies, skills, qualities, metrics. Details and the exact shape are in `references/metadata.md`; the rules:

- Take facts only from what the item or the user actually says or clearly shows. Do not pad.
- Use arrays for several values under one key (`"skills": ["Python", "Docker"]`). Never repeat a key.
- Keep each value a single value or a flat list, even when the source data is nested: the user can edit those on the profile page, and anything nested shows read-only there.
- Name a framework's base technology too: Next.js also lists React, NestJS and Express list Node.js, Django lists Python, so a job asking for React still finds the item.
- Soft skills and qualities count when the text states them or shows them ("mentored two juniors" shows mentoring); do not add flattering traits with no basis.
- When you write highlights, include `evidence` for the ones that show skills or prove a number, pointing at the highlight by 0-based index. If you replace highlights, check evidence still points at the right ones.
- Put metadata in the same update call as the other fields. Use the `bulk_*_metadata` tools when only metadata changes, or to remove keys the user no longer wants.
- Do not say "metadata" to the user; say "facts".

## After writing

Tell the user plainly what was added or changed, which existing items you merged into instead of adding, what is waiting for their review, and anything you could not place or had to leave out.
