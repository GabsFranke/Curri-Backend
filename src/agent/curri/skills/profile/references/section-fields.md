# Profile section fields

Read this before the first write to a section. Fields marked REQUIRED must be present on add. On update, send `id` plus only the fields that change. Dates are `YYYY-MM-DD`. Every multi-item section also accepts `display_order` (integer; leave unset unless the user asks to reorder).

Tool argument names: add tools take `newItems: []`, update tools take `updatedItems: []` (each with a REQUIRED `id`). The two single-record tools take the fields directly.

## About Me (`update_about_me_data_tool`)
- `name` REQUIRED (first name), `lastName` REQUIRED (required on every call)
- `location`, `email`, `phone` (string), `description` (summary of professional background)
- `highlights`: list of strings, key skills or achievements (replaced whole)
- `links`: list of `{ key, value }`, e.g. `{ "key": "LinkedIn", "value": "https://..." }` (replaced whole)
- `metadata`: see `metadata.md`; About Me also takes `details`

## Skills Summary (`update_skills_summary_data_tool`)
- `description`: narrative summary of skills and expertise
- `highlights`: list of key competencies

## Experience (`add_new_experience_data_tool`, `update_experience_data_tool`)
- `job_title` REQUIRED, `company_name` REQUIRED
- `location`, `start_date`, `end_date` (omit when current), `description`
- `highlights`: achievements and responsibilities as bullets (replaced whole)
- `metadata`
- Add-time duplicate check: same company and job title, case-insensitive

## Education (`add_new_education_data_tool`, `update_education_data_tool`)
- `institution_name` REQUIRED
- `degree_name`, `field_of_study`, `start_date`, `end_date`, `description` (thesis, activities, honors), `highlights`, `metadata`
- Add-time duplicate check: same institution and degree

## Skills (`add_new_skills_data_tool`, `update_skills_data_tool`)
- `skill_name` REQUIRED
- `category` (e.g. Programming Language, Software, Soft Skill), `proficiency` (Beginner, Intermediate, Advanced, Expert)
- One item per skill. No highlights or metadata.
- Add-time duplicate check: same skill name. Set `proficiency` only when the user or a document states a level.

## Projects (`add_new_projects_data_tool`, `update_projects_data_tool`)
- `project_name` REQUIRED
- `role`, `project_url`, `description`, `highlights`, `metadata`
- Add-time duplicate check: same project name

## Certifications (`add_new_certifications_data_tool`, `update_certifications_data_tool`)
- `name` REQUIRED (2 to 255 characters), `issuing_organization` REQUIRED (2 to 255 characters)
- `issue_date`, `expiration_date`, `credential_id` (max 100), `credential_url` (max 500)
- Add-time duplicate check: same name and issuer

## Publications (`add_new_publications_data_tool`, `update_publications_data_tool`)
- `title` REQUIRED
- `publisher`, `publication_date`, `url`, `description`, `highlights`, `metadata`
- Add-time duplicate check: same title and publisher

## Awards (`add_new_awards_data_tool`, `update_awards_data_tool`)
- `title` REQUIRED
- `awarder`, `date`, `description`, `highlights`, `metadata`
- Add-time duplicate check: same title and awarder

## Volunteer Experience (`add_new_volunteer_experience_data_tool`, `update_volunteer_experience_data_tool`)
- `organization` REQUIRED, `role` REQUIRED
- `cause`, `start_date`, `end_date` (omit when current), `description`, `highlights`, `metadata`
- Add-time duplicate check: same organization and role

## Section names by tool
- Readers (`get_profile_section`, `list_profile_section_items`, `get_section_item`) use `experience`, `education`, `projects`, `skills`, `certifications`, `awards`, `publications`, `volunteerExperience` (plus `aboutMe`, `skillsSummary` for `get_profile_section`).
- The `bulk_*_section_metadata` tools take `sectionType` of `experience`, `education`, `projects`, `certifications`, `awards`, `publications` or `volunteer` (note: `volunteer`, not `volunteerExperience`), plus `canonicalId` of the item. Skills items have no metadata.
