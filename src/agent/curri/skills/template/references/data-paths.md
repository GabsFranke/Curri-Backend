# CV fields, helpers and section examples

## The CV fields

These are the values a template can print, and the ones the check looks for. Do not invent others. Print one with `{{path}}`; inside a list, the loop sets the context (`{{#each experience as |job|}}{{job.job_title}}{{/each}}`). In the lists below `*` stands for an item of the list.

Single values
- `about_me.full_name`, `about_me.target_job_title`, `about_me.email`, `about_me.phone`, `about_me.address`
- `about_me.links.*.key`, `about_me.links.*.value` (a list of links)
- `summary`
- `skills.summary_text`
- `section_metadata.<section key>.title` for each of the 11 keys: the section's editable title. The check does not require it; print it where the design has a heading.

Image
- `about_me.photo`: the user's photo, which the app fills at render (a grey placeholder when there is none). It is a picture, not text. Use it only as `<img src="{{about_me.photo}}">`, or `<img src="{{photo}}">` inside `{{#with about_me}}`. A template that prints it has a photo spot (see the template skill).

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

Every one of these (the photo and the section titles aside) must show on the page. A web address such as `credential_url`, `project_url` or `about_me.links.*.value` also has to be printed as text, not only inside `href`: `<a href="{{url}}">{{url}}</a>`.

## Handlebars helpers

Blocks and syntax: `{{#each list as |item|}}`, `{{#each list as |item i|}}` (the second name is the index), `{{#if x}}...{{else}}...{{/if}}`, `{{#unless x}}`, `{{#with about_me}}`, `this`, `@index`, `@first`, `@last`, `../` for the outer context. `{{#each}}` over an empty or missing list prints nothing.

Helpers HandlebarsService provides, which are the only ones a call with arguments may use:
- `formatDate date` prints one date in the CV's language: `2023` gives `2023`, and `2023-06` gives `June 2023` in English and `junio de 2023` in Spanish. `present` gives the CV language's word (`Present`, `Actualidad`, `Heute`). Print each date in its own expression: `{{formatDate job.start_date}} {{cvText "to"}} {{formatDate job.end_date}}`. A second argument makes a range (`January 2020 - Present`), but then neither date can be edited, so the check reports both.
- `cvText "key"` prints one fixed word in the CV's language. The keys are `"to"` (between two dates), `"present"` and `"contact"`. Use it instead of writing those words in the markup. Any other word belongs in a section title or in the CV's data, not in the template.
- `eq a b`, `and a b`, `or a b`, `not a`: used as sub-expressions, `{{#if (or email phone)}}`. Do not use `||` or `&&`.
- `toLowerCase str` prints the value in lower case. It is editable.
- `ifHasTechnicalSkills skills.categorized`: a block that runs when some category other than "soft skills" has skills.
- `findByProperty array "property" "value"` gives the first item whose property matches, ignoring case. Use it in a condition. A `{{#with}}` over its result cannot be edited.
- `joinArray`: do not use it. It writes its own editing path from a literal string, which cannot hold a loop index, so the values it prints are reported as not editable. Loop with `{{#each}}` and put the separator in CSS.
- `render_section` and `ordered_sections` are accepted when saving, but composition uses them for the placeholders. Do not call them.

Any other helper, including `lookup` and `log`, is refused.

Inline lists: print each item in its own element and put the separator in CSS (`.pill + .pill::before { content: ", "; }`). A line break between two inline elements renders as a space, so a separator written in the HTML can leave output such as "JavaScript , TypeScript".

Empty values: `{{#if field}}...{{/if}}` hides a part when the value is empty. Use it for every optional field, so no label or separator is left behind. `{{x}}` escapes HTML. `{{{x}}}` (three braces) prints the value as HTML, and the page still strips anything unsafe from it.

## Header example: about_me with a photo spot

```handlebars
<header class="about">
  <img class="portrait" src="{{about_me.photo}}" alt="">
  <h1 class="name">{{about_me.full_name}}</h1>
  {{#if about_me.target_job_title}}<p class="role">{{about_me.target_job_title}}</p>{{/if}}
  <ul class="contact">
    {{#if about_me.email}}<li><a href="mailto:{{about_me.email}}">{{about_me.email}}</a></li>{{/if}}
    {{#if about_me.phone}}<li>{{about_me.phone}}</li>{{/if}}
    {{#if about_me.address}}<li>{{about_me.address}}</li>{{/if}}
    {{#each about_me.links}}<li>{{key}}: <a href="{{value}}">{{value}}</a></li>{{/each}}
  </ul>
</header>
```

This is the content of `sections/about_me.hbs` (or it can sit in the layout). Leave out the `<img>` line for a template with no photo spot.

## Section example: summary (single)

```handlebars
<section class="summary-section">
  <h3 class="section-title">{{section_metadata.summary.title}}</h3>
  <p class="summary-text">{{summary}}</p>
</section>
```

## Section example: experience (list)

```handlebars
<section class="experience-section">
  <h3 class="section-title">{{section_metadata.experience.title}}</h3>
  {{#each experience as |job|}}
    <div class="experience-item">
      <h4 class="item-title">{{job.job_title}}</h4>
      <div class="item-subtitle">{{job.company_name}}{{#if job.location}}, {{job.location}}{{/if}}</div>
      <div class="item-dates">{{formatDate job.start_date}} {{cvText "to"}} {{formatDate job.end_date}}</div>
      {{#if job.description}}<p class="item-description">{{job.description}}</p>{{/if}}
      {{#if job.highlights}}
        <ul class="highlights-list">
          {{#each job.highlights}}<li>{{this}}</li>{{/each}}
        </ul>
      {{/if}}
    </div>
  {{/each}}
</section>
```

The loop body can be one element or several; the app marks each item so the user can delete it. Elements next to each other in one element (the company and the location) are fine: each value gets its own editable span.

## Section example: skills (single with a nested list)

```handlebars
<section class="skills-section">
  <h3 class="section-title">{{section_metadata.skills.title}}</h3>
  {{#if skills.summary_text}}<p class="skills-summary">{{skills.summary_text}}</p>{{/if}}
  {{#each skills.categorized as |category|}}
    <div class="skill-category">
      <h4 class="category-title">{{category.category_name}}</h4>
      <div class="skill-list">
        {{#each category.skill_list as |skill|}}<span class="skill-item">{{skill}}</span>{{/each}}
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

All 11 placeholders appear once. Sidebar and main are two runs, each ordered by the CV's section order. A layout may instead print fields itself, as the header example shows, and then it needs no placeholder for that section.
