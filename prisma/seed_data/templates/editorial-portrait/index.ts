import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// Layout: a magazine profile page. A tall square-cornered portrait sits beside
// a very large serif name, with the summary set as a standfirst under it. A
// quiet contact strip follows, then one reading column in which every dated
// entry hangs its dates in a narrow left margin. There is no sidebar and no
// filled band. The summary placeholder lives inside the masthead, so turning
// the summary off leaves the portrait and name balanced on their own.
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
            <img class="portrait" src="{{about_me.photo}}" alt="">
            <div class="masthead-text">
                <div class="masthead-head">
                    {{#if about_me.target_job_title}}
                    <p class="kicker">{{about_me.target_job_title}}</p>
                    {{/if}}
                    <h1 class="applicant-name">{{about_me.full_name}}</h1>
                </div>
                <div class="standfirst-slot">
                    {{#> section "summary"}}{{/section}}
                </div>
            </div>
        </header>

        {{#if (or about_me.email about_me.phone about_me.address about_me.links)}}
        <div class="contact">
            {{#if about_me.email}}
            <p class="contact-item"><span class="contact-label">Email</span><a class="contact-value" href="mailto:{{about_me.email}}">{{about_me.email}}</a></p>
            {{/if}}
            {{#if about_me.phone}}
            <p class="contact-item"><span class="contact-label">Phone</span><span class="contact-value">{{about_me.phone}}</span></p>
            {{/if}}
            {{#if about_me.address}}
            <p class="contact-item"><span class="contact-label">Address</span><span class="contact-value">{{about_me.address}}</span></p>
            {{/if}}
            {{#each about_me.links as |link|}}
            <p class="contact-item">{{#if link.key}}<span class="contact-label">{{link.key}}</span>{{/if}}<a class="contact-value" href="{{link.value}}">{{link.value}}</a></p>
            {{/each}}
        </div>
        {{/if}}

        <main class="reading">
            {{#> section "experience"}}{{/section}}

            {{#> section "education"}}{{/section}}

            {{#> section "projects"}}{{/section}}

            {{#> section "volunteer_experience"}}{{/section}}

            {{#> section "skills"}}{{/section}}

            {{#> section "certifications"}}{{/section}}

            {{#> section "awards"}}{{/section}}

            {{#> section "publications"}}{{/section}}

            {{#> section "languages"}}{{/section}}
        </main>
    </div>
</body>
</html>
`;

const sections = {
  summary: `
<section class="cv-section summary-section">
    <h2 class="section-title">{{section_metadata.summary.title}}</h2>
    <div class="standfirst">{{{summary}}}</div>
</section>
`,

  experience: `
<section class="cv-section experience-section">
    <h2 class="section-title">{{section_metadata.experience.title}}</h2>
    {{#each experience as |job|}}
    <div class="entry experience-item">
        {{#if (or job.start_date job.end_date)}}
        <div class="entry-dates">
            {{#if job.start_date}}<span class="date-start">{{formatDate job.start_date}}</span>{{/if}}
            {{#if job.end_date}}<span class="date-end">{{formatDate job.end_date}}</span>{{/if}}
        </div>
        {{/if}}
        <div class="entry-body">
            <h3 class="item-title">{{job.job_title}}</h3>
            {{#if (or job.company_name job.location)}}
            <p class="item-subtitle">
                {{#if job.company_name}}<span class="company">{{job.company_name}}</span>{{/if}}
                {{#if job.location}}<span class="location">{{job.location}}</span>{{/if}}
            </p>
            {{/if}}
            {{#if job.description}}
            <div class="item-description">{{{job.description}}}</div>
            {{/if}}
            {{#if job.highlights}}
            <ul class="highlights-list">
                {{#each job.highlights}}
                <li>{{this}}</li>
                {{/each}}
            </ul>
            {{/if}}
        </div>
    </div>
    {{/each}}
</section>
`,

  education: `
<section class="cv-section education-section">
    <h2 class="section-title">{{section_metadata.education.title}}</h2>
    {{#each education as |edu|}}
    <div class="entry education-item">
        {{#if (or edu.start_date edu.end_date)}}
        <div class="entry-dates">
            {{#if edu.start_date}}<span class="date-start">{{formatDate edu.start_date}}</span>{{/if}}
            {{#if edu.end_date}}<span class="date-end">{{formatDate edu.end_date}}</span>{{/if}}
        </div>
        {{/if}}
        <div class="entry-body">
            <h3 class="item-title">{{edu.institution_name}}</h3>
            {{#if (or edu.degree_name edu.field_of_study)}}
            <p class="item-subtitle">
                {{#if edu.degree_name}}<span class="degree">{{edu.degree_name}}</span>{{/if}}
                {{#if edu.field_of_study}}<span class="field">{{edu.field_of_study}}</span>{{/if}}
            </p>
            {{/if}}
            {{#if edu.gpa}}
            <p class="item-meta"><span class="meta-label">GPA</span><span class="meta-value">{{edu.gpa}}</span></p>
            {{/if}}
            {{#if edu.description}}
            <div class="item-description">{{{edu.description}}}</div>
            {{/if}}
        </div>
    </div>
    {{/each}}
</section>
`,

  projects: `
<section class="cv-section projects-section">
    <h2 class="section-title">{{section_metadata.projects.title}}</h2>
    {{#each projects as |proj|}}
    <div class="entry project-item">
        {{#if (or proj.start_date proj.end_date)}}
        <div class="entry-dates">
            {{#if proj.start_date}}<span class="date-start">{{formatDate proj.start_date}}</span>{{/if}}
            {{#if proj.end_date}}<span class="date-end">{{formatDate proj.end_date}}</span>{{/if}}
        </div>
        {{/if}}
        <div class="entry-body">
            <h3 class="item-title">{{proj.project_name}}</h3>
            {{#if proj.role}}
            <p class="item-subtitle"><span class="role">{{proj.role}}</span></p>
            {{/if}}
            {{#if proj.project_url}}
            <p class="item-link"><span class="meta-label">Site</span><a href="{{proj.project_url}}">{{proj.project_url}}</a></p>
            {{/if}}
            {{#if proj.repository_url}}
            <p class="item-link"><span class="meta-label">Repo</span><a href="{{proj.repository_url}}">{{proj.repository_url}}</a></p>
            {{/if}}
            {{#if proj.description}}
            <div class="item-description">{{{proj.description}}}</div>
            {{/if}}
            {{#if proj.highlights}}
            <ul class="highlights-list">
                {{#each proj.highlights}}
                <li>{{this}}</li>
                {{/each}}
            </ul>
            {{/if}}
            {{#if proj.technologies_used}}
            <p class="item-meta technologies-used">
                <span class="meta-label">Built with</span>
                {{#each proj.technologies_used}}<span class="tech-item">{{this}}</span>{{/each}}
            </p>
            {{/if}}
        </div>
    </div>
    {{/each}}
</section>
`,

  volunteer_experience: `
<section class="cv-section volunteer-section">
    <h2 class="section-title">{{section_metadata.volunteer_experience.title}}</h2>
    {{#each volunteer_experience as |vol|}}
    <div class="entry volunteer-item">
        {{#if (or vol.start_date vol.end_date)}}
        <div class="entry-dates">
            {{#if vol.start_date}}<span class="date-start">{{formatDate vol.start_date}}</span>{{/if}}
            {{#if vol.end_date}}<span class="date-end">{{formatDate vol.end_date}}</span>{{/if}}
        </div>
        {{/if}}
        <div class="entry-body">
            <h3 class="item-title">{{vol.organization_name}}</h3>
            {{#if vol.role}}
            <p class="item-subtitle"><span class="role">{{vol.role}}</span></p>
            {{/if}}
            {{#if vol.cause}}
            <p class="item-meta"><span class="meta-label">Cause</span><span class="meta-value">{{vol.cause}}</span></p>
            {{/if}}
            {{#if vol.description}}
            <div class="item-description">{{{vol.description}}}</div>
            {{/if}}
            {{#if vol.highlights}}
            <ul class="highlights-list">
                {{#each vol.highlights}}
                <li>{{this}}</li>
                {{/each}}
            </ul>
            {{/if}}
        </div>
    </div>
    {{/each}}
</section>
`,

  skills: `
<section class="cv-section skills-section">
    <h2 class="section-title">{{section_metadata.skills.title}}</h2>
    {{#if skills.summary_text}}
    <p class="skills-summary">{{skills.summary_text}}</p>
    {{/if}}
    {{#each skills.categorized as |category|}}
    <div class="entry skill-category">
        <h3 class="category-title">{{category.category_name}}</h3>
        <div class="skill-list">
            {{#each category.skill_list as |skill|}}<span class="skill-item">{{skill}}</span>{{/each}}
        </div>
    </div>
    {{/each}}
</section>
`,

  certifications: `
<section class="cv-section certifications-section">
    <h2 class="section-title">{{section_metadata.certifications.title}}</h2>
    {{#each certifications as |cert|}}
    <div class="entry certification-item">
        {{#if (or cert.date_obtained cert.expiration_date)}}
        <div class="entry-dates">
            {{#if cert.date_obtained}}<span class="date-start">{{formatDate cert.date_obtained}}</span>{{/if}}
            {{#if cert.expiration_date}}<span class="date-end"><span class="date-tag">Expires</span>{{formatDate cert.expiration_date}}</span>{{/if}}
        </div>
        {{/if}}
        <div class="entry-body">
            <h3 class="item-title">{{cert.name}}</h3>
            {{#if cert.issuing_organization}}
            <p class="item-subtitle"><span class="issuer">{{cert.issuing_organization}}</span></p>
            {{/if}}
            {{#if cert.credential_id}}
            <p class="item-meta"><span class="meta-label">ID</span><span class="meta-value">{{cert.credential_id}}</span></p>
            {{/if}}
            {{#if cert.credential_url}}
            <p class="item-link"><a href="{{cert.credential_url}}">{{cert.credential_url}}</a></p>
            {{/if}}
        </div>
    </div>
    {{/each}}
</section>
`,

  awards: `
<section class="cv-section awards-section">
    <h2 class="section-title">{{section_metadata.awards.title}}</h2>
    {{#each awards as |award|}}
    <div class="entry award-item">
        {{#if award.date_awarded}}
        <div class="entry-dates">
            <span class="date-start">{{formatDate award.date_awarded}}</span>
        </div>
        {{/if}}
        <div class="entry-body">
            <h3 class="item-title">{{award.name}}</h3>
            {{#if award.awarding_body}}
            <p class="item-subtitle"><span class="issuer">{{award.awarding_body}}</span></p>
            {{/if}}
            {{#if award.description}}
            <div class="item-description">{{{award.description}}}</div>
            {{/if}}
        </div>
    </div>
    {{/each}}
</section>
`,

  publications: `
<section class="cv-section publications-section">
    <h2 class="section-title">{{section_metadata.publications.title}}</h2>
    {{#each publications as |pub|}}
    <div class="entry publication-item">
        {{#if pub.publication_date}}
        <div class="entry-dates">
            <span class="date-start">{{formatDate pub.publication_date}}</span>
        </div>
        {{/if}}
        <div class="entry-body">
            <h3 class="item-title">{{pub.title}}</h3>
            {{#if pub.publisher_or_conference}}
            <p class="item-subtitle"><span class="issuer">{{pub.publisher_or_conference}}</span></p>
            {{/if}}
            {{#if pub.description}}
            <div class="item-description">{{{pub.description}}}</div>
            {{/if}}
            {{#if pub.url}}
            <p class="item-link"><a href="{{pub.url}}">{{pub.url}}</a></p>
            {{/if}}
        </div>
    </div>
    {{/each}}
</section>
`,

  languages: `
<section class="cv-section languages-section">
    <h2 class="section-title">{{section_metadata.languages.title}}</h2>
    {{#each languages as |lang|}}
    <div class="entry language-item">
        <div class="entry-body">
            <span class="language-name">{{lang.language_name}}</span>
            {{#if lang.proficiency}}
            <span class="language-level">{{lang.proficiency}}</span>
            {{/if}}
        </div>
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

:where(.cv-container) :where(h1, h2, h3, p, ul) {
    margin: var(--layout-spacing-none);
    padding: var(--layout-spacing-none);
}

:where(.cv-container) a {
    color: inherit;
    text-decoration: none;
    overflow-wrap: anywhere;
}

/* Masthead: the portrait beside the name and standfirst */
.masthead {
    display: grid;
    grid-template-columns: var(--layout-photo-width) minmax(0, 1fr);
    column-gap: var(--layout-masthead-gap);
    align-items: stretch;
}

.portrait {
    display: block;
    width: var(--layout-photo-width);
    height: var(--layout-photo-height);
    object-fit: cover;
    border-radius: var(--layout-spacing-none);
}

.masthead-text {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    min-width: 0;
}

.kicker {
    font-family: var(--typography-font-family-label);
    font-size: var(--typography-font-size-kicker);
    font-weight: var(--typography-font-weight-label);
    letter-spacing: var(--typography-letter-spacing-kicker);
    text-transform: uppercase;
    line-height: var(--typography-line-spacing-item-title);
    color: var(--colors-theme-accent);
}

.applicant-name {
    margin-top: var(--layout-margins-above-name);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-spacing-headings);
    letter-spacing: var(--typography-letter-spacing-name);
    color: var(--colors-text-headings);
    overflow-wrap: anywhere;
}

.standfirst-slot {
    margin-top: var(--layout-masthead-text-gap);
}

.standfirst-slot .cv-section {
    margin-top: var(--layout-spacing-none);
}

/* Contact strip */
.contact {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    column-gap: var(--layout-spacing-contact-column-gap);
    row-gap: var(--layout-spacing-contact-row-gap);
    margin-top: var(--layout-masthead-bottom);
    padding: var(--layout-spacing-contact-padding) var(--layout-spacing-none);
    border-top: var(--layout-rules-double) double var(--colors-theme-rule);
}

.contact-item {
    display: flex;
    flex-direction: column;
    min-width: 0;
}

.contact-label {
    font-family: var(--typography-font-family-label);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-label);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    line-height: var(--typography-line-spacing-item-title);
    color: var(--colors-theme-accent);
}

.contact-value {
    font-size: var(--typography-font-size-small-text);
    line-height: var(--typography-line-spacing-item-title);
    color: var(--colors-text-body);
    overflow-wrap: anywhere;
}

/* Sections */
.cv-section {
    margin-top: var(--layout-spacing-between-sections);
}

.section-title {
    margin-bottom: var(--layout-margins-below-heading);
    padding-bottom: var(--layout-spacing-title-padding);
    border-bottom: var(--layout-rules-hairline) solid var(--colors-theme-rule);
    font-family: var(--typography-font-family-label);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-label);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    line-height: var(--typography-line-spacing-item-title);
    color: var(--colors-text-headings);
}

/* An entry: dates (or a label) hang in the left margin, the text reads on the right */
.entry {
    display: grid;
    grid-template-columns: var(--layout-columns-date-width) minmax(0, 1fr);
    column-gap: var(--layout-columns-date-gap);
    margin-bottom: var(--layout-margins-between-items);
}

.entry:last-child {
    margin-bottom: var(--layout-spacing-none);
}

.entry-dates {
    grid-column: 1;
    grid-row: 1;
    padding-top: var(--layout-spacing-small);
    font-family: var(--typography-font-family-label);
    font-size: var(--typography-font-size-date);
    font-weight: var(--typography-font-weight-body);
    line-height: var(--typography-line-spacing-item-title);
    color: var(--colors-text-subtle-text);
}

.entry-dates span {
    display: block;
}

.date-start + .date-end::before {
    content: "";
    display: block;
    width: var(--layout-rules-date-mark-length);
    margin: var(--layout-spacing-small) var(--layout-spacing-none);
    border-top: var(--layout-rules-hairline) solid var(--colors-theme-accent);
}

.date-tag {
    display: block;
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-label);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    color: var(--colors-theme-accent);
}

.entry-body {
    grid-column: 2;
    grid-row: 1;
    min-width: 0;
}

/* Item text */
.item-title {
    margin-bottom: var(--layout-margins-below-item-title);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-item-title);
    font-weight: var(--typography-font-weight-item-title);
    line-height: var(--typography-line-spacing-item-title);
    color: var(--colors-text-headings);
}

.item-subtitle {
    display: flex;
    flex-wrap: wrap;
    font-size: var(--typography-font-size-item-subtitle);
    color: var(--colors-text-headings);
}

.item-subtitle span + span::before {
    content: "\\00B7";
    margin: var(--layout-spacing-none) var(--layout-spacing-dot);
    color: var(--colors-theme-accent);
}

.item-subtitle .location,
.item-subtitle .field {
    color: var(--colors-text-subtle-text);
}

.item-subtitle .degree + .field::before {
    content: ",";
    margin: var(--layout-spacing-none) var(--layout-spacing-small) var(--layout-spacing-none) var(--layout-spacing-none);
    color: var(--colors-text-subtle-text);
}

.item-description {
    margin-top: var(--layout-margins-item-description-top);
}

.item-description p + p {
    margin-top: var(--layout-spacing-small);
}

.highlights-list {
    margin-top: var(--layout-margins-item-description-top);
    list-style: none;
}

.highlights-list li {
    position: relative;
    margin-top: var(--layout-spacing-small);
    padding-left: var(--layout-spacing-list-indent);
}

.highlights-list li:first-child {
    margin-top: var(--layout-spacing-none);
}

.highlights-list li::before {
    content: "";
    position: absolute;
    left: var(--layout-spacing-none);
    top: 0.8em;
    width: var(--layout-rules-bullet-length);
    border-top: var(--layout-rules-hairline) solid var(--colors-theme-accent);
}

/* Quiet details: ids, urls, GPA, cause, tools */
.item-meta,
.item-link {
    margin-top: var(--layout-spacing-small);
    font-size: var(--typography-font-size-small-text);
    line-height: var(--typography-line-spacing-item-title);
    color: var(--colors-text-subtle-text);
}

.meta-label {
    margin-right: var(--layout-spacing-dot);
    font-family: var(--typography-font-family-label);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-label);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    color: var(--colors-theme-accent);
}

.item-link a {
    overflow-wrap: anywhere;
}
`;

const sectionCss = {
  summary: `
/* The summary is the standfirst: a short accent rule, a small label, then larger light type */
.summary-section .section-title {
    margin-bottom: var(--layout-margins-between-compact);
    padding-bottom: var(--layout-spacing-none);
    border-bottom: none;
    font-size: var(--typography-font-size-kicker);
    letter-spacing: var(--typography-letter-spacing-kicker);
    color: var(--colors-theme-accent);
}

.summary-section .section-title::before {
    content: "";
    display: block;
    width: var(--layout-rules-accent-length);
    margin-bottom: var(--layout-margins-below-heading);
    border-top: var(--layout-rules-accent) solid var(--colors-theme-accent);
}

.standfirst {
    font-size: var(--typography-font-size-standfirst);
    font-weight: var(--typography-font-weight-light);
    line-height: var(--typography-line-spacing-standfirst);
    color: var(--colors-text-headings);
}

.standfirst p + p {
    margin-top: var(--layout-spacing-small);
}
`,

  skills: `
.cv-container .skills-summary {
    break-after: avoid;
    break-inside: avoid;
    margin: var(--layout-spacing-none) var(--layout-spacing-none) var(--layout-margins-between-items) calc(var(--layout-columns-date-width) + var(--layout-columns-date-gap));
    color: var(--colors-text-subtle-text);
}

.skill-category {
    margin-bottom: var(--layout-margins-between-compact);
}

.category-title {
    grid-column: 1;
    grid-row: 1;
    padding-top: var(--layout-spacing-small);
    font-family: var(--typography-font-family-label);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-label);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    line-height: var(--typography-line-spacing-item-title);
    color: var(--colors-text-headings);
}

.skill-list {
    display: flex;
    flex-wrap: wrap;
    grid-column: 2;
    grid-row: 1;
    min-width: 0;
}

.skill-item:not(:last-child)::after {
    content: "\\00B7";
    margin: var(--layout-spacing-none) var(--layout-spacing-dot);
    color: var(--colors-theme-accent);
}
`,

  languages: `
.language-item {
    margin-bottom: var(--layout-margins-between-compact);
}

.language-name {
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
}

.language-level {
    margin-left: var(--layout-spacing-dot);
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle-text);
}
`,

  projects: `
.technologies-used {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
}

.technologies-used .tech-item:not(:last-child)::after {
    content: "\\00B7";
    margin: var(--layout-spacing-none) var(--layout-spacing-dot);
    color: var(--colors-theme-accent);
}
`,
};

export const editorial_portraitData = {
  seed_key: 'editorial-portrait',
  name: 'Editorial Portrait',
  description: `A magazine profile page built around a portrait. A tall, square-cornered photograph sits beside a very large serif name, with the summary set as a standfirst. Below it a single reading column hangs its dates in a narrow left margin, with hairline rules and small caps labels. Black and white with one restrained oxblood accent, it suits senior roles in media, architecture, consulting and the arts.`,
  styleIds: ['elegant', 'photo', 'black-and-white'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,

  style_variables: styleVariables,
  // The persona its previews show: made for senior roles in media, architecture, consulting and the arts
  sample_persona: { persona: 'noah-bennett' },
  is_public: true,
};
