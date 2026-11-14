import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// Layout: the name and the heavy sections in a wide main column, and a warm
// tinted column on the right that opens with a large round portrait on a
// pine band, then contact details, skills, languages and certifications.
// The main column comes first in the markup so a parser reads summary and
// experience before the contact column. The column tint is painted on the
// page canvas as well (see global CSS), so it reaches the foot of every page.
const layoutHtml = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Portrait Column</title>
</head>
<body>
    <div class="cv-container">
        <main class="main-column">
            <header class="masthead">
                <h1 class="applicant-name">{{about_me.full_name}}</h1>
                {{#if about_me.target_job_title}}
                <p class="applicant-title">{{about_me.target_job_title}}</p>
                {{/if}}
            </header>

            {{#> section "summary"}}{{/section}}

            {{#> section "experience"}}{{/section}}

            {{#> section "education"}}{{/section}}

            {{#> section "projects"}}{{/section}}

            {{#> section "volunteer_experience"}}{{/section}}

            {{#> section "awards"}}{{/section}}

            {{#> section "publications"}}{{/section}}
        </main>

        <aside class="side-column">
            <div class="portrait-block">
                <img class="portrait" src="{{about_me.photo}}" alt="">
            </div>

            {{#if (or about_me.email about_me.phone about_me.address about_me.links)}}
            <section class="cv-section contact-section">
                <h2 class="side-title">{{cvText "contact"}}</h2>
                <ul class="contact-list">
                    {{#if about_me.email}}
                    <li class="contact-item">
                        <span class="contact-label">Email</span>
                        <a class="contact-value" href="mailto:{{about_me.email}}">{{about_me.email}}</a>
                    </li>
                    {{/if}}
                    {{#if about_me.phone}}
                    <li class="contact-item">
                        <span class="contact-label">Phone</span>
                        <span class="contact-value">{{about_me.phone}}</span>
                    </li>
                    {{/if}}
                    {{#if about_me.address}}
                    <li class="contact-item">
                        <span class="contact-label">Address</span>
                        <span class="contact-value">{{about_me.address}}</span>
                    </li>
                    {{/if}}
                    {{#each about_me.links as |link|}}
                    <li class="contact-item">
                        {{#if link.key}}
                        <span class="contact-label">{{link.key}}</span>
                        {{/if}}
                        <a class="contact-value contact-link" href="{{link.value}}">{{link.value}}</a>
                    </li>
                    {{/each}}
                </ul>
            </section>
            {{/if}}

            {{#> section "skills"}}{{/section}}

            {{#> section "languages"}}{{/section}}

            {{#> section "certifications"}}{{/section}}
        </aside>
    </div>
</body>
</html>
`;

const sections = {
  summary: `
<section class="cv-section summary-section">
    <h2 class="section-title">{{section_metadata.summary.title}}</h2>
    <div class="summary-text">{{{summary}}}</div>
</section>
`,

  experience: `
<section class="cv-section experience-section">
    <h2 class="section-title">{{section_metadata.experience.title}}</h2>
    {{#each experience as |job|}}
    <div class="item experience-item">
        <div class="item-head">
            <h3 class="item-title">{{job.job_title}}</h3>
            {{#if (or job.start_date job.end_date)}}
            <span class="item-dates">{{#if job.start_date}}{{formatDate job.start_date}}{{/if}}{{#if job.start_date}}{{#if job.end_date}} {{cvText "to"}} {{/if}}{{/if}}{{#if job.end_date}}{{formatDate job.end_date}}{{/if}}</span>
            {{/if}}
        </div>
        {{#if (or job.company_name job.location)}}
        <p class="item-subtitle sep-list">{{#if job.company_name}}<span class="item-org">{{job.company_name}}</span>{{/if}}{{#if job.location}}<span class="item-place">{{job.location}}</span>{{/if}}</p>
        {{/if}}
        {{#if job.description}}
        <div class="item-description">{{{job.description}}}</div>
        {{/if}}
        {{#if job.highlights}}
        <ul class="highlights-list">
            {{#each job.highlights}}<li>{{this}}</li>{{/each}}
        </ul>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  education: `
<section class="cv-section education-section">
    <h2 class="section-title">{{section_metadata.education.title}}</h2>
    {{#each education as |edu|}}
    <div class="item education-item">
        <div class="item-head">
            <h3 class="item-title">{{edu.institution_name}}</h3>
            {{#if (or edu.start_date edu.end_date)}}
            <span class="item-dates">{{#if edu.start_date}}{{formatDate edu.start_date}}{{/if}}{{#if edu.start_date}}{{#if edu.end_date}} {{cvText "to"}} {{/if}}{{/if}}{{#if edu.end_date}}{{formatDate edu.end_date}}{{/if}}</span>
            {{/if}}
        </div>
        {{#if (or edu.degree_name edu.field_of_study)}}
        <p class="item-subtitle sep-list">{{#if edu.degree_name}}<span class="item-org">{{edu.degree_name}}</span>{{/if}}{{#if edu.field_of_study}}<span class="item-place">{{edu.field_of_study}}</span>{{/if}}</p>
        {{/if}}
        {{#if edu.gpa}}
        <p class="item-meta"><span class="meta-label">GPA</span> {{edu.gpa}}</p>
        {{/if}}
        {{#if edu.description}}
        <div class="item-description">{{{edu.description}}}</div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  projects: `
<section class="cv-section projects-section">
    <h2 class="section-title">{{section_metadata.projects.title}}</h2>
    {{#each projects as |project|}}
    <div class="item project-item">
        <div class="item-head">
            <h3 class="item-title">{{project.project_name}}</h3>
            {{#if (or project.start_date project.end_date)}}
            <span class="item-dates">{{#if project.start_date}}{{formatDate project.start_date}}{{/if}}{{#if project.start_date}}{{#if project.end_date}} {{cvText "to"}} {{/if}}{{/if}}{{#if project.end_date}}{{formatDate project.end_date}}{{/if}}</span>
            {{/if}}
        </div>
        {{#if project.role}}
        <p class="item-subtitle"><span class="item-org">{{project.role}}</span></p>
        {{/if}}
        {{#if (or project.project_url project.repository_url)}}
        <div class="item-links">
            {{#if project.project_url}}
            <p class="item-meta"><span class="meta-label">Link</span> <a href="{{project.project_url}}">{{project.project_url}}</a></p>
            {{/if}}
            {{#if project.repository_url}}
            <p class="item-meta"><span class="meta-label">Code</span> <a href="{{project.repository_url}}">{{project.repository_url}}</a></p>
            {{/if}}
        </div>
        {{/if}}
        {{#if project.description}}
        <div class="item-description">{{{project.description}}}</div>
        {{/if}}
        {{#if project.highlights}}
        <ul class="highlights-list">
            {{#each project.highlights}}<li>{{this}}</li>{{/each}}
        </ul>
        {{/if}}
        {{#if project.technologies_used}}
        <div class="tag-list">
            {{#each project.technologies_used}}<span class="tag">{{this}}</span>{{/each}}
        </div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  volunteer_experience: `
<section class="cv-section volunteer-section">
    <h2 class="section-title">{{section_metadata.volunteer_experience.title}}</h2>
    {{#each volunteer_experience as |vol|}}
    <div class="item volunteer-item">
        <div class="item-head">
            <h3 class="item-title">{{vol.organization_name}}</h3>
            {{#if (or vol.start_date vol.end_date)}}
            <span class="item-dates">{{#if vol.start_date}}{{formatDate vol.start_date}}{{/if}}{{#if vol.start_date}}{{#if vol.end_date}} {{cvText "to"}} {{/if}}{{/if}}{{#if vol.end_date}}{{formatDate vol.end_date}}{{/if}}</span>
            {{/if}}
        </div>
        {{#if vol.role}}
        <p class="item-subtitle"><span class="item-org">{{vol.role}}</span></p>
        {{/if}}
        {{#if vol.cause}}
        <p class="item-meta"><span class="meta-label">Cause</span> {{vol.cause}}</p>
        {{/if}}
        {{#if vol.description}}
        <div class="item-description">{{{vol.description}}}</div>
        {{/if}}
        {{#if vol.highlights}}
        <ul class="highlights-list">
            {{#each vol.highlights}}<li>{{this}}</li>{{/each}}
        </ul>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  awards: `
<section class="cv-section awards-section">
    <h2 class="section-title">{{section_metadata.awards.title}}</h2>
    {{#each awards as |award|}}
    <div class="item award-item">
        <div class="item-head">
            <h3 class="item-title">{{award.name}}</h3>
            {{#if award.date_awarded}}
            <span class="item-dates">{{formatDate award.date_awarded}}</span>
            {{/if}}
        </div>
        {{#if award.awarding_body}}
        <p class="item-subtitle"><span class="item-org">{{award.awarding_body}}</span></p>
        {{/if}}
        {{#if award.description}}
        <div class="item-description">{{{award.description}}}</div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  publications: `
<section class="cv-section publications-section">
    <h2 class="section-title">{{section_metadata.publications.title}}</h2>
    {{#each publications as |pub|}}
    <div class="item publication-item">
        <div class="item-head">
            <h3 class="item-title">{{pub.title}}</h3>
            {{#if pub.publication_date}}
            <span class="item-dates">{{formatDate pub.publication_date}}</span>
            {{/if}}
        </div>
        {{#if pub.publisher_or_conference}}
        <p class="item-subtitle"><span class="item-org">{{pub.publisher_or_conference}}</span></p>
        {{/if}}
        {{#if pub.url}}
        <p class="item-meta"><span class="meta-label">Link</span> <a href="{{pub.url}}">{{pub.url}}</a></p>
        {{/if}}
        {{#if pub.description}}
        <div class="item-description">{{{pub.description}}}</div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  skills: `
<section class="cv-section skills-section">
    <h2 class="side-title">{{section_metadata.skills.title}}</h2>
    {{#if skills.summary_text}}
    <p class="skills-summary">{{skills.summary_text}}</p>
    {{/if}}
    {{#each skills.categorized as |category|}}
    <div class="skill-category">
        {{#if category.category_name}}
        <h3 class="category-title">{{category.category_name}}</h3>
        {{/if}}
        <div class="chip-list">
            {{#each category.skill_list as |skill|}}<span class="chip">{{skill}}</span>{{/each}}
        </div>
    </div>
    {{/each}}
</section>
`,

  languages: `
<section class="cv-section languages-section">
    <h2 class="side-title">{{section_metadata.languages.title}}</h2>
    {{#each languages as |lang|}}
    <div class="language-item">
        <span class="language-name">{{lang.language_name}}</span>
        {{#if lang.proficiency}}
        <span class="language-level">{{lang.proficiency}}</span>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  certifications: `
<section class="cv-section certifications-section">
    <h2 class="side-title">{{section_metadata.certifications.title}}</h2>
    {{#each certifications as |cert|}}
    <div class="certification-item">
        <h3 class="cert-name">{{cert.name}}</h3>
        {{#if cert.issuing_organization}}
        <p class="cert-issuer">{{cert.issuing_organization}}</p>
        {{/if}}
        {{#if (or cert.date_obtained cert.expiration_date)}}
        <p class="cert-dates sep-list">{{#if cert.date_obtained}}<span>{{formatDate cert.date_obtained}}</span>{{/if}}{{#if cert.expiration_date}}<span>Expires {{formatDate cert.expiration_date}}</span>{{/if}}</p>
        {{/if}}
        {{#if cert.credential_id}}
        <p class="cert-meta"><span class="meta-label">ID</span> {{cert.credential_id}}</p>
        {{/if}}
        {{#if cert.credential_url}}
        <p class="cert-meta"><a href="{{cert.credential_url}}">{{cert.credential_url}}</a></p>
        {{/if}}
    </div>
    {{/each}}
</section>
`,
};

// Global CSS. The tint of the right column is painted twice on purpose: as
// the container background (screen) and as a repeating tile on the page canvas
// (PDF, where the container sits in body), so it runs to the bottom of every
// printed page whatever the column's own height. Page margins are 0 for full
// bleed; the columns carry their own padding, repeated on every printed page
// by box-decoration-break.
const globalCss = `
body {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body);
    font-weight: var(--typography-font-weight-body);
    line-height: var(--typography-line-spacing-paragraph);
    color: var(--colors-text-body);
}

html:has(body > .cv-container) {
    background-color: var(--colors-background-page);
    background-size: 100% var(--layout-sizing-canvas-tile);
    background-image: linear-gradient(
        to left,
        var(--colors-background-column) var(--layout-sizing-column-width),
        var(--colors-background-page) var(--layout-sizing-column-width)
    );
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

html:has(body > .cv-container) .cv-container {
    background: none;
}

.cv-container {
    display: flex;
    align-items: stretch;
    box-sizing: border-box;
    min-height: var(--layout-sizing-page-min-height);
    background-color: var(--colors-background-page);
    background-image: linear-gradient(
        to left,
        var(--colors-background-column) var(--layout-sizing-column-width),
        var(--colors-background-page) var(--layout-sizing-column-width)
    );
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

.main-column {
    box-sizing: border-box;
    flex: 1 1 auto;
    min-width: 0;
    padding: var(--layout-padding-main-top) var(--layout-padding-main-right) var(--layout-padding-main-bottom) var(--layout-padding-main-left);
    overflow-wrap: anywhere;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

.side-column {
    box-sizing: border-box;
    flex: none;
    width: var(--layout-sizing-column-width);
    padding: var(--layout-padding-column-top) var(--layout-padding-column-side) var(--layout-padding-column-bottom);
    font-size: var(--typography-font-size-column-body);
    line-height: var(--typography-line-spacing-compact);
    overflow-wrap: anywhere;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

a {
    color: inherit;
    text-decoration: none;
}

/* Masthead */

.masthead {
    margin-bottom: var(--layout-margins-between-sections);
}

.masthead::after {
    content: "";
    display: block;
    width: var(--layout-sizing-name-bar-width);
    height: var(--layout-sizing-name-bar-height);
    border-radius: var(--layout-sizing-name-bar-height);
    background: var(--colors-theme-accent);
}

.applicant-name {
    margin: 0 0 var(--layout-margins-below-name);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-text-headings);
}

.applicant-title {
    margin: 0 0 var(--layout-margins-below-role);
    font-size: var(--typography-font-size-role);
    font-weight: var(--typography-font-weight-emphasis);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-text-accent-text);
}

/* Section titles */

.cv-section {
    margin-bottom: var(--layout-margins-between-sections);
}

.section-title {
    display: flex;
    align-items: center;
    margin: 0 0 var(--layout-margins-below-section-title);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-theme-primary);
    page-break-after: avoid;
    break-after: avoid;
}

.section-title::before {
    content: "";
    flex: none;
    width: var(--layout-sizing-title-dot);
    height: var(--layout-sizing-title-dot);
    margin-right: var(--layout-margins-title-dot-gap);
    border-radius: 50%;
    background: var(--colors-theme-accent);
}

.side-title {
    margin: 0 0 var(--layout-margins-below-column-title);
    padding-bottom: var(--layout-margins-below-category-title);
    border-bottom: 1px solid var(--colors-theme-column-divider);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-column-header);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-theme-primary);
    page-break-after: avoid;
    break-after: avoid;
}

/* Items in the main column */

.item {
    margin-bottom: var(--layout-margins-between-items);
}

.item:last-child {
    margin-bottom: 0;
}

.item-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    column-gap: var(--layout-margins-title-dot-gap);
    margin-bottom: var(--layout-margins-below-item-title);
}

.item-title {
    margin: 0;
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-item-title);
    font-weight: var(--typography-font-weight-strong);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-text-headings);
}

.item-dates {
    flex: none;
    font-size: var(--typography-font-size-small);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-accent-text);
}

.item-subtitle {
    margin: 0;
    font-size: var(--typography-font-size-item-subtitle);
    color: var(--colors-text-subtle);
}

.item-org {
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-theme-primary);
}

.sep-list > * + *::before {
    content: "\\00b7";
    margin: 0 var(--layout-margins-separator-gap);
    color: var(--colors-theme-accent);
    font-weight: var(--typography-font-weight-strong);
}

.item-meta {
    margin: var(--layout-margins-label-gap) 0 0;
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-subtle);
}

.meta-label {
    margin-right: var(--layout-margins-label-gap);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    color: var(--colors-text-accent-text);
}

.item-links {
    margin-top: var(--layout-margins-label-gap);
}

.item-description {
    margin-top: var(--layout-margins-item-part-top);
}

.item-description p {
    margin: 0 0 var(--layout-margins-highlight-item);
}

.highlights-list {
    margin: var(--layout-margins-item-part-top) 0 0;
    padding: 0;
    list-style: none;
}

.highlights-list li {
    position: relative;
    margin-bottom: var(--layout-margins-highlight-item);
    padding-left: var(--layout-padding-bullet-indent);
}

.highlights-list li::before {
    content: "";
    position: absolute;
    left: 2px;
    top: 0.62em;
    width: var(--layout-sizing-bullet-dot);
    height: var(--layout-sizing-bullet-dot);
    border-radius: 50%;
    background: var(--colors-theme-accent);
}

.summary-text {
    font-size: var(--typography-font-size-item-title);
    line-height: var(--typography-line-spacing-paragraph);
}

.summary-text p {
    margin: 0;
}

/* Contact column */

.portrait-block {
    position: relative;
    margin: calc(-1 * var(--layout-padding-column-top)) calc(-1 * var(--layout-padding-column-side)) var(--layout-margins-below-portrait);
    padding: var(--layout-padding-column-top) var(--layout-padding-column-side) 0;
    text-align: center;
}

.portrait-block::before {
    content: "";
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: calc(var(--layout-padding-column-top) + var(--layout-sizing-portrait) / 2);
    background: var(--colors-theme-primary);
    pointer-events: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

.portrait {
    position: relative;
    display: block;
    box-sizing: border-box;
    width: var(--layout-sizing-portrait);
    height: var(--layout-sizing-portrait);
    margin: 0 auto;
    object-fit: cover;
    border-radius: 50%;
    border: var(--layout-sizing-portrait-ring) solid var(--colors-background-page);
    box-shadow: 0 0 0 var(--layout-sizing-portrait-halo) var(--colors-theme-accent);
}

.contact-list {
    margin: 0;
    padding: 0;
    list-style: none;
}

.contact-item {
    margin-bottom: var(--layout-margins-contact-row);
}

.contact-item:last-child {
    margin-bottom: 0;
}

.contact-label {
    display: block;
    margin-bottom: var(--layout-margins-label-gap);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    color: var(--colors-text-accent-text);
}

.contact-value {
    display: block;
    color: var(--colors-text-headings);
}

.contact-link {
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-body);
}
`;

const sectionCss = {
  skills: `
.skills-summary {
    margin: 0 0 var(--layout-margins-skill-category);
    color: var(--colors-text-subtle);
}

.skill-category {
    margin-bottom: var(--layout-margins-skill-category);
}

.skill-category:last-child {
    margin-bottom: 0;
}

.category-title {
    margin: 0 0 var(--layout-margins-below-category-title);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    color: var(--colors-text-accent-text);
}

.chip-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--layout-margins-chip-gap);
}

.chip {
    padding: var(--layout-padding-chip-vertical) var(--layout-padding-chip-horizontal);
    border: 1px solid var(--colors-theme-column-divider);
    border-radius: var(--layout-radius-chip);
    background: var(--colors-background-chip);
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-spacing-compact);
    color: var(--colors-text-body);
}
`,

  languages: `
.language-item {
    margin-bottom: var(--layout-margins-language-item);
}

.language-item:last-child {
    margin-bottom: 0;
}

.language-name {
    display: block;
    font-weight: var(--typography-font-weight-strong);
    color: var(--colors-text-headings);
}

.language-level {
    display: block;
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-subtle);
}
`,

  certifications: `
.certification-item {
    margin-bottom: var(--layout-margins-certification-item);
}

.certification-item:last-child {
    margin-bottom: 0;
}

.cert-name {
    margin: 0;
    font-size: var(--typography-font-size-column-body);
    font-weight: var(--typography-font-weight-strong);
    line-height: var(--typography-line-spacing-compact);
    color: var(--colors-text-headings);
}

.cert-issuer {
    margin: 0;
    color: var(--colors-theme-primary);
    font-weight: var(--typography-font-weight-emphasis);
}

.cert-dates {
    margin: 0;
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-subtle);
}

.cert-meta {
    margin: var(--layout-margins-label-gap) 0 0;
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-subtle);
}
`,

  projects: `
.tag-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--layout-margins-chip-gap);
    margin-top: var(--layout-margins-item-part-top);
}

.tag {
    padding: var(--layout-padding-chip-vertical) var(--layout-padding-chip-horizontal);
    border-radius: var(--layout-radius-tag);
    background: var(--colors-background-chip-soft);
    border: 1px solid var(--colors-theme-divider);
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-spacing-compact);
    color: var(--colors-text-body);
}
`,
};

export const portrait_columnData = {
  seed_key: 'portrait-column',
  name: 'Portrait Column',
  description: `A warm, personal CV built around the portrait. A tinted column on the right opens with a large round photo on a deep green band, then holds contact details, skills, languages and certifications, and runs to the foot of every page. The wide main column carries the name, summary and experience. Serif headings and a friendly rounded sans in earthy clay and pine suit design, marketing, teaching and healthcare roles where a CV photo is welcome.`,
  styleIds: ['photo', 'organic'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,

  style_variables: styleVariables,
  // The persona its previews show: made for design, marketing, teaching and healthcare roles
  sample_persona: { persona: 'grace-kim' },
  is_public: true,
};
