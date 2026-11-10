import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// Layout: a centred masthead (name, title, every contact detail), then two
// balanced columns split by a fine central rule. The main column comes first
// in the markup so a parser reads summary and experience before the sidebar;
// row-reverse puts it on the right.
const layoutHtml = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>CV Template</title>
</head>
<body>
    <div class="cv-container">
        <header class="masthead">
            {{#with about_me}}
            <h1 class="applicant-name" data-editable data-path="about_me.full_name">{{full_name}}</h1>
            {{#if target_job_title}}
            <p class="applicant-title" data-editable data-path="about_me.target_job_title">{{target_job_title}}</p>
            {{/if}}
            <div class="masthead-ornament"><span class="ornament-mark"></span></div>
            {{#if (or email phone address)}}
            <div class="contact-line">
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
            {{/if}}
            {{#if links}}
            <div class="link-line">
                {{#each links as |link linkIndex|}}
                <span class="link-item" data-deletable-item data-path="about_me.links.{{linkIndex}}">
                    {{#if link.key}}
                    <span class="link-key" data-editable data-path="about_me.links.{{linkIndex}}.key">{{link.key}}</span>
                    {{/if}}
                    <span class="link-value" data-editable data-path="about_me.links.{{linkIndex}}.value">{{link.value}}</span>
                </span>
                {{/each}}
            </div>
            {{/if}}
            {{/with}}
        </header>

        <div class="cv-main">
            <main class="main-column">
                {{#> section "summary"}}{{/section}}

                {{#> section "experience"}}{{/section}}

                {{#> section "education"}}{{/section}}

                {{#> section "projects"}}{{/section}}

                {{#> section "volunteer_experience"}}{{/section}}
            </main>

            <aside class="side-column">
                {{#> section "skills"}}{{/section}}

                {{#> section "languages"}}{{/section}}

                {{#> section "certifications"}}{{/section}}

                {{#> section "awards"}}{{/section}}

                {{#> section "publications"}}{{/section}}
            </aside>
        </div>
    </div>
</body>
</html>
`;

const sections = {
  summary: `
<section class="cv-section summary-section">
    <h2 class="section-title" data-editable data-path="section_metadata.summary.title">{{section_metadata.summary.title}}</h2>
    <div class="summary-content" data-editable data-path="summary">{{{summary}}}</div>
</section>
`,

  education: `
<section class="cv-section">
    <h2 class="section-title" data-editable data-path="section_metadata.education.title">{{section_metadata.education.title}}</h2>
    {{#each education as |edu eduIndex|}}
    <div class="item education-item" data-deletable-item data-path="education.{{eduIndex}}">
        <div class="item-head">
            <h3 class="item-title" data-editable data-path="education.{{eduIndex}}.institution_name">{{edu.institution_name}}</h3>
            {{#if (or edu.start_date edu.end_date)}}
            <span class="item-date"><span data-editable data-path="education.{{eduIndex}}.start_date">{{formatDate edu.start_date}}</span>{{#if edu.start_date}}{{#if edu.end_date}} - {{/if}}{{/if}}<span data-editable data-path="education.{{eduIndex}}.end_date">{{formatDate edu.end_date}}</span></span>
            {{/if}}
        </div>
        {{#if edu.degree_name}}
        <p class="item-subtitle" data-editable data-path="education.{{eduIndex}}.degree_name">{{edu.degree_name}}</p>
        {{/if}}
        {{#if edu.field_of_study}}
        <p class="item-field" data-editable data-path="education.{{eduIndex}}.field_of_study">{{edu.field_of_study}}</p>
        {{/if}}
        {{#if edu.gpa}}
        <p class="item-meta"><span class="meta-label">GPA</span> <span data-editable data-path="education.{{eduIndex}}.gpa">{{edu.gpa}}</span></p>
        {{/if}}
        {{#if edu.description}}
        <div class="item-description" data-editable data-path="education.{{eduIndex}}.description">{{{edu.description}}}</div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  skills: `
<section class="cv-section">
    <h2 class="section-title" data-editable data-path="section_metadata.skills.title">{{section_metadata.skills.title}}</h2>
    {{#if skills.summary_text}}
    <p class="skills-summary" data-editable data-path="skills.summary_text">{{skills.summary_text}}</p>
    {{/if}}
    {{#each skills.categorized as |category catIndex|}}
    <div class="skills-category" data-deletable-item data-path="skills.categorized.{{catIndex}}">
        <h3 class="category-title" data-editable data-path="skills.categorized.{{catIndex}}.category_name">{{category.category_name}}</h3>
        <div class="inline-list">
            {{#each category.skill_list as |skill skillIndex|}}
            <span class="inline-item" data-editable data-deletable-item data-path="skills.categorized.{{catIndex}}.skill_list.{{skillIndex}}">{{skill}}</span>
            {{/each}}
        </div>
    </div>
    {{/each}}
</section>
`,

  languages: `
<section class="cv-section">
    <h2 class="section-title" data-editable data-path="section_metadata.languages.title">{{section_metadata.languages.title}}</h2>
    {{#each languages as |lang langIndex|}}
    <div class="language-item" data-deletable-item data-path="languages.{{langIndex}}">
        <span class="language-name" data-editable data-path="languages.{{langIndex}}.language_name">{{lang.language_name}}</span>
        {{#if lang.proficiency}}
        <span class="language-level" data-editable data-path="languages.{{langIndex}}.proficiency">{{lang.proficiency}}</span>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  experience: `
<section class="cv-section">
    <h2 class="section-title" data-editable data-path="section_metadata.experience.title">{{section_metadata.experience.title}}</h2>
    {{#each experience as |job jobIndex|}}
    <div class="item experience-item" data-deletable-item data-path="experience.{{jobIndex}}">
        <div class="item-head">
            <h3 class="item-title" data-editable data-path="experience.{{jobIndex}}.job_title">{{job.job_title}}</h3>
            {{#if (or job.start_date job.end_date)}}
            <span class="item-date"><span data-editable data-path="experience.{{jobIndex}}.start_date">{{formatDate job.start_date}}</span>{{#if job.start_date}}{{#if job.end_date}} - {{/if}}{{/if}}<span data-editable data-path="experience.{{jobIndex}}.end_date">{{formatDate job.end_date}}</span></span>
            {{/if}}
        </div>
        {{#if (or job.company_name job.location)}}
        <p class="item-subtitle">
            {{#if job.company_name}}
            <span class="company" data-editable data-path="experience.{{jobIndex}}.company_name">{{job.company_name}}</span>
            {{/if}}
            {{#if job.location}}
            <span class="location" data-editable data-path="experience.{{jobIndex}}.location">{{job.location}}</span>
            {{/if}}
        </p>
        {{/if}}
        {{#if job.description}}
        <div class="item-description" data-editable data-path="experience.{{jobIndex}}.description">{{{job.description}}}</div>
        {{/if}}
        {{#if job.highlights}}
        <ul class="highlights-list">
            {{#each job.highlights as |highlight highlightIndex|}}
            <li data-editable data-deletable-item data-path="experience.{{jobIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>
            {{/each}}
        </ul>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  projects: `
<section class="cv-section">
    <h2 class="section-title" data-editable data-path="section_metadata.projects.title">{{section_metadata.projects.title}}</h2>
    {{#each projects as |proj projIndex|}}
    <div class="item project-item" data-deletable-item data-path="projects.{{projIndex}}">
        <div class="item-head">
            <h3 class="item-title" data-editable data-path="projects.{{projIndex}}.project_name">{{proj.project_name}}</h3>
            {{#if (or proj.start_date proj.end_date)}}
            <span class="item-date"><span data-editable data-path="projects.{{projIndex}}.start_date">{{formatDate proj.start_date}}</span>{{#if proj.start_date}}{{#if proj.end_date}} - {{/if}}{{/if}}<span data-editable data-path="projects.{{projIndex}}.end_date">{{formatDate proj.end_date}}</span></span>
            {{/if}}
        </div>
        {{#if proj.role}}
        <p class="item-subtitle" data-editable data-path="projects.{{projIndex}}.role">{{proj.role}}</p>
        {{/if}}
        {{#if proj.project_url}}
        <p class="item-link"><span class="meta-label">Site</span> <a href="{{proj.project_url}}" target="_blank" data-editable data-path="projects.{{projIndex}}.project_url">{{proj.project_url}}</a></p>
        {{/if}}
        {{#if proj.repository_url}}
        <p class="item-link"><span class="meta-label">Repo</span> <a href="{{proj.repository_url}}" target="_blank" data-editable data-path="projects.{{projIndex}}.repository_url">{{proj.repository_url}}</a></p>
        {{/if}}
        {{#if proj.description}}
        <div class="item-description" data-editable data-path="projects.{{projIndex}}.description">{{{proj.description}}}</div>
        {{/if}}
        {{#if proj.highlights}}
        <ul class="highlights-list">
            {{#each proj.highlights as |highlight highlightIndex|}}
            <li data-editable data-deletable-item data-path="projects.{{projIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>
            {{/each}}
        </ul>
        {{/if}}
        {{#if proj.technologies_used}}
        <div class="technologies-used">
            <span class="meta-label">Built with</span>
            <div class="inline-list">
                {{#each proj.technologies_used as |tech techIndex|}}
                <span class="inline-item" data-editable data-deletable-item data-path="projects.{{projIndex}}.technologies_used.{{techIndex}}">{{tech}}</span>
                {{/each}}
            </div>
        </div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  certifications: `
<section class="cv-section">
    <h2 class="section-title" data-editable data-path="section_metadata.certifications.title">{{section_metadata.certifications.title}}</h2>
    {{#each certifications as |cert certIndex|}}
    <div class="item certification-item" data-deletable-item data-path="certifications.{{certIndex}}">
        <h3 class="item-title" data-editable data-path="certifications.{{certIndex}}.name">{{cert.name}}</h3>
        {{#if cert.issuing_organization}}
        <p class="item-subtitle" data-editable data-path="certifications.{{certIndex}}.issuing_organization">{{cert.issuing_organization}}</p>
        {{/if}}
        {{#if (or cert.date_obtained cert.expiration_date)}}
        <p class="item-date">
            {{#if cert.date_obtained}}
            <span class="date-part"><span class="meta-label">Issued</span> <span data-editable data-path="certifications.{{certIndex}}.date_obtained">{{formatDate cert.date_obtained}}</span></span>
            {{/if}}
            {{#if cert.expiration_date}}
            <span class="date-part"><span class="meta-label">Expires</span> <span data-editable data-path="certifications.{{certIndex}}.expiration_date">{{formatDate cert.expiration_date}}</span></span>
            {{/if}}
        </p>
        {{/if}}
        {{#if cert.credential_id}}
        <p class="item-meta"><span class="meta-label">ID</span> <span data-editable data-path="certifications.{{certIndex}}.credential_id">{{cert.credential_id}}</span></p>
        {{/if}}
        {{#if cert.credential_url}}
        <p class="item-link"><a href="{{cert.credential_url}}" target="_blank" data-editable data-path="certifications.{{certIndex}}.credential_url">{{cert.credential_url}}</a></p>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  awards: `
<section class="cv-section">
    <h2 class="section-title" data-editable data-path="section_metadata.awards.title">{{section_metadata.awards.title}}</h2>
    {{#each awards as |award awardIndex|}}
    <div class="item award-item" data-deletable-item data-path="awards.{{awardIndex}}">
        <h3 class="item-title" data-editable data-path="awards.{{awardIndex}}.name">{{award.name}}</h3>
        {{#if award.awarding_body}}
        <p class="item-subtitle" data-editable data-path="awards.{{awardIndex}}.awarding_body">{{award.awarding_body}}</p>
        {{/if}}
        {{#if award.date_awarded}}
        <p class="item-date" data-editable data-path="awards.{{awardIndex}}.date_awarded">{{formatDate award.date_awarded}}</p>
        {{/if}}
        {{#if award.description}}
        <div class="item-description" data-editable data-path="awards.{{awardIndex}}.description">{{{award.description}}}</div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  publications: `
<section class="cv-section">
    <h2 class="section-title" data-editable data-path="section_metadata.publications.title">{{section_metadata.publications.title}}</h2>
    {{#each publications as |pub pubIndex|}}
    <div class="item publication-item" data-deletable-item data-path="publications.{{pubIndex}}">
        <h3 class="item-title" data-editable data-path="publications.{{pubIndex}}.title">{{pub.title}}</h3>
        {{#if pub.publisher_or_conference}}
        <p class="item-subtitle" data-editable data-path="publications.{{pubIndex}}.publisher_or_conference">{{pub.publisher_or_conference}}</p>
        {{/if}}
        {{#if pub.publication_date}}
        <p class="item-date" data-editable data-path="publications.{{pubIndex}}.publication_date">{{formatDate pub.publication_date}}</p>
        {{/if}}
        {{#if pub.description}}
        <div class="item-description" data-editable data-path="publications.{{pubIndex}}.description">{{{pub.description}}}</div>
        {{/if}}
        {{#if pub.url}}
        <p class="item-link"><a href="{{pub.url}}" target="_blank" data-editable data-path="publications.{{pubIndex}}.url">{{pub.url}}</a></p>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  volunteer_experience: `
<section class="cv-section">
    <h2 class="section-title" data-editable data-path="section_metadata.volunteer_experience.title">{{section_metadata.volunteer_experience.title}}</h2>
    {{#each volunteer_experience as |vol volIndex|}}
    <div class="item volunteer-item" data-deletable-item data-path="volunteer_experience.{{volIndex}}">
        <div class="item-head">
            <h3 class="item-title" data-editable data-path="volunteer_experience.{{volIndex}}.organization_name">{{vol.organization_name}}</h3>
            {{#if (or vol.start_date vol.end_date)}}
            <span class="item-date"><span data-editable data-path="volunteer_experience.{{volIndex}}.start_date">{{formatDate vol.start_date}}</span>{{#if vol.start_date}}{{#if vol.end_date}} - {{/if}}{{/if}}<span data-editable data-path="volunteer_experience.{{volIndex}}.end_date">{{formatDate vol.end_date}}</span></span>
            {{/if}}
        </div>
        {{#if vol.role}}
        <p class="item-subtitle" data-editable data-path="volunteer_experience.{{volIndex}}.role">{{vol.role}}</p>
        {{/if}}
        {{#if vol.cause}}
        <p class="item-meta"><span class="meta-label">Cause</span> <span data-editable data-path="volunteer_experience.{{volIndex}}.cause">{{vol.cause}}</span></p>
        {{/if}}
        {{#if vol.description}}
        <div class="item-description" data-editable data-path="volunteer_experience.{{volIndex}}.description">{{{vol.description}}}</div>
        {{/if}}
        {{#if vol.highlights}}
        <ul class="highlights-list">
            {{#each vol.highlights as |highlight highlightIndex|}}
            <li data-editable data-deletable-item data-path="volunteer_experience.{{volIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>
            {{/each}}
        </ul>
        {{/if}}
    </div>
    {{/each}}
</section>
`,
};

const globalCss = `/* Page */
body {
    background-color: var(--colors-background-page);
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body-text);
    font-weight: var(--typography-font-weight-body);
    line-height: var(--typography-line-spacing-paragraph);
    color: var(--colors-text-body);
}

.cv-container h1,
.cv-container h2,
.cv-container h3,
.cv-container p,
.cv-container ul {
    margin: var(--layout-spacing-none);
    padding: var(--layout-spacing-none);
}

.cv-container a {
    color: var(--colors-theme-primary-accent);
    text-decoration: none;
    overflow-wrap: anywhere;
}

/* Masthead */
.masthead {
    text-align: center;
    padding-bottom: var(--layout-spacing-masthead-gap);
    margin-bottom: var(--layout-spacing-between-sections);
    border-bottom: 1px solid var(--colors-theme-secondary-accent);
}

.applicant-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-spacing-headings);
    letter-spacing: var(--typography-letter-spacing-name);
    color: var(--colors-text-headings);
}

.applicant-title {
    margin-top: var(--layout-spacing-small);
    font-size: var(--typography-font-size-sub-header);
    font-weight: var(--typography-font-weight-emphasis);
    letter-spacing: var(--typography-letter-spacing-title);
    text-transform: uppercase;
    color: var(--colors-theme-primary-accent);
}

.masthead-ornament {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    column-gap: var(--layout-ornament-line-gap);
    width: 60%;
    margin: var(--layout-spacing-masthead-gap) auto;
}

.masthead-ornament::before,
.masthead-ornament::after {
    content: "";
    border-top: 1px solid var(--colors-theme-secondary-accent);
}

.ornament-mark {
    display: block;
    width: var(--layout-ornament-size);
    height: var(--layout-ornament-size);
    background-color: var(--colors-theme-primary-accent);
    transform: rotate(45deg);
}

.contact-line,
.link-line {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-items: baseline;
}

.contact-item {
    font-size: var(--typography-font-size-body-text);
    color: var(--colors-text-body);
}

.contact-item + .contact-item::before {
    content: "\\00b7";
    margin: 0 var(--layout-spacing-dot);
    color: var(--colors-theme-primary-accent);
    font-weight: var(--typography-font-weight-strong);
}

.link-line {
    margin-top: var(--layout-spacing-small);
    column-gap: var(--layout-spacing-masthead-gap);
}

.link-item {
    display: inline-flex;
    align-items: baseline;
    column-gap: var(--layout-spacing-small);
    font-size: var(--typography-font-size-small-text);
}

.link-key {
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    color: var(--colors-theme-primary-accent);
}

.link-value {
    color: var(--colors-text-subtle-text);
}

/* Two columns, central rule */
.cv-main {
    display: flex;
    flex-direction: row-reverse;
    align-items: stretch;
}

.main-column,
.side-column {
    box-sizing: border-box;
}

.main-column {
    width: calc(100% - var(--layout-columns-left-width));
    padding-left: calc(var(--layout-columns-gap) / 2);
    border-left: 1px solid var(--colors-theme-secondary-accent);
}

.side-column {
    width: var(--layout-columns-left-width);
    padding-right: calc(var(--layout-columns-gap) / 2);
}

/* Sections */
.cv-section {
    margin-bottom: var(--layout-spacing-between-sections);
}

.section-title {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    column-gap: var(--layout-ornament-line-gap);
    margin-bottom: var(--layout-margins-below-heading);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-text-headings);
    break-after: avoid;
}

.section-title::after {
    content: "";
    border-top: 1px solid var(--colors-theme-secondary-accent);
}

.summary-content {
    font-size: var(--typography-font-size-lead);
    line-height: var(--typography-line-spacing-lead);
}

/* Items */
.item {
    margin-bottom: var(--layout-margins-between-items);
}

.item-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    column-gap: var(--layout-ornament-line-gap);
}

.item-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-item-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-text-headings);
}

.item-subtitle {
    margin-top: var(--layout-spacing-small);
    font-size: var(--typography-font-size-item-subtitle);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-theme-primary-accent);
}

.item-subtitle .location {
    font-weight: var(--typography-font-weight-body);
    color: var(--colors-text-subtle-text);
}

.item-subtitle .company + .location::before {
    content: "\\00b7";
    margin: 0 var(--layout-spacing-dot);
    color: var(--colors-theme-primary-accent);
    font-weight: var(--typography-font-weight-strong);
}

.item-field {
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-body);
}

.item-date {
    font-size: var(--typography-font-size-small-text);
    letter-spacing: var(--typography-letter-spacing-label);
    color: var(--colors-text-subtle-text);
}

.item-head .item-date {
    white-space: nowrap;
}

.item-date .date-part {
    display: inline-block;
    margin-right: var(--layout-spacing-masthead-gap);
}

.item-meta,
.item-link {
    margin-top: var(--layout-spacing-small);
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle-text);
}

.item-link a {
    color: var(--colors-theme-primary-accent);
}

.meta-label {
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    color: var(--colors-theme-primary-accent);
}

.item-description {
    margin-top: var(--layout-spacing-small);
}

.side-column .item-description {
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle-text);
}

.item-description p + p {
    margin-top: var(--layout-spacing-small);
}

.highlights-list {
    margin-top: var(--layout-spacing-small);
    padding-left: var(--layout-spacing-list-indent);
    list-style-type: disc;
}

.highlights-list li {
    margin-bottom: var(--layout-spacing-small);
    padding-left: var(--layout-spacing-small);
}

.highlights-list li::marker {
    color: var(--colors-theme-primary-accent);
}

.inline-list {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--layout-spacing-dot);
}

.inline-item {
    font-size: var(--typography-font-size-small-text);
    line-height: var(--typography-line-spacing-paragraph);
}

.inline-item::before {
    content: "\\00b7";
    margin-right: var(--layout-spacing-small);
    color: var(--colors-theme-primary-accent);
    font-weight: var(--typography-font-weight-strong);
}`;

const sectionCss = {
  skills: `
.skills-summary {
    margin-bottom: var(--layout-margins-between-compact);
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle-text);
}

.skills-category {
    margin-bottom: var(--layout-margins-between-compact);
}

.category-title {
    margin-bottom: var(--layout-spacing-small);
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    color: var(--colors-theme-primary-accent);
}
`,
  languages: `
.language-item {
    margin-bottom: var(--layout-margins-between-compact);
}

.language-name {
    display: block;
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
}

.language-level {
    display: block;
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle-text);
}
`,
  projects: `
.technologies-used {
    margin-top: var(--layout-spacing-small);
}

.technologies-used .inline-list {
    display: inline-flex;
    vertical-align: baseline;
}

.technologies-used .meta-label {
    margin-right: var(--layout-spacing-small);
}
`,
};

export const classic_harmonyData = {
  seed_key: 'classic-harmony',
  name: 'Classic Harmony',
  description: `A calm, balanced two-column CV. A centred masthead carries the name and every contact detail, and two columns sit either side of a fine central rule. Warm serif headings, a soft humanist body and muted sage accents suit teaching, healthcare and non-profit roles.`,
  styleIds: ['classic', 'elegant'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,

  style_variables: styleVariables,
  // The persona its previews show: made for teaching, healthcare and non-profit roles
  sample_persona: { persona: 'james-whitfield' },
  is_public: true,
};
