---
name: cv
description: Rules for creating and editing CVs. Covers what each CV section holds and its fields, how to create a CV from a template, how to add, update and delete content, how CV writes reach the user (live while writing, tracked changes after), CV length, and honesty. Read before creating a CV, changing any CV content, renaming or removing a section, or choosing a template for a CV.
metadata:
  include_tools: create_cv_metadata list_available_cv_templates update_about_me update_summary add_skill_category update_skill_category delete_skill_category update_skills_summary delete_cv_section update_section_title add_experience_item update_experience_item delete_experience_item add_education_item update_education_item delete_education_item add_project_item update_project_item delete_project_item add_certification_item update_certification_item delete_certification_item add_award_item update_award_item delete_award_item add_publication_item update_publication_item delete_publication_item add_volunteer_experience_item update_volunteer_experience_item delete_volunteer_experience_item add_language_item update_language_item delete_language_item
---

# CVs

A CV is built from the user's profile. The profile is the source of truth, so read it (get_user_profile, search_profile and the other profile readers) before you write CV content. In profile items, `metadata` holds the verified facts (numbers, team sizes, outcomes). Take every figure from there.

## Sections

All CVs use these 11 section keys. Dates are strings such as "2021-03", "March 2021" or "Present".

| Key | Kind | Fields (required in bold) |
|---|---|---|
| about_me | one object | **full_name**, target_job_title, email, phone, address, links (list of key and value) |
| summary | one text | the summary text |
| experience | list | **job_title, company_name, start_date, end_date, description**, location, highlights (list of text) |
| education | list | **institution_name, degree_name**, field_of_study, start_date, end_date, gpa, description |
| projects | list | **project_name, description**, role, project_url, repository_url, start_date, end_date, technologies_used, highlights |
| skills | one object | summary_text, categorized (list of **category_name** and **skill_list**) |
| certifications | list | **name, issuing_organization**, credential_id, credential_url, date_obtained, expiration_date |
| awards | list | **name, awarding_body**, date_awarded, description |
| publications | list | **title, publisher_or_conference, publication_date**, url, description |
| volunteer_experience | list | **organization_name, role, description**, cause, start_date, end_date, highlights |
| languages | list | **language_name, proficiency** (for example Native, Fluent, Conversational) |

Every section has a title the user can rename (update_section_title with the section key). about_me and summary always exist. projects, certifications, awards, publications, volunteer_experience and languages are optional and can be removed (delete_cv_section).

## Creating a CV

- create_cv_metadata makes the CV record and returns its cvId. Pass template_id, cv_name, sections_to_include and, to rename sections, section_metadata. When the CV in the working context is still empty (the New CV page made it for this chat), it fills that CV; every other call creates a new one. To rename a CV or change its template, call it with that CV's cv_id (and its template_id); never call it without cv_id for a CV that exists, or you make a second, empty CV. The working context's job is attached unless you name another: for a saved or Jobs For You job pass its posting_id (the posting's full text is attached), otherwise pass job_title, company_name, job_description and job_post_url. Name the job of each CV when you make CVs for several jobs, since the context holds only one.
- Call it once per CV. If a CV is already in the context or was created earlier in this run, it updates that CV's name and template instead of making a new one. Read the result: "created" is new, "updated" is the existing one.
- Name the CV after its purpose: "Senior Backend Engineer at Acme".
- Template: use the templateId from the context. Otherwise use the template the user named. Otherwise call list_available_cv_templates and choose the one that fits the role and seniority, and say which you chose. Never show template ids.
- Include about_me and summary, and every other section only if the profile has content for it. Do not create empty sections.
- After creating, fill every included section in the same run. Never leave a CV blank or half filled. Read the CV back with get_cv_by_id and check that each section holds content.

## Editing a CV

- cvId: pass the cvId from the context or from create_cv_metadata.
- To change an item, get its id from get_cv_by_id first. update_*_item replaces the whole item, so send every field, changed or not. add_*_item takes no id. delete_*_item takes item_id.
- A skills category is a name plus a list of skills. add_skill_category refuses a name that already exists and points to update_skill_category. update_skills_summary changes the optional intro line. update_about_me and update_summary replace the whole section.
- Items appear in the order you add them. Add the most relevant first.
- Edit only what the request touches. Keep the user's wording where it already works.

## How writes reach the user

- While a CV is being written (you just created it), each section fills in live in the editor.
- Once a CV has content, every edit to it shows as a tracked change that the user accepts or rejects.
- So write each section once, with its final text, and do not rewrite the same line several times. In the last message, tell the user that the changes are waiting for their review.
- Writes to one CV run one after another in the order sent. Sending several in one turn is fine.

## Writing CV content

- Start bullets with a strong verb, lead with impact, and use a number only when the profile facts have it. One or two lines per bullet.
- Name the tool, platform or certification the profile names, never a general term for it: "Salesforce", not "CRM software"; "Power BI", not "BI dashboards". Recruiters search for the names.
- Write job titles in full: "Senior Account Executive", not "Sr. Account Exec".
- No filler and no keyword stuffing. No generic claims the profile does not show: "proven track record", "extensive experience in", "recognized expert", "passionate about" (unless the user said it), "strong open-source contributions" (unless the profile has the projects).
- Skills: 8 to 15 in total, grouped, with no ratings or skill bars.
- Length: one page up to 10 years of experience, two pages beyond that. Aim for 3 to 5 bullets per role: 4 to 5 for the most recent, 2 to 3 for older ones, and 1 to 2 for roles older than 10 years or leave them out. Up to 3 roles for under 10 years, 4 beyond. Projects: up to 2 for juniors, 1 for mid level if they add skills the jobs do not show, none for very senior profiles. Education: usually one entry.
- Every line should earn its place. Cut what does not help the goal of the CV.
- Write in the language of the target job posting, else the user's language.

## Honesty

- Use only what the profile and the user's messages contain. Never invent employers, titles, dates, degrees, skills, tools or numbers, and never inflate scope or seniority. Years of experience appear only when the profile states them; never compute them from dates.
- Rewording is allowed when the meaning stays the same. Changing what the user did is not.
- When the profile lacks something the CV needs, leave it out, say so in the final message, and suggest adding it to the profile.
