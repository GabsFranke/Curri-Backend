import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// Layout HTML: an editorial masthead, then the sections in order.
const layoutHtml = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>CV Template</title>
</head>
<body>
    <div class="cv-container">
        <header class="cv-header">
            {{#with about_me}}
                <h1 class="cv-name" data-editable data-path="about_me.full_name">{{full_name}}</h1>
                {{#if target_job_title}}
                    <h2 class="cv-job-title" data-editable data-path="about_me.target_job_title">{{target_job_title}}</h2>
                {{/if}}
                <div class="contact-info">
                    {{#if email}}
                        <span class="contact-item" data-editable data-path="about_me.email">{{email}}</span>
                    {{/if}}
                    {{#if phone}}
                        <span class="contact-item" data-editable data-path="about_me.phone">{{phone}}</span>
                    {{/if}}
                    {{#if address}}
                        <span class="contact-item" data-editable data-path="about_me.address">{{address}}</span>
                    {{/if}}
                </div>
                {{#if links}}
                    <div class="contact-links">
                        {{#each links as |link linkIndex|}}
                            <span class="link-item" data-deletable-item data-path="about_me.links.{{linkIndex}}">{{#if link.key}}<span class="link-key" data-editable data-path="about_me.links.{{linkIndex}}.key">{{link.key}}</span>{{/if}}<a href="{{link.value}}" target="_blank" rel="noopener noreferrer" data-editable data-path="about_me.links.{{linkIndex}}.value">{{link.value}}</a></span>
                        {{/each}}
                    </div>
                {{/if}}
            {{/with}}
        </header>

        <main class="cv-body">
            {{#> section "summary"}}{{/section}}
            {{#> section "experience"}}{{/section}}
            {{#> section "education"}}{{/section}}
            {{#> section "skills"}}{{/section}}
            {{#> section "projects"}}{{/section}}
            {{#> section "certifications"}}{{/section}}
            {{#> section "awards"}}{{/section}}
            {{#> section "publications"}}{{/section}}
            {{#> section "volunteer_experience"}}{{/section}}
            {{#> section "languages"}}{{/section}}
        </main>
    </div>
</body>
</html>
`;

// Section content. Every section is a two-track grid: title and dates in the
// left gutter, content in the right column.
const sections = {
  summary: `
<section class="cv-section flat-section summary-section">
    <h3 class="section-title" data-editable data-path="section_metadata.summary.title">{{section_metadata.summary.title}}</h3>
    <div class="section-body">
        <p class="summary-text" data-editable data-path="summary">{{summary}}</p>
    </div>
</section>
`,
  experience: `
<section class="cv-section dated-section experience-section">
    <h3 class="section-title" data-editable data-path="section_metadata.experience.title">{{section_metadata.experience.title}}</h3>
    {{#each experience as |job jobIndex|}}
        <div class="item" data-deletable-item data-path="experience.{{jobIndex}}">
            <div class="item-when">
                <span class="date-start" data-editable data-path="experience.{{jobIndex}}.start_date">{{formatDate job.start_date}}</span>
                <span class="date-end" data-editable data-path="experience.{{jobIndex}}.end_date">{{formatDate job.end_date}}</span>
            </div>
            <div class="item-main">
                <h4 class="item-title" data-editable data-path="experience.{{jobIndex}}.job_title">{{job.job_title}}</h4>
                <div class="item-subtitle">
                    <span data-editable data-path="experience.{{jobIndex}}.company_name">{{job.company_name}}</span>
                    {{#if job.location}}
                        <span class="item-place" data-editable data-path="experience.{{jobIndex}}.location">{{job.location}}</span>
                    {{/if}}
                </div>
                {{#if job.description}}
                    <div class="item-description" data-editable data-path="experience.{{jobIndex}}.description">{{{job.description}}}</div>
                {{/if}}
                {{#if job.highlights}}
                    <ul class="item-highlights">
                        {{#each job.highlights as |highlight highlightIndex|}}
                            <li data-editable data-deletable-item data-path="experience.{{jobIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>
                        {{/each}}
                    </ul>
                {{/if}}
            </div>
        </div>
    {{/each}}
</section>
`,
  education: `
<section class="cv-section dated-section education-section">
    <h3 class="section-title" data-editable data-path="section_metadata.education.title">{{section_metadata.education.title}}</h3>
    {{#each education as |edu eduIndex|}}
        <div class="item" data-deletable-item data-path="education.{{eduIndex}}">
            <div class="item-when">
                <span class="date-start" data-editable data-path="education.{{eduIndex}}.start_date">{{formatDate edu.start_date}}</span>
                <span class="date-end" data-editable data-path="education.{{eduIndex}}.end_date">{{formatDate edu.end_date}}</span>
            </div>
            <div class="item-main">
                <h4 class="item-title" data-editable data-path="education.{{eduIndex}}.degree_name">{{edu.degree_name}}</h4>
                <div class="item-subtitle">
                    <span data-editable data-path="education.{{eduIndex}}.institution_name">{{edu.institution_name}}</span>
                    {{#if edu.field_of_study}}
                        <span class="item-place" data-editable data-path="education.{{eduIndex}}.field_of_study">{{edu.field_of_study}}</span>
                    {{/if}}
                </div>
                {{#if edu.gpa}}
                    <div class="item-meta"><span class="meta-label">GPA</span><span data-editable data-path="education.{{eduIndex}}.gpa">{{edu.gpa}}</span></div>
                {{/if}}
                {{#if edu.description}}
                    <div class="item-description" data-editable data-path="education.{{eduIndex}}.description">{{{edu.description}}}</div>
                {{/if}}
            </div>
        </div>
    {{/each}}
</section>
`,
  skills: `
<section class="cv-section flat-section skills-section">
    <h3 class="section-title" data-editable data-path="section_metadata.skills.title">{{section_metadata.skills.title}}</h3>
    <div class="section-body">
        {{#if skills.summary_text}}
            <p class="skills-summary" data-editable data-path="skills.summary_text">{{skills.summary_text}}</p>
        {{/if}}
        {{#each skills.categorized as |category categoryIndex|}}
            <div class="skills-category" data-deletable-item data-path="skills.categorized.{{categoryIndex}}">
                <h4 class="category-title" data-editable data-path="skills.categorized.{{categoryIndex}}.category_name">{{category.category_name}}</h4>
                <ul class="skills-list">
                    {{#each category.skill_list as |skill skillIndex|}}
                        <li data-editable data-deletable-item data-path="skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}">{{skill}}</li>
                    {{/each}}
                </ul>
            </div>
        {{/each}}
    </div>
</section>
`,
  projects: `
<section class="cv-section dated-section projects-section">
    <h3 class="section-title" data-editable data-path="section_metadata.projects.title">{{section_metadata.projects.title}}</h3>
    {{#each projects as |proj projIndex|}}
        <div class="item" data-deletable-item data-path="projects.{{projIndex}}">
            <div class="item-when">
                <span class="date-start" data-editable data-path="projects.{{projIndex}}.start_date">{{formatDate proj.start_date}}</span>
                <span class="date-end" data-editable data-path="projects.{{projIndex}}.end_date">{{formatDate proj.end_date}}</span>
            </div>
            <div class="item-main">
                <h4 class="item-title" data-editable data-path="projects.{{projIndex}}.project_name">{{proj.project_name}}</h4>
                {{#if proj.role}}
                    <div class="item-subtitle" data-editable data-path="projects.{{projIndex}}.role">{{proj.role}}</div>
                {{/if}}
                {{#if proj.project_url}}
                    <div class="item-meta"><a href="{{proj.project_url}}" target="_blank" rel="noopener noreferrer" data-editable data-path="projects.{{projIndex}}.project_url">{{proj.project_url}}</a></div>
                {{/if}}
                {{#if proj.repository_url}}
                    <div class="item-meta"><span class="meta-label">Repository</span><a href="{{proj.repository_url}}" target="_blank" rel="noopener noreferrer" data-editable data-path="projects.{{projIndex}}.repository_url">{{proj.repository_url}}</a></div>
                {{/if}}
                {{#if proj.description}}
                    <div class="item-description" data-editable data-path="projects.{{projIndex}}.description">{{{proj.description}}}</div>
                {{/if}}
                {{#if proj.highlights}}
                    <ul class="item-highlights">
                        {{#each proj.highlights as |highlight highlightIndex|}}
                            <li data-editable data-deletable-item data-path="projects.{{projIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>
                        {{/each}}
                    </ul>
                {{/if}}
                {{#if proj.technologies_used}}
                    <div class="item-meta tech-list">
                        <span class="meta-label">Technologies</span>
                        {{#each proj.technologies_used as |tech techIndex|}}
                            <span class="tech-item" data-editable data-deletable-item data-path="projects.{{projIndex}}.technologies_used.{{techIndex}}">{{tech}}</span>
                        {{/each}}
                    </div>
                {{/if}}
            </div>
        </div>
    {{/each}}
</section>
`,
  certifications: `
<section class="cv-section dated-section certifications-section">
    <h3 class="section-title" data-editable data-path="section_metadata.certifications.title">{{section_metadata.certifications.title}}</h3>
    {{#each certifications as |cert certIndex|}}
        <div class="item" data-deletable-item data-path="certifications.{{certIndex}}">
            <div class="item-when">
                <span class="date-start" data-editable data-path="certifications.{{certIndex}}.date_obtained">{{formatDate cert.date_obtained}}</span>
                <span class="date-expiry" data-editable data-path="certifications.{{certIndex}}.expiration_date">{{formatDate cert.expiration_date}}</span>
            </div>
            <div class="item-main">
                <h4 class="item-title" data-editable data-path="certifications.{{certIndex}}.name">{{cert.name}}</h4>
                <div class="item-subtitle" data-editable data-path="certifications.{{certIndex}}.issuing_organization">{{cert.issuing_organization}}</div>
                {{#if cert.credential_id}}
                    <div class="item-meta"><span class="meta-label">Credential ID</span><span data-editable data-path="certifications.{{certIndex}}.credential_id">{{cert.credential_id}}</span></div>
                {{/if}}
                {{#if cert.credential_url}}
                    <div class="item-meta"><a href="{{cert.credential_url}}" target="_blank" rel="noopener noreferrer" data-editable data-path="certifications.{{certIndex}}.credential_url">{{cert.credential_url}}</a></div>
                {{/if}}
            </div>
        </div>
    {{/each}}
</section>
`,
  awards: `
<section class="cv-section dated-section awards-section">
    <h3 class="section-title" data-editable data-path="section_metadata.awards.title">{{section_metadata.awards.title}}</h3>
    {{#each awards as |award awardIndex|}}
        <div class="item" data-deletable-item data-path="awards.{{awardIndex}}">
            <div class="item-when">
                <span class="date-start" data-editable data-path="awards.{{awardIndex}}.date_awarded">{{formatDate award.date_awarded}}</span>
            </div>
            <div class="item-main">
                <h4 class="item-title" data-editable data-path="awards.{{awardIndex}}.name">{{award.name}}</h4>
                <div class="item-subtitle" data-editable data-path="awards.{{awardIndex}}.awarding_body">{{award.awarding_body}}</div>
                {{#if award.description}}
                    <div class="item-description" data-editable data-path="awards.{{awardIndex}}.description">{{{award.description}}}</div>
                {{/if}}
            </div>
        </div>
    {{/each}}
</section>
`,
  publications: `
<section class="cv-section dated-section publications-section">
    <h3 class="section-title" data-editable data-path="section_metadata.publications.title">{{section_metadata.publications.title}}</h3>
    {{#each publications as |pub pubIndex|}}
        <div class="item" data-deletable-item data-path="publications.{{pubIndex}}">
            <div class="item-when">
                <span class="date-start" data-editable data-path="publications.{{pubIndex}}.publication_date">{{formatDate pub.publication_date}}</span>
            </div>
            <div class="item-main">
                <h4 class="item-title" data-editable data-path="publications.{{pubIndex}}.title">{{pub.title}}</h4>
                <div class="item-subtitle" data-editable data-path="publications.{{pubIndex}}.publisher_or_conference">{{pub.publisher_or_conference}}</div>
                {{#if pub.url}}
                    <div class="item-meta"><a href="{{pub.url}}" target="_blank" rel="noopener noreferrer" data-editable data-path="publications.{{pubIndex}}.url">{{pub.url}}</a></div>
                {{/if}}
                {{#if pub.description}}
                    <div class="item-description" data-editable data-path="publications.{{pubIndex}}.description">{{{pub.description}}}</div>
                {{/if}}
            </div>
        </div>
    {{/each}}
</section>
`,
  volunteer_experience: `
<section class="cv-section dated-section volunteer-section">
    <h3 class="section-title" data-editable data-path="section_metadata.volunteer_experience.title">{{section_metadata.volunteer_experience.title}}</h3>
    {{#each volunteer_experience as |vol volIndex|}}
        <div class="item" data-deletable-item data-path="volunteer_experience.{{volIndex}}">
            <div class="item-when">
                <span class="date-start" data-editable data-path="volunteer_experience.{{volIndex}}.start_date">{{formatDate vol.start_date}}</span>
                <span class="date-end" data-editable data-path="volunteer_experience.{{volIndex}}.end_date">{{formatDate vol.end_date}}</span>
            </div>
            <div class="item-main">
                <h4 class="item-title" data-editable data-path="volunteer_experience.{{volIndex}}.role">{{vol.role}}</h4>
                <div class="item-subtitle" data-editable data-path="volunteer_experience.{{volIndex}}.organization_name">{{vol.organization_name}}</div>
                {{#if vol.cause}}
                    <div class="item-meta"><span class="meta-label">Cause</span><span data-editable data-path="volunteer_experience.{{volIndex}}.cause">{{vol.cause}}</span></div>
                {{/if}}
                {{#if vol.description}}
                    <div class="item-description" data-editable data-path="volunteer_experience.{{volIndex}}.description">{{{vol.description}}}</div>
                {{/if}}
                {{#if vol.highlights}}
                    <ul class="item-highlights">
                        {{#each vol.highlights as |highlight highlightIndex|}}
                            <li data-editable data-deletable-item data-path="volunteer_experience.{{volIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>
                        {{/each}}
                    </ul>
                {{/if}}
            </div>
        </div>
    {{/each}}
</section>
`,
  languages: `
<section class="cv-section flat-section languages-section">
    <h3 class="section-title" data-editable data-path="section_metadata.languages.title">{{section_metadata.languages.title}}</h3>
    <div class="section-body languages-grid">
        {{#each languages as |lang langIndex|}}
            <div class="language-item" data-deletable-item data-path="languages.{{langIndex}}">
                <span class="language-name" data-editable data-path="languages.{{langIndex}}.language_name">{{lang.language_name}}</span>
                <span class="language-level" data-editable data-path="languages.{{langIndex}}.proficiency">{{lang.proficiency}}</span>
            </div>
        {{/each}}
    </div>
</section>
`,
};

// Global CSS (applies to the whole template)
const globalCss = `/* Page */
body {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body-text);
    font-weight: var(--typography-font-weight-body);
    color: var(--colors-text-body);
    background-color: var(--colors-background-page);
    line-height: var(--typography-line-spacing-paragraph);
}

a {
    color: inherit;
    text-decoration: none;
}

/* Masthead: thick-thin rule above, thin-thick rule below, name between */
.cv-header {
    text-align: center;
    margin-bottom: var(--layout-spacing-masthead-gap);
}

.cv-header::before,
.cv-header::after {
    content: "";
    display: block;
    block-size: 5px;
}

.cv-header::before {
    border-top: 3px solid var(--colors-border-strong);
    border-bottom: 1px solid var(--colors-border-strong);
    margin-block-end: var(--layout-margins-below-section-header);
}

.cv-header::after {
    border-top: 1px solid var(--colors-border-strong);
    border-bottom: 3px solid var(--colors-border-strong);
    margin-block-start: var(--layout-margins-below-section-header);
}

.cv-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-text-headings);
    margin-block: 0;
    padding-block: var(--layout-margins-below-item-title);
}

.cv-job-title {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-page-subtitle);
    font-weight: var(--typography-font-weight-emphasis);
    letter-spacing: var(--typography-letter-spacing-labels);
    text-transform: uppercase;
    color: var(--colors-text-headings);
    margin-block: var(--layout-margins-below-item-title) var(--layout-margins-below-section-header);
}

.contact-info,
.contact-links {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    font-size: var(--typography-font-size-meta);
    line-height: var(--typography-line-spacing-paragraph);
    color: var(--colors-text-subtle);
}

.contact-info {
    border-top: 1px solid var(--colors-border-separator);
    padding-block-start: var(--layout-margins-below-item-title);
}

.contact-item + .contact-item::before,
.link-item + .link-item::before {
    content: "\\00B7";
    margin-inline: var(--layout-spacing-inline-separator);
    color: var(--colors-text-headings);
}

.link-key {
    font-weight: var(--typography-font-weight-emphasis);
    letter-spacing: var(--typography-letter-spacing-labels);
    text-transform: uppercase;
    color: var(--colors-text-headings);
    margin-inline-end: var(--layout-margins-below-item-title);
}

.link-key::after {
    content: ":";
}

/* Sections: a hairline, then the title in the gutter */
.cv-section {
    border-top: 1px solid var(--colors-border-separator);
    padding-block-start: var(--layout-margins-below-section-header);
    margin-block-end: var(--layout-spacing-between-sections);
}

.cv-body > .cv-section:first-child {
    border-top: none;
    padding-block-start: 0;
}

.section-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-headings);
    letter-spacing: var(--typography-letter-spacing-labels);
    line-height: var(--typography-line-spacing-headings);
    text-transform: uppercase;
    color: var(--colors-text-headings);
    margin-block: 0;
    padding-block-start: 0.3em;
    break-after: avoid;
}

/* Dated sections: title row first, then items on the two-track grid */
.dated-section .section-title {
    inline-size: var(--layout-columns-title-width);
    margin-block-end: var(--layout-margins-below-section-header);
}

/* Flat sections: the title sits beside the content */
.flat-section {
    display: grid;
    grid-template-columns: var(--layout-columns-title-width) minmax(0, 1fr);
    column-gap: var(--layout-columns-gap);
}

.item {
    display: grid;
    grid-template-columns: var(--layout-columns-title-width) minmax(0, 1fr);
    column-gap: var(--layout-columns-gap);
    margin-block-end: var(--layout-margins-between-items);
    break-inside: avoid;
}

.item:last-child {
    margin-block-end: 0;
}

.item-when {
    font-size: var(--typography-font-size-meta);
    line-height: var(--typography-line-spacing-paragraph);
    color: var(--colors-text-subtle);
    padding-block-start: 0.15em;
}

.date-start,
.date-end,
.date-expiry {
    display: block;
}

.date-start:not(:empty) + .date-end:not(:empty)::before {
    content: "to ";
}

.date-expiry:not(:empty)::before {
    content: "Expires ";
}

.item-title {
    font-size: var(--typography-font-size-item-title);
    font-weight: var(--typography-font-weight-emphasis);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-text-headings);
    margin-block: 0;
}

.item-subtitle {
    font-size: var(--typography-font-size-item-subtitle);
    color: var(--colors-text-body);
    margin-block: var(--layout-margins-below-item-title) 0;
}

.item-place {
    color: var(--colors-text-subtle);
}

.item-place::before {
    content: "\\00B7";
    margin-inline: var(--layout-spacing-inline-separator);
    color: var(--colors-text-headings);
}

.item-meta {
    font-size: var(--typography-font-size-meta);
    color: var(--colors-text-subtle);
    margin-block-start: var(--layout-margins-below-item-title);
    overflow-wrap: anywhere;
}

.meta-label {
    font-weight: var(--typography-font-weight-emphasis);
    letter-spacing: var(--typography-letter-spacing-labels);
    text-transform: uppercase;
    color: var(--colors-text-headings);
    margin-inline-end: var(--layout-spacing-inline-separator);
}

.item-description {
    margin-block-start: var(--layout-margins-below-item-title);
}

.item-description p {
    margin-block: 0;
}

.item-highlights {
    list-style: none;
    padding-inline-start: 0;
    margin-block: var(--layout-margins-below-item-title) 0;
}

.item-highlights li {
    position: relative;
    padding-inline-start: var(--layout-spacing-bullet-indent);
    margin-block-end: var(--layout-margins-between-list-items);
}

.item-highlights li::before {
    content: "";
    position: absolute;
    inset-inline-start: 0;
    inset-block-start: 0.7em;
    inline-size: 4px;
    block-size: 4px;
    background: var(--colors-text-headings);
}

.tech-list {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: var(--layout-spacing-inline-separator);
}

.tech-item:not(:last-child)::after {
    content: "\\00B7";
    margin-inline-start: var(--layout-spacing-inline-separator);
    color: var(--colors-text-headings);
}

/* Summary: a slightly larger lede */
.summary-text {
    font-size: var(--typography-font-size-lede);
    line-height: var(--typography-line-spacing-paragraph);
    color: var(--colors-text-headings);
    margin-block: 0;
}

/* Languages */
.languages-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: var(--layout-columns-gap);
}

.language-item {
    margin-block-end: var(--layout-margins-between-list-items);
}

.language-name {
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
}

.language-level {
    font-size: var(--typography-font-size-meta);
    color: var(--colors-text-subtle);
}

.language-level::before {
    content: "\\00B7";
    margin-inline-end: var(--layout-spacing-inline-separator);
    color: var(--colors-text-headings);
}
`;

// Section-specific CSS
const sectionCss = {
  skills: `
/* Skills: category name in a narrow track, skills run on beside it */
.skills-summary {
    margin-block: 0 var(--layout-margins-between-list-items);
}

.skills-category {
    display: grid;
    grid-template-columns: minmax(0, 0.3fr) minmax(0, 1fr);
    column-gap: var(--layout-columns-gap);
    padding-block: var(--layout-margins-between-list-items);
    border-bottom: 1px solid var(--colors-border-separator);
    break-inside: avoid;
}

.skills-category:last-child {
    border-bottom: none;
}

.category-title {
    font-size: var(--typography-font-size-item-subtitle);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin-block: 0;
}

.skills-list {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--layout-spacing-inline-separator);
    list-style: none;
    padding-inline-start: 0;
    margin-block: 0;
}

.skills-list li:not(:last-child)::after {
    content: "\\00B7";
    margin-inline-start: var(--layout-spacing-inline-separator);
    color: var(--colors-text-headings);
}
`,
};

export const classic_columnarData = {
  seed_key: 'classic-columnar',
  name: 'Classic Columnar',
  description: `An editorial ledger. A serif masthead sits over a two-track grid: section titles and dates in a narrow left gutter, content in a wide right column, so the eye runs down one clean vertical line. Thin rules, one ink tone, no decoration.`,
  styleIds: ['classic', 'simple', 'professional'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,

  style_variables: styleVariables,
  is_public: true,
};
