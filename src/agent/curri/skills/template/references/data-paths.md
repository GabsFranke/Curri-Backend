# Data paths, helpers and section examples

## Valid data-path values

The validator accepts only these. Do not invent others. In a list, `*` stands for the loop index (`{{@index}}`, or the block-parameter name).

Single values
- `about_me.full_name`, `about_me.target_job_title`, `about_me.email`, `about_me.phone`, `about_me.address`
- `about_me.links.*.key`, `about_me.links.*.value` (list of links)
- `summary`
- `skills.summary_text`
- `section_metadata.<section key>.title` for each of the 11 keys (the section's editable title)

List fields
- `experience.*`: `job_title`, `company_name`, `location`, `start_date`, `end_date`, `description`, `highlights.*`
- `education.*`: `institution_name`, `degree_name`, `field_of_study`, `start_date`, `end_date`, `gpa`, `description`
- `projects.*`: `project_name`, `role`, `project_url`, `repository_url`, `start_date`, `end_date`, `description`, `technologies_used.*`, `highlights.*`
- `skills.categorized.*`: `category_name`, `skill_list.*`
- `certifications.*`: `name`, `issuing_organization`, `credential_id`, `credential_url`, `date_obtained`, `expiration_date`
- `awards.*`: `name`, `awarding_body`, `date_awarded`, `description`
- `publications.*`: `title`, `publisher_or_conference`, `publication_date`, `url`, `description`
- `volunteer_experience.*`: `organization_name`, `role`, `cause`, `start_date`, `end_date`, `description`, `highlights.*`
- `languages.*`: `language_name`, `proficiency`

Only fields are paths. `experience.{{@index}}` alone, `about_me` alone and `skills.categorized` alone are not valid data-path values.

## Handlebars helpers

`eq a b`, `and a b`, `or a b`, `not a` (use as sub-expressions: `{{#if (or email phone)}}`), `toLowerCase str`, `formatDate date` (formats a date for display), `findByProperty array "property" "value"` (first item whose property matches), `ifHasTechnicalSkills skills.categorized` (block, true when a non-soft-skills category has skills), `joinArray array "tag" "classes" "separator" "basePath"` (renders each value of a list as its own element with separators). Do not call `render_section` or `ordered_sections`; composition uses them.

Inline lists: keep each inline element and its separator on one line, or use `joinArray`. A line break between them renders as a space, giving output such as "JavaScript , TypeScript , Python".

Empty values: `{{#if field}}...{{/if}}` hides a part when the value is empty. Use it for every optional field, so no label or separator is left behind. Use `{{{description}}}` (three braces) for text that holds formatting.

## Section example: summary (single)

```handlebars
<section class="cv-section summary-section">
  <h3 class="section-title" data-editable data-path="section_metadata.summary.title">{{section_metadata.summary.title}}</h3>
  <p class="summary-text" data-editable data-path="summary">{{summary}}</p>
</section>
```

## Section example: experience (list)

```handlebars
<section class="cv-section experience-section">
  <h3 class="section-title" data-editable data-path="section_metadata.experience.title">{{section_metadata.experience.title}}</h3>
  {{#each experience as |job jobIndex|}}
    <div class="experience-item" data-deletable-item>
      <h4 class="item-title" data-editable data-path="experience.{{jobIndex}}.job_title">{{job.job_title}}</h4>
      <div class="item-subtitle" data-editable data-path="experience.{{jobIndex}}.company_name">{{job.company_name}}</div>
      <div class="item-dates">
        <span data-editable data-path="experience.{{jobIndex}}.start_date">{{formatDate job.start_date}}</span>
        <span data-editable data-path="experience.{{jobIndex}}.end_date">{{formatDate job.end_date}}</span>
      </div>
      {{#if job.description}}
        <p class="item-description" data-editable data-path="experience.{{jobIndex}}.description">{{job.description}}</p>
      {{/if}}
      {{#if job.highlights}}
        <ul class="highlights-list">
          {{#each job.highlights as |highlight highlightIndex|}}
            <li class="highlight-item" data-editable data-deletable-item data-path="experience.{{jobIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>
          {{/each}}
        </ul>
      {{/if}}
    </div>
  {{/each}}
</section>
```

Notes: the loop has one root (`div`) and it carries `data-deletable-item`. The container has no `data-path`. Every editable element has one plain expression. The dates use plain expressions.

## Section example: skills (single with a nested list)

```handlebars
<section class="cv-section skills-section">
  <h3 class="section-title" data-editable data-path="section_metadata.skills.title">{{section_metadata.skills.title}}</h3>
  {{#each skills.categorized as |category categoryIndex|}}
    <div class="skill-category" data-deletable-item>
      <h4 class="category-title" data-editable data-path="skills.categorized.{{categoryIndex}}.category_name">{{category.category_name}}</h4>
      <div class="skill-list">
        {{#each category.skill_list as |skill skillIndex|}}
          <span class="skill-item" data-editable data-deletable-item data-path="skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}">{{skill}}</span>
        {{/each}}
      </div>
    </div>
  {{/each}}
</section>
```

## Layout example

```handlebars
<div class="cv-container">
  <div class="cv-sidebar">
    {{#> section "about_me"}}{{/section}}
    {{#> section "skills"}}{{/section}}
    {{#> section "languages"}}{{/section}}
  </div>
  <div class="cv-main">
    {{#> section "summary"}}{{/section}}
    {{#> section "experience"}}{{/section}}
    {{#> section "education"}}{{/section}}
    {{#> section "projects"}}{{/section}}
    {{#> section "certifications"}}{{/section}}
    {{#> section "awards"}}{{/section}}
    {{#> section "publications"}}{{/section}}
    {{#> section "volunteer_experience"}}{{/section}}
  </div>
</div>
```

All 11 placeholders appear once. Sidebar and main are two runs, each ordered by the CV's section order.
