import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// Layout: centred masthead, then one column of sections.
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
                {{#if (or address email phone)}}
                <div class="contact-row contact-primary">
                    {{#if address}}
                    <span class="contact-item" data-editable data-path="about_me.address">{{address}}</span>
                    {{/if}}
                    {{#if email}}
                    <span class="contact-item" data-editable data-path="about_me.email">{{email}}</span>
                    {{/if}}
                    {{#if phone}}
                    <span class="contact-item" data-editable data-path="about_me.phone">{{phone}}</span>
                    {{/if}}
                </div>
                {{/if}}
                {{#if links}}
                <div class="contact-row contact-links">
                    {{#each links as |link linkIndex|}}
                    <span class="contact-link" data-deletable-item data-path="about_me.links.{{linkIndex}}">
                        {{#if link.key}}<span class="contact-link-key" data-editable data-path="about_me.links.{{linkIndex}}.key">{{link.key}}</span>{{/if}}
                        <span class="contact-link-value" data-editable data-path="about_me.links.{{linkIndex}}.value">{{link.value}}</span>
                    </span>
                    {{/each}}
                </div>
                {{/if}}
            </div>
            {{/with}}
        </header>

        <main class="cv-main">
            {{#> section "summary"}}{{/section}}

            {{#> section "experience"}}{{/section}}

            {{#> section "education"}}{{/section}}

            {{#> section "publications"}}{{/section}}

            {{#> section "projects"}}{{/section}}

            {{#> section "awards"}}{{/section}}

            {{#> section "certifications"}}{{/section}}

            {{#> section "volunteer_experience"}}{{/section}}

            {{#> section "skills"}}{{/section}}

            {{#> section "languages"}}{{/section}}
        </main>
    </div>
</body>
</html>
`;

const sections = {
  summary: `
<section class="cv-section summary-section">
    <h3 class="section-title" data-editable data-path="section_metadata.summary.title">{{section_metadata.summary.title}}</h3>
    <p class="summary-text" data-editable data-path="summary">{{summary}}</p>
</section>
`,

  experience: `
<section class="cv-section experience-section">
    <h3 class="section-title" data-editable data-path="section_metadata.experience.title">{{section_metadata.experience.title}}</h3>
    {{#each experience as |job jobIndex|}}
    <div class="cv-item experience-item" data-deletable-item data-path="experience.{{jobIndex}}">
        <div class="item-header">
            {{#if job.job_title}}
            <span class="item-title" data-editable data-path="experience.{{jobIndex}}.job_title">{{job.job_title}}</span>
            {{/if}}
            {{#if (or job.start_date job.end_date)}}
            <span class="item-date">
                {{#if job.start_date}}<span data-editable data-path="experience.{{jobIndex}}.start_date">{{formatDate job.start_date}}</span>{{/if}}{{#if job.start_date}}{{#if job.end_date}}<span class="date-sep"> - </span>{{/if}}{{/if}}{{#if job.end_date}}<span data-editable data-path="experience.{{jobIndex}}.end_date">{{formatDate job.end_date}}</span>{{/if}}
            </span>
            {{/if}}
            {{#if job.company_name}}
            <span class="item-subtitle" data-editable data-path="experience.{{jobIndex}}.company_name">{{job.company_name}}</span>
            {{/if}}
            {{#if job.location}}
            <span class="item-meta" data-editable data-path="experience.{{jobIndex}}.location">{{job.location}}</span>
            {{/if}}
        </div>
        {{#if job.description}}
        <p class="item-description" data-editable data-path="experience.{{jobIndex}}.description">{{job.description}}</p>
        {{/if}}
        {{#if job.highlights}}
        <ul class="highlights-list">
            {{#each job.highlights as |highlight highlightIndex|}}
            <li class="highlight-item" data-deletable-item data-path="experience.{{jobIndex}}.highlights.{{highlightIndex}}">
                <span data-editable data-path="experience.{{jobIndex}}.highlights.{{highlightIndex}}">{{highlight}}</span>
            </li>
            {{/each}}
        </ul>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  projects: `
<section class="cv-section projects-section">
    <h3 class="section-title" data-editable data-path="section_metadata.projects.title">{{section_metadata.projects.title}}</h3>
    {{#each projects as |project projectIndex|}}
    <div class="cv-item project-item" data-deletable-item data-path="projects.{{projectIndex}}">
        <div class="item-header">
            {{#if project.project_name}}
            <span class="item-title" data-editable data-path="projects.{{projectIndex}}.project_name">{{project.project_name}}</span>
            {{/if}}
            {{#if (or project.start_date project.end_date)}}
            <span class="item-date">
                {{#if project.start_date}}<span data-editable data-path="projects.{{projectIndex}}.start_date">{{formatDate project.start_date}}</span>{{/if}}{{#if project.start_date}}{{#if project.end_date}}<span class="date-sep"> - </span>{{/if}}{{/if}}{{#if project.end_date}}<span data-editable data-path="projects.{{projectIndex}}.end_date">{{formatDate project.end_date}}</span>{{/if}}
            </span>
            {{/if}}
            {{#if project.role}}
            <span class="item-subtitle" data-editable data-path="projects.{{projectIndex}}.role">{{project.role}}</span>
            {{/if}}
        </div>
        {{#if (or project.project_url project.repository_url)}}
        <div class="item-links">
            {{#if project.project_url}}
            <span class="item-link">
                <span class="meta-label">Project</span>
                <a href="{{project.project_url}}" target="_blank" data-editable data-path="projects.{{projectIndex}}.project_url">{{project.project_url}}</a>
            </span>
            {{/if}}
            {{#if project.repository_url}}
            <span class="item-link">
                <span class="meta-label">Repository</span>
                <a href="{{project.repository_url}}" target="_blank" data-editable data-path="projects.{{projectIndex}}.repository_url">{{project.repository_url}}</a>
            </span>
            {{/if}}
        </div>
        {{/if}}
        {{#if project.description}}
        <p class="item-description" data-editable data-path="projects.{{projectIndex}}.description">{{project.description}}</p>
        {{/if}}
        {{#if project.highlights}}
        <ul class="highlights-list">
            {{#each project.highlights as |highlight highlightIndex|}}
            <li class="highlight-item" data-deletable-item data-path="projects.{{projectIndex}}.highlights.{{highlightIndex}}">
                <span data-editable data-path="projects.{{projectIndex}}.highlights.{{highlightIndex}}">{{highlight}}</span>
            </li>
            {{/each}}
        </ul>
        {{/if}}
        {{#if project.technologies_used}}
        <div class="item-tech">
            <span class="meta-label">Technologies</span>
            {{#each project.technologies_used as |tech techIndex|}}
            <span class="tech-tag" data-deletable-item data-path="projects.{{projectIndex}}.technologies_used.{{techIndex}}"><span data-editable data-path="projects.{{projectIndex}}.technologies_used.{{techIndex}}">{{tech}}</span></span>
            {{/each}}
        </div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  skills: `
<section class="cv-section skills-section">
    <h3 class="section-title" data-editable data-path="section_metadata.skills.title">{{section_metadata.skills.title}}</h3>
    {{#if skills.summary_text}}
    <p class="skills-summary" data-editable data-path="skills.summary_text">{{skills.summary_text}}</p>
    {{/if}}
    {{#each skills.categorized as |category categoryIndex|}}
    <div class="skill-category" data-deletable-item data-path="skills.categorized.{{categoryIndex}}">
        <div class="category-title" data-editable data-path="skills.categorized.{{categoryIndex}}.category_name">{{category.category_name}}</div>
        <div class="skill-list">
            {{#each category.skill_list as |skill skillIndex|}}
            <span class="skill-item" data-deletable-item data-path="skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}"><span data-editable data-path="skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}">{{skill}}</span></span>
            {{/each}}
        </div>
    </div>
    {{/each}}
</section>
`,

  education: `
<section class="cv-section education-section">
    <h3 class="section-title" data-editable data-path="section_metadata.education.title">{{section_metadata.education.title}}</h3>
    {{#each education as |edu eduIndex|}}
    <div class="cv-item education-item" data-deletable-item data-path="education.{{eduIndex}}">
        <div class="item-header">
            <span class="item-title-line">
                {{#if edu.degree_name}}<span class="item-title" data-editable data-path="education.{{eduIndex}}.degree_name">{{edu.degree_name}}</span>{{/if}}{{#if edu.degree_name}}{{#if edu.field_of_study}}<span class="item-title-sep">, </span>{{/if}}{{/if}}{{#if edu.field_of_study}}<span class="item-field" data-editable data-path="education.{{eduIndex}}.field_of_study">{{edu.field_of_study}}</span>{{/if}}
            </span>
            {{#if (or edu.start_date edu.end_date)}}
            <span class="item-date">
                {{#if edu.start_date}}<span data-editable data-path="education.{{eduIndex}}.start_date">{{formatDate edu.start_date}}</span>{{/if}}{{#if edu.start_date}}{{#if edu.end_date}}<span class="date-sep"> - </span>{{/if}}{{/if}}{{#if edu.end_date}}<span data-editable data-path="education.{{eduIndex}}.end_date">{{formatDate edu.end_date}}</span>{{/if}}
            </span>
            {{/if}}
            {{#if edu.institution_name}}
            <span class="item-subtitle" data-editable data-path="education.{{eduIndex}}.institution_name">{{edu.institution_name}}</span>
            {{/if}}
            {{#if edu.gpa}}
            <span class="item-meta"><span class="meta-label">GPA</span> <span data-editable data-path="education.{{eduIndex}}.gpa">{{edu.gpa}}</span></span>
            {{/if}}
        </div>
        {{#if edu.description}}
        <p class="item-description" data-editable data-path="education.{{eduIndex}}.description">{{edu.description}}</p>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  certifications: `
<section class="cv-section certifications-section">
    <h3 class="section-title" data-editable data-path="section_metadata.certifications.title">{{section_metadata.certifications.title}}</h3>
    {{#each certifications as |cert certIndex|}}
    <div class="cv-item certification-item" data-deletable-item data-path="certifications.{{certIndex}}">
        <div class="item-header">
            {{#if cert.name}}
            <span class="item-title" data-editable data-path="certifications.{{certIndex}}.name">{{cert.name}}</span>
            {{/if}}
            {{#if cert.date_obtained}}
            <span class="item-date"><span data-editable data-path="certifications.{{certIndex}}.date_obtained">{{formatDate cert.date_obtained}}</span></span>
            {{/if}}
            {{#if cert.issuing_organization}}
            <span class="item-subtitle" data-editable data-path="certifications.{{certIndex}}.issuing_organization">{{cert.issuing_organization}}</span>
            {{/if}}
            {{#if cert.expiration_date}}
            <span class="item-meta"><span class="meta-label">Expires</span> <span data-editable data-path="certifications.{{certIndex}}.expiration_date">{{formatDate cert.expiration_date}}</span></span>
            {{/if}}
        </div>
        {{#if (or cert.credential_id cert.credential_url)}}
        <div class="item-links">
            {{#if cert.credential_id}}
            <span class="item-link">
                <span class="meta-label">Credential ID</span>
                <span data-editable data-path="certifications.{{certIndex}}.credential_id">{{cert.credential_id}}</span>
            </span>
            {{/if}}
            {{#if cert.credential_url}}
            <span class="item-link">
                <span class="meta-label">Verify</span>
                <a href="{{cert.credential_url}}" target="_blank" data-editable data-path="certifications.{{certIndex}}.credential_url">{{cert.credential_url}}</a>
            </span>
            {{/if}}
        </div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  awards: `
<section class="cv-section awards-section">
    <h3 class="section-title" data-editable data-path="section_metadata.awards.title">{{section_metadata.awards.title}}</h3>
    {{#each awards as |award awardIndex|}}
    <div class="cv-item award-item" data-deletable-item data-path="awards.{{awardIndex}}">
        <div class="item-header">
            {{#if award.name}}
            <span class="item-title" data-editable data-path="awards.{{awardIndex}}.name">{{award.name}}</span>
            {{/if}}
            {{#if award.date_awarded}}
            <span class="item-date"><span data-editable data-path="awards.{{awardIndex}}.date_awarded">{{formatDate award.date_awarded}}</span></span>
            {{/if}}
            {{#if award.awarding_body}}
            <span class="item-subtitle" data-editable data-path="awards.{{awardIndex}}.awarding_body">{{award.awarding_body}}</span>
            {{/if}}
        </div>
        {{#if award.description}}
        <p class="item-description" data-editable data-path="awards.{{awardIndex}}.description">{{award.description}}</p>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  publications: `
<section class="cv-section publications-section">
    <h3 class="section-title" data-editable data-path="section_metadata.publications.title">{{section_metadata.publications.title}}</h3>
    {{#each publications as |pub pubIndex|}}
    <div class="cv-item publication-item" data-deletable-item data-path="publications.{{pubIndex}}">
        <div class="item-header">
            {{#if pub.title}}
            <span class="item-title" data-editable data-path="publications.{{pubIndex}}.title">{{pub.title}}</span>
            {{/if}}
            {{#if pub.publication_date}}
            <span class="item-date"><span data-editable data-path="publications.{{pubIndex}}.publication_date">{{formatDate pub.publication_date}}</span></span>
            {{/if}}
            {{#if pub.publisher_or_conference}}
            <span class="item-subtitle" data-editable data-path="publications.{{pubIndex}}.publisher_or_conference">{{pub.publisher_or_conference}}</span>
            {{/if}}
        </div>
        {{#if pub.url}}
        <div class="item-links">
            <span class="item-link">
                <span class="meta-label">Link</span>
                <a href="{{pub.url}}" target="_blank" data-editable data-path="publications.{{pubIndex}}.url">{{pub.url}}</a>
            </span>
        </div>
        {{/if}}
        {{#if pub.description}}
        <p class="item-description" data-editable data-path="publications.{{pubIndex}}.description">{{pub.description}}</p>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  volunteer_experience: `
<section class="cv-section volunteer-section">
    <h3 class="section-title" data-editable data-path="section_metadata.volunteer_experience.title">{{section_metadata.volunteer_experience.title}}</h3>
    {{#each volunteer_experience as |vol volIndex|}}
    <div class="cv-item volunteer-item" data-deletable-item data-path="volunteer_experience.{{volIndex}}">
        <div class="item-header">
            {{#if vol.role}}
            <span class="item-title" data-editable data-path="volunteer_experience.{{volIndex}}.role">{{vol.role}}</span>
            {{/if}}
            {{#if (or vol.start_date vol.end_date)}}
            <span class="item-date">
                {{#if vol.start_date}}<span data-editable data-path="volunteer_experience.{{volIndex}}.start_date">{{formatDate vol.start_date}}</span>{{/if}}{{#if vol.start_date}}{{#if vol.end_date}}<span class="date-sep"> - </span>{{/if}}{{/if}}{{#if vol.end_date}}<span data-editable data-path="volunteer_experience.{{volIndex}}.end_date">{{formatDate vol.end_date}}</span>{{/if}}
            </span>
            {{/if}}
            {{#if vol.organization_name}}
            <span class="item-subtitle" data-editable data-path="volunteer_experience.{{volIndex}}.organization_name">{{vol.organization_name}}</span>
            {{/if}}
            {{#if vol.cause}}
            <span class="item-meta"><span class="meta-label">Cause</span> <span data-editable data-path="volunteer_experience.{{volIndex}}.cause">{{vol.cause}}</span></span>
            {{/if}}
        </div>
        {{#if vol.description}}
        <p class="item-description" data-editable data-path="volunteer_experience.{{volIndex}}.description">{{vol.description}}</p>
        {{/if}}
        {{#if vol.highlights}}
        <ul class="highlights-list">
            {{#each vol.highlights as |highlight highlightIndex|}}
            <li class="highlight-item" data-deletable-item data-path="volunteer_experience.{{volIndex}}.highlights.{{highlightIndex}}">
                <span data-editable data-path="volunteer_experience.{{volIndex}}.highlights.{{highlightIndex}}">{{highlight}}</span>
            </li>
            {{/each}}
        </ul>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  languages: `
<section class="cv-section languages-section">
    <h3 class="section-title" data-editable data-path="section_metadata.languages.title">{{section_metadata.languages.title}}</h3>
    <div class="languages-grid">
        {{#each languages as |lang langIndex|}}
        <div class="language-item" data-deletable-item data-path="languages.{{langIndex}}">
            <span class="language-name" data-editable data-path="languages.{{langIndex}}.language_name">{{lang.language_name}}</span>
            {{#if lang.proficiency}}
            <span class="language-level" data-editable data-path="languages.{{langIndex}}.proficiency">{{lang.proficiency}}</span>
            {{/if}}
        </div>
        {{/each}}
    </div>
</section>
`,
};

const globalCss = `/* Page */
body {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body-text);
    font-weight: var(--typography-font-weight-body);
    color: var(--colors-text-body);
    background-color: var(--colors-background-page);
    line-height: var(--typography-line-spacing-paragraph);
    text-rendering: optimizeLegibility;
    font-variant-ligatures: none;
    font-feature-settings: "liga" 0, "clig" 0, "dlig" 0, "calt" 0;
}

.cv-container {
}

/* Masthead: centred name, quiet contact lines, double rule */
.cv-header {
    text-align: center;
    padding-bottom: var(--layout-padding-header-bottom);
    margin-bottom: var(--layout-margins-below-header);
    border-bottom: 3px double var(--colors-theme-accent);
}

.cv-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    letter-spacing: var(--typography-letter-spacing-page-title);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-text-headings);
    margin-block: 0 var(--layout-margins-below-page-title);
}

.cv-job-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-sub-title);
    font-weight: var(--typography-font-weight-headings);
    font-variant-caps: small-caps;
    letter-spacing: var(--typography-letter-spacing-job-title);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-theme-accent);
    margin-block: 0 var(--layout-margins-below-job-title);
}

.contact-info {
    font-size: var(--typography-font-size-contact-info);
    color: var(--colors-text-subtle);
    display: flex;
    flex-direction: column;
    gap: var(--layout-spacing-contact-row-gap);
}

.contact-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    column-gap: var(--layout-spacing-contact-info-separator);
}

.contact-primary .contact-item:not(:last-child)::after {
    content: "\\00B7";
    margin-inline-start: var(--layout-spacing-contact-info-separator);
}

.contact-links {
    column-gap: var(--layout-spacing-item-links-gap);
}

.contact-link-key {
    font-variant-caps: all-small-caps;
    letter-spacing: var(--typography-letter-spacing-labels);
    margin-inline-end: var(--layout-spacing-label-gap);
}

/* Sections */
.cv-main {
    display: block;
}

.cv-section {
    margin-top: var(--layout-spacing-section-spacing);
}

.section-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-headings);
    font-variant-caps: small-caps;
    letter-spacing: var(--typography-letter-spacing-section-title);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-theme-accent);
    padding-bottom: var(--layout-padding-section-title-bottom);
    margin-block: 0 var(--layout-margins-below-section-title);
    border-bottom: 1px solid var(--colors-theme-divider);
    break-after: avoid;
}

.summary-text,
.skills-summary,
.item-description {
    margin-block: 0;
}

.skills-summary {
    margin-block: 0 var(--layout-margins-between-items);
}

/* Items */
.cv-item + .cv-item {
    margin-top: var(--layout-margins-between-items);
}

.item-header {
    display: grid;
    grid-template-columns: 1fr auto;
    column-gap: var(--layout-spacing-item-date-left);
    row-gap: var(--layout-margins-between-item-parts);
    align-items: baseline;
    break-after: avoid;
}

.item-title,
.item-title-line {
    grid-column: 1;
    grid-row: 1;
}

.item-title,
.item-field {
    font-size: var(--typography-font-size-item-title);
    font-weight: var(--typography-font-weight-bold);
    color: var(--colors-text-headings);
    line-height: var(--typography-line-spacing-headings);
}

.item-field {
    font-weight: var(--typography-font-weight-body);
}

.item-title-sep {
    font-size: var(--typography-font-size-item-title);
    color: var(--colors-text-headings);
}

.item-date {
    grid-column: 2;
    grid-row: 1;
    font-size: var(--typography-font-size-item-date);
    color: var(--colors-text-subtle);
    text-align: right;
    white-space: nowrap;
}

.item-subtitle {
    grid-column: 1;
    grid-row: 2;
    font-size: var(--typography-font-size-item-subtitle);
    color: var(--colors-text-body);
}

.item-meta {
    grid-column: 2;
    grid-row: 2;
    font-size: var(--typography-font-size-item-meta);
    color: var(--colors-text-subtle);
    text-align: right;
}

.meta-label {
    font-variant-caps: all-small-caps;
    letter-spacing: var(--typography-letter-spacing-labels);
    color: var(--colors-text-subtle);
    margin-inline-end: var(--layout-spacing-label-gap);
}

.item-link .meta-label {
    color: var(--colors-theme-accent);
}

.item-links {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--layout-spacing-item-links-gap);
    margin-top: var(--layout-margins-between-item-parts);
    font-size: var(--typography-font-size-item-meta);
    color: var(--colors-text-subtle);
}

.item-links a {
    color: var(--colors-text-subtle);
    text-decoration: none;
    overflow-wrap: anywhere;
}

.item-description {
    margin-top: var(--layout-margins-item-description-top);
}

.highlights-list {
    list-style-type: disc;
    list-style-position: outside;
    padding-inline-start: var(--layout-spacing-highlights-list-indent);
    margin-block: var(--layout-margins-below-list-item) 0;
}

.highlight-item {
    margin-bottom: var(--layout-margins-highlight-item-bottom);
    padding-inline-start: var(--layout-spacing-label-gap);
}

.highlight-item::marker {
    color: var(--colors-theme-accent);
}

.highlight-item:last-child {
    margin-block-end: 0;
}

.item-tech {
    margin-top: var(--layout-margins-below-list-item);
    font-size: var(--typography-font-size-item-meta);
    color: var(--colors-text-subtle);
}

.tech-tag:not(:last-child)::after {
    content: ",";
}
`;

const sectionCss = {
  skills: `
/* Skills: one row per category, label in a left gutter */
.skill-category {
    display: grid;
    grid-template-columns: var(--layout-spacing-skill-label-width) 1fr;
    column-gap: var(--layout-spacing-skill-label-gap);
    align-items: baseline;
    break-inside: avoid;
}

.skill-category + .skill-category {
    margin-top: var(--layout-spacing-skill-row-gap);
}

.category-title {
    font-variant-caps: small-caps;
    font-weight: var(--typography-font-weight-bold);
    letter-spacing: var(--typography-letter-spacing-labels);
    color: var(--colors-text-headings);
    line-height: var(--typography-line-spacing-headings);
}

.skill-item:not(:last-child)::after {
    content: ",";
}
`,
  languages: `
/* Languages: two quiet columns, name then level */
.languages-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    column-gap: var(--layout-spacing-languages-column-gap);
    row-gap: var(--layout-spacing-languages-row-gap);
}

.language-item {
    break-inside: avoid;
}

.language-name {
    font-weight: var(--typography-font-weight-bold);
    color: var(--colors-text-headings);
}

.language-level {
    font-size: var(--typography-font-size-item-meta);
    color: var(--colors-text-subtle);
}

.language-name + .language-level::before {
    content: "\\00B7";
    margin-inline: var(--layout-spacing-label-gap);
}
`,
};

export const classic_professionalData = {
  seed_key: 'classic-professional',
  name: 'Classic Professional',
  description: `A traditional single-column CV in the manner of an academic or legal curriculum vitae: refined serif type, small-caps section titles with a hairline, a centred masthead and a restrained oxblood accent.`,
  styleIds: ['classic', 'simple', 'professional'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,

  style_variables: styleVariables,
  // The persona its previews show: an academic or legal CV, so the attorney
  sample_persona: { persona: 'olivia-thompson' },
  is_public: true,
};
