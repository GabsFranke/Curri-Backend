---
name: cv-tailoring
description: Rules for tailoring a CV to a specific job, covering what to emphasize and in what order, using the job's keywords only where true, finding evidence in the profile, reporting must-have requirements the profile cannot support, and the difference between filling an empty CV and adjusting one that already has content. Includes search_profile_for_job. Read before creating a CV for a job or changing an existing CV to fit a job.
metadata:
  include_tools: search_profile_for_job
---

This builds on two skills. Read /skills/cv/SKILL.md (CV structure, tools, length, honesty) and /skills/job-analysis/SKILL.md (reading the job) first. Reading them unlocks their tools.

# Tailoring

Tailoring changes what is selected, what comes first and how it is worded. It never changes what the user has done.

## Rules

- **Honesty comes first.** Every claim in the CV must be backed by the profile or the user's words. Never add a skill, tool, employer, title, date, number or responsibility because the job asks for it. The `metadata` facts of profile items are the only source of figures.
- **Select by relevance.** Rank profile items against the job's must-have skills, responsibilities and domain. Add the most relevant first. Cut items that do not help, within the length rules of the cv skill. Keep certifications, awards and publications only when they strengthen the case for this role.
- **Choose sections by role.** Technical and engineering roles keep education, experience and skills. Creative roles keep experience, skills and projects. Licensed professions (medical, legal and the like) keep education, certifications and experience. Never cut these for the role when the profile has them.
- **A term must mean the same thing in the job and in the profile.** Before you claim a skill, check that the work shows what the job asks for, not only the word: Python in a UI component library is not Python backend for building APIs, Docker for local development is not Docker in production, and a tutorial project is not a production application. If you cannot justify the claim this way, leave it out.
- **Emphasize, do not decorate.** Within an item, put the achievements that match the job first and shorten the rest. Frame real work in terms of what the job values (scale, ownership, reliability, leadership).
- **Mirror keywords only where true.** For every analyze_job skill the profile shows, write analyze_job's name for it exactly as spelled at least once, in the skills or in a sentence that means something: "PostgreSQL" where the profile says "Postgres", "REST APIs" and not "REST API". For an item with alternatives, name the one the profile shows. You may also use the posting's spelling once when it differs. When the profile has no evidence, do not use the term. Use an acronym and its full name once each. Do not stack keywords.
- **Job titles.** Keep the user's real title. When it is unusual and the work in that role is what the posting's title describes, add the standard title in brackets: "Client Happiness Lead (Customer Success Manager)". This names the real title in standard words, at the same level and never a higher one; it does not add a title. When the work does not match, leave the title as it is.
- **Location.** When the job is in another city and the user or the profile says they are open to relocating, add the job's city to about_me.address: "Buenos Aires, Argentina (open to relocating to Austin, TX)", or "relocating to" when they said they are moving there. Never assume it from the job's location, and leave it out for a remote job.
- **The summary** is 2 to 3 sentences, written for this job: lead with the specialty and role level, then 3 to 5 matching skills and one proof point from the facts. State years of experience only when the profile states them; never add up job dates into a figure. Set about_me.target_job_title to the job's title when the job states it.
- **Skills** list matching skills first, in the categories the job reads naturally (for example Languages, Frameworks, Cloud). Include skills the job asks for only if the profile shows them. Leave out skills that are irrelevant or dated.
- **Name the gaps.** For each must-have the profile has no evidence for, say so in your final message, in plain words, so the user can add it to their profile if it is true. Do this for each job when you tailor several. Never close a gap by wording.
- **Language.** Write the CV in the posting's language.

## Finding evidence

1. Take the requirements from analyze_job and your reading of the posting. When the job has a posting_id (in the context or from get_job), call get_job first: its `match` shows what the user's profile already meets and misses for this job, so start from it rather than re-deriving.
2. Call search_profile_for_job with the requirements and skills only. Leave out the job title, the company, salary and benefits. It returns up to 10 (maximum 20) experiences and projects with a match percentage, but not their content. Fetch the content with get_section_item.
3. Run search_profile several times, one focused query of 3 to 5 words per area and one technology stack per query (for example "backend APIs Node.js PostgreSQL", "React TypeScript front end", "cloud AWS Docker"). Several narrow searches beat one broad one.
4. Search returns similar items, not exact matches. Read each result and check that it really contains the thing you searched for. Never force the query's words onto a result that lacks them.
5. If fewer than 3 relevant items come back, or the CV is general, read the whole profile with get_user_profile.
6. Read about_me and the skills summary for contact details and skills.

## Empty CV

Fill every section from the profile, as the cv skill describes: create the CV, then write about_me, a tailored summary, the selected experience with the most relevant highlights, skills, projects and education, and the other sections that have content. Do all of it in the same run.

## CV with content

Read it first with get_cv_by_id. Every edit appears as a tracked change that the user reviews, so make each change count.
- Keep the user's wording wherever it already fits the job. Do not rewrite lines for the sake of it.
- Change what the job calls for: the summary, the order and selection of items, the bullets that miss the job's emphasis, and the skills.
- Add relevant profile items that the CV leaves out. Remove ones that work against the focus only when the user asked for a focused CV or the CV runs over the length rules.
- Tell the user what you changed and why, in a few lines.
