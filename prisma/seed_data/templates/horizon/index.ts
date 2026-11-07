import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

const sceneJs = fs.readFileSync(path.join(__dirname, 'scene.js'), 'utf-8');

// Layout: a full-bleed 3D dawn landscape (the "cover" spot) fills the top of page 1.
// The name, the role and every contact detail are real text on the calm sky. Under
// the landscape the page is a light paper area, and a rock wall (the same 3D
// geometry) rises out of the mist down the left edge. On pages 2 and later the
// "strip" spot repeats that wall without a seam. The main column comes first in
// the markup, then the side column, so a parser reads them in that order; the
// header, main and side regions each get their own stacking context in markup
// order, above the pictures. Layout numbers (band, strip, landscape height) live
// in style-variables.json under layout.sizing, and scene.js reads the same ones.
const layoutHtml = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Horizon</title>
</head>
<body>
    <div class="cv-container">
        <div class="scene-cover" data-scene="cover"></div>
        <div class="scene-strip" data-scene="strip"></div>

        <header class="hero">
            <h1 class="applicant-name">{{about_me.full_name}}</h1>
            {{#if about_me.target_job_title}}
            <p class="applicant-role">{{about_me.target_job_title}}</p>
            {{/if}}
            {{#if (or about_me.email about_me.phone about_me.address about_me.links)}}
            <div class="contact">
                {{#if (or about_me.email about_me.phone about_me.address)}}
                <ul class="contact-list">
                    {{#if about_me.email}}
                    <li class="contact-item"><a href="mailto:{{about_me.email}}">{{about_me.email}}</a></li>
                    {{/if}}
                    {{#if about_me.phone}}
                    <li class="contact-item">{{about_me.phone}}</li>
                    {{/if}}
                    {{#if about_me.address}}
                    <li class="contact-item">{{about_me.address}}</li>
                    {{/if}}
                </ul>
                {{/if}}
                {{#if about_me.links}}
                <ul class="link-list">
                    {{#each about_me.links as |link|}}
                    <li class="link-item">
                        {{#if link.key}}
                        <span class="link-key">{{link.key}}</span>
                        {{/if}}
                        <a class="link-value" href="{{link.value}}">{{link.value}}</a>
                    </li>
                    {{/each}}
                </ul>
                {{/if}}
            </div>
            {{/if}}
        </header>

        <div class="cv-body">
            <main class="cv-main">
                {{#> section "summary"}}{{/section}}

                {{#> section "experience"}}{{/section}}

                {{#> section "education"}}{{/section}}

                {{#> section "projects"}}{{/section}}

                {{#> section "volunteer_experience"}}{{/section}}

                {{#> section "publications"}}{{/section}}
            </main>

            <aside class="cv-side">
                {{#> section "skills"}}{{/section}}

                {{#> section "languages"}}{{/section}}

                {{#> section "certifications"}}{{/section}}

                {{#> section "awards"}}{{/section}}
            </aside>
        </div>
    </div>
</body>
</html>
`;

const sections = {
  summary: `
<section class="cv-section summary-section">
    <h2 class="section-title">{{section_metadata.summary.title}}</h2>
    <p class="summary-text">{{summary}}</p>
</section>
`,

  experience: `
<section class="cv-section experience-section">
    <h2 class="section-title">{{section_metadata.experience.title}}</h2>
    {{#each experience as |job|}}
    <article class="item experience-item">
        <div class="item-head">
            <h3 class="item-title">{{job.job_title}}</h3>
            {{#if (or job.start_date job.end_date)}}
            <p class="date-chip">{{#if job.start_date}}<span>{{formatDate job.start_date}}</span>{{/if}}{{#if job.start_date}}{{#if job.end_date}}<span class="date-sep">-</span>{{/if}}{{/if}}{{#if job.end_date}}<span>{{formatDate job.end_date}}</span>{{/if}}</p>
            {{/if}}
        </div>
        {{#if (or job.company_name job.location)}}
        <p class="item-sub">
            {{#if job.company_name}}<span class="item-org">{{job.company_name}}</span>{{/if}}
            {{#if job.location}}<span class="item-place">{{job.location}}</span>{{/if}}
        </p>
        {{/if}}
        {{#if job.description}}
        <div class="item-description">{{{job.description}}}</div>
        {{/if}}
        {{#if job.highlights}}
        <ul class="highlights">
            {{#each job.highlights}}
            <li>{{this}}</li>
            {{/each}}
        </ul>
        {{/if}}
    </article>
    {{/each}}
</section>
`,

  education: `
<section class="cv-section education-section">
    <h2 class="section-title">{{section_metadata.education.title}}</h2>
    {{#each education as |edu|}}
    <article class="item education-item">
        <div class="item-head">
            <h3 class="item-title">{{edu.institution_name}}</h3>
            {{#if (or edu.start_date edu.end_date)}}
            <p class="date-chip">{{#if edu.start_date}}<span>{{formatDate edu.start_date}}</span>{{/if}}{{#if edu.start_date}}{{#if edu.end_date}}<span class="date-sep">-</span>{{/if}}{{/if}}{{#if edu.end_date}}<span>{{formatDate edu.end_date}}</span>{{/if}}</p>
            {{/if}}
        </div>
        {{#if (or edu.degree_name edu.field_of_study)}}
        <p class="item-sub">
            {{#if edu.degree_name}}<span class="item-org">{{edu.degree_name}}</span>{{/if}}
            {{#if edu.field_of_study}}<span class="item-place">{{edu.field_of_study}}</span>{{/if}}
        </p>
        {{/if}}
        {{#if edu.gpa}}
        <p class="item-quiet"><span class="quiet-label">GPA</span><span>{{edu.gpa}}</span></p>
        {{/if}}
        {{#if edu.description}}
        <div class="item-description">{{{edu.description}}}</div>
        {{/if}}
    </article>
    {{/each}}
</section>
`,

  projects: `
<section class="cv-section projects-section">
    <h2 class="section-title">{{section_metadata.projects.title}}</h2>
    {{#each projects as |proj|}}
    <article class="item project-item">
        <div class="item-head">
            <h3 class="item-title">{{proj.project_name}}</h3>
            {{#if (or proj.start_date proj.end_date)}}
            <p class="date-chip">{{#if proj.start_date}}<span>{{formatDate proj.start_date}}</span>{{/if}}{{#if proj.start_date}}{{#if proj.end_date}}<span class="date-sep">-</span>{{/if}}{{/if}}{{#if proj.end_date}}<span>{{formatDate proj.end_date}}</span>{{/if}}</p>
            {{/if}}
        </div>
        {{#if proj.role}}
        <p class="item-sub"><span class="item-org">{{proj.role}}</span></p>
        {{/if}}
        {{#if (or proj.project_url proj.repository_url)}}
        <p class="item-quiet item-links">
            {{#if proj.project_url}}<a href="{{proj.project_url}}">{{proj.project_url}}</a>{{/if}}
            {{#if proj.repository_url}}<a href="{{proj.repository_url}}">{{proj.repository_url}}</a>{{/if}}
        </p>
        {{/if}}
        {{#if proj.description}}
        <div class="item-description">{{{proj.description}}}</div>
        {{/if}}
        {{#if proj.highlights}}
        <ul class="highlights">
            {{#each proj.highlights}}
            <li>{{this}}</li>
            {{/each}}
        </ul>
        {{/if}}
        {{#if proj.technologies_used}}
        <div class="tag-list">
            {{#each proj.technologies_used as |tech|}}<span class="tag">{{tech}}</span>{{/each}}
        </div>
        {{/if}}
    </article>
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
    <div class="skill-category card">
        <h3 class="card-title">{{category.category_name}}</h3>
        <div class="chip-list">
            {{#each category.skill_list as |skill|}}<span class="chip">{{skill}}</span>{{/each}}
        </div>
    </div>
    {{/each}}
</section>
`,

  languages: `
<section class="cv-section languages-section">
    <h2 class="section-title">{{section_metadata.languages.title}}</h2>
    <div class="card card-rows">
        {{#each languages as |lang|}}
        <div class="language-item">
            <span class="language-name">{{lang.language_name}}</span>
            {{#if lang.proficiency}}
            <span class="language-level">{{lang.proficiency}}</span>
            {{/if}}
        </div>
        {{/each}}
    </div>
</section>
`,

  certifications: `
<section class="cv-section certifications-section">
    <h2 class="section-title">{{section_metadata.certifications.title}}</h2>
    {{#each certifications as |cert|}}
    <div class="certification-item card">
        <h3 class="card-title">{{cert.name}}</h3>
        {{#if cert.issuing_organization}}
        <p class="card-org">{{cert.issuing_organization}}</p>
        {{/if}}
        {{#if (or cert.date_obtained cert.expiration_date)}}
        <p class="card-dates">
            {{#if cert.date_obtained}}<span>{{formatDate cert.date_obtained}}</span>{{/if}}
            {{#if cert.expiration_date}}<span class="card-expiry"><span class="quiet-label">Expires</span> <span>{{formatDate cert.expiration_date}}</span></span>{{/if}}
        </p>
        {{/if}}
        {{#if cert.credential_id}}
        <p class="card-quiet"><span class="quiet-label">ID</span> <span>{{cert.credential_id}}</span></p>
        {{/if}}
        {{#if cert.credential_url}}
        <p class="card-quiet"><a href="{{cert.credential_url}}">{{cert.credential_url}}</a></p>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  awards: `
<section class="cv-section awards-section">
    <h2 class="section-title">{{section_metadata.awards.title}}</h2>
    {{#each awards as |award|}}
    <div class="award-item card">
        <h3 class="card-title">{{award.name}}</h3>
        {{#if award.awarding_body}}
        <p class="card-org">{{award.awarding_body}}</p>
        {{/if}}
        {{#if award.date_awarded}}
        <p class="card-dates"><span>{{formatDate award.date_awarded}}</span></p>
        {{/if}}
        {{#if award.description}}
        <p class="card-text">{{award.description}}</p>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  publications: `
<section class="cv-section publications-section">
    <h2 class="section-title">{{section_metadata.publications.title}}</h2>
    {{#each publications as |pub|}}
    <article class="item publication-item">
        <div class="item-head">
            <h3 class="item-title">{{pub.title}}</h3>
            {{#if pub.publication_date}}
            <p class="date-chip"><span>{{formatDate pub.publication_date}}</span></p>
            {{/if}}
        </div>
        {{#if pub.publisher_or_conference}}
        <p class="item-sub"><span class="item-org">{{pub.publisher_or_conference}}</span></p>
        {{/if}}
        {{#if pub.url}}
        <p class="item-quiet item-links"><a href="{{pub.url}}">{{pub.url}}</a></p>
        {{/if}}
        {{#if pub.description}}
        <div class="item-description">{{{pub.description}}}</div>
        {{/if}}
    </article>
    {{/each}}
</section>
`,

  volunteer_experience: `
<section class="cv-section volunteer-section">
    <h2 class="section-title">{{section_metadata.volunteer_experience.title}}</h2>
    {{#each volunteer_experience as |vol|}}
    <article class="item volunteer-item">
        <div class="item-head">
            <h3 class="item-title">{{vol.organization_name}}</h3>
            {{#if (or vol.start_date vol.end_date)}}
            <p class="date-chip">{{#if vol.start_date}}<span>{{formatDate vol.start_date}}</span>{{/if}}{{#if vol.start_date}}{{#if vol.end_date}}<span class="date-sep">-</span>{{/if}}{{/if}}{{#if vol.end_date}}<span>{{formatDate vol.end_date}}</span>{{/if}}</p>
            {{/if}}
        </div>
        {{#if (or vol.role vol.cause)}}
        <p class="item-sub">
            {{#if vol.role}}<span class="item-org">{{vol.role}}</span>{{/if}}
            {{#if vol.cause}}<span class="item-place">{{vol.cause}}</span>{{/if}}
        </p>
        {{/if}}
        {{#if vol.description}}
        <div class="item-description">{{{vol.description}}}</div>
        {{/if}}
        {{#if vol.highlights}}
        <ul class="highlights">
            {{#each vol.highlights}}
            <li>{{this}}</li>
            {{/each}}
        </ul>
        {{/if}}
    </article>
    {{/each}}
</section>
`,
};

const globalCss = `
body {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body);
    font-weight: var(--typography-font-weight-body);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-body);
}

/* The editor paints its own canvas over body, so the paper is on the container;
   in the PDF the container sits directly in body, so the page canvas gets it too. */
html:has(body > .cv-container) {
    background-color: var(--colors-background-page);
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

.cv-container {
    position: relative;
    box-sizing: border-box;
    min-height: calc(var(--layout-sizing-page-height) - 1mm);
    /* The server stretches the container over the whole last page, so the wall runs to its bottom. */
    --cv-fill-last-page: 1;
    background-color: var(--colors-background-page);
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

:where(.cv-container) :is(h1, h2, h3, p, ul) {
    margin: 0;
    padding: 0;
}

.cv-container ul {
    list-style: none;
}

.cv-container a {
    color: var(--colors-text-accent);
    text-decoration: none;
}

/* The pictures sit under everything. */
.scene-cover {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 0;
    width: var(--layout-sizing-page-width);
    height: var(--layout-sizing-page-height);
    pointer-events: none;
}

.scene-cover .cv-scene {
    display: block;
    width: 100%;
    height: 100%;
}

.scene-strip {
    position: absolute;
    /* Starts 0.6mm under the cover's bottom edge, so no paper shows at the join; the tile is
       shifted down by the same 0.6mm, so the wall lines up across it. */
    top: calc(var(--layout-sizing-page-height) - 0.6mm);
    bottom: 0;
    left: 0;
    z-index: 0;
    width: var(--layout-sizing-strip-width);
    background-image: var(--scene);
    background-size: var(--layout-sizing-strip-width) var(--layout-sizing-page-height);
    background-repeat: repeat-y;
    background-position: 0 0.6mm;
    pointer-events: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

/* Header, on the calm sky */
.hero {
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    height: var(--layout-sizing-landscape-height);
    padding: var(--layout-padding-header-top) var(--layout-padding-header-right) 0 var(--layout-padding-header-left);
    color: var(--colors-text-on-sky);
}

.applicant-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-height-headings);
    letter-spacing: var(--typography-letter-spacing-name);
    color: var(--colors-text-on-sky);
}

.applicant-role {
    margin-top: var(--layout-spacing-below-name);
    font-size: var(--typography-font-size-role);
    font-weight: var(--typography-font-weight-emphasis);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-theme-accent-soft);
}

.contact {
    display: grid;
    grid-template-columns: auto auto;
    justify-content: start;
    column-gap: var(--layout-spacing-contact-columns-gap);
    margin-top: var(--layout-spacing-below-role);
    font-size: var(--typography-font-size-contact);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-on-sky-muted);
}

.contact a {
    color: var(--colors-text-on-sky);
    overflow-wrap: anywhere;
}

.contact-item,
.link-item {
    margin-bottom: var(--layout-spacing-contact-gap);
    overflow-wrap: break-word;
}

.contact-item {
    position: relative;
    padding-left: calc(var(--layout-sizing-bullet-width) + var(--layout-spacing-title-gap));
}

.contact-item::before {
    content: "";
    position: absolute;
    left: 0;
    top: 0.32em;
    width: var(--layout-sizing-bullet-width);
    height: var(--layout-sizing-bullet-width);
    background: var(--colors-theme-accent);
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
}

.link-key {
    display: block;
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-label);
    color: var(--colors-text-on-sky-muted);
}

/* Columns. The main column comes first in the markup. */
.cv-body {
    display: flex;
    flex-direction: row;
    align-items: flex-start;
    padding: 0 var(--layout-padding-content-right) 0 var(--layout-padding-content-left);
}

.cv-main,
.cv-side {
    position: relative;
    box-sizing: border-box;
    min-width: 0;
    padding-top: var(--layout-padding-column-top);
    padding-bottom: var(--layout-padding-column-bottom);
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

.cv-main {
    z-index: 2;
    flex: 1 1 auto;
    margin-right: var(--layout-spacing-between-columns);
    overflow-wrap: break-word;
}

.cv-side {
    z-index: 3;
    flex: none;
    width: var(--layout-sizing-side-width);
    padding-left: var(--layout-padding-side-left);
    border-left: 1px solid var(--colors-theme-divider);
    overflow-wrap: break-word;
}

/* Sections and titles. A small ember peak marks each title. */
.cv-section {
    margin-bottom: var(--layout-spacing-between-sections);
}

.section-title {
    display: flex;
    align-items: center;
    gap: var(--layout-spacing-title-gap);
    margin-bottom: var(--layout-margins-below-section-title);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-height-compact);
    letter-spacing: var(--typography-letter-spacing-section);
    color: var(--colors-text-headings);
}

.section-title::before {
    content: "";
    flex: none;
    width: var(--layout-sizing-marker-width);
    height: var(--layout-sizing-marker-height);
    background: var(--colors-theme-accent);
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
}

.section-title::after {
    content: "";
    flex: 1 1 auto;
    height: 1px;
    background: var(--colors-theme-divider);
}

.summary-text {
    font-size: var(--typography-font-size-lead);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-headings);
}

/* Items */
.item {
    margin-bottom: var(--layout-margins-between-items);
}

.item:last-child {
    margin-bottom: 0;
}

.item-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--layout-spacing-date-gap);
}

.item-title {
    flex: 1 1 auto;
    min-width: 0;
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-item-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-headings);
}

.date-chip {
    flex: none;
    padding: var(--layout-padding-chip-vertical) var(--layout-padding-chip-horizontal);
    border-radius: 2px;
    background: var(--colors-background-chip);
    font-size: var(--typography-font-size-small);
    font-weight: var(--typography-font-weight-emphasis);
    line-height: var(--typography-line-height-compact);
    white-space: nowrap;
    color: var(--colors-text-subtle);
}

.date-sep {
    margin: 0 0.4em;
}

.item-sub {
    margin-top: var(--layout-margins-below-item-title);
    font-weight: var(--typography-font-weight-strong);
    line-height: var(--typography-line-height-compact);
}

.item-org {
    color: var(--colors-text-accent);
}

.item-place {
    font-weight: var(--typography-font-weight-body);
    color: var(--colors-text-subtle);
}

.item-org + .item-place::before {
    content: "\\00b7";
    margin: 0 0.55em;
}

.item-quiet {
    margin-top: var(--layout-margins-below-item-title);
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-subtle);
}

.item-links a {
    display: inline-block;
    margin-right: var(--layout-spacing-meta-gap);
    overflow-wrap: anywhere;
}

.quiet-label {
    margin-right: 0.4em;
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-label);
    color: var(--colors-text-subtle);
}

.item-description {
    margin-top: var(--layout-margins-item-description-top);
}

.item-description p + p {
    margin-top: var(--layout-margins-below-summary-paragraph);
}

.highlights {
    margin-top: var(--layout-margins-item-description-top);
}

.highlights li {
    position: relative;
    margin-bottom: var(--layout-margins-highlight-item-bottom);
    padding-left: var(--layout-padding-highlights-list-left);
}

.highlights li:last-child {
    margin-bottom: 0;
}

.highlights li::before {
    content: "";
    position: absolute;
    left: 1px;
    top: 0.55em;
    width: var(--layout-sizing-bullet-width);
    height: var(--layout-sizing-bullet-width);
    background: var(--colors-theme-accent);
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
}

.tag-list,
.chip-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--layout-spacing-chip-gap);
    margin-top: var(--layout-margins-tags-top);
}

.tag,
.chip {
    padding: var(--layout-padding-chip-vertical) var(--layout-padding-chip-horizontal);
    border-radius: 2px;
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-body);
}

.tag {
    border: 1px solid var(--colors-theme-divider);
}

.chip {
    background: var(--colors-background-chip);
}

/* The side column: plain entries, no boxes */
.skills-summary {
    margin-bottom: var(--layout-margins-skill-category-bottom);
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-subtle);
}

.cv-side .card {
    margin-bottom: var(--layout-margins-skill-category-bottom);
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
}

.cv-side .cv-section > .card:last-child {
    margin-bottom: 0;
}

.card-title {
    font-size: var(--typography-font-size-category-title);
    font-weight: var(--typography-font-weight-strong);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-headings);
}

.cv-side .chip-list {
    margin-top: var(--layout-spacing-meta-gap);
}

.card-org {
    margin-top: 2px;
    font-weight: var(--typography-font-weight-strong);
    color: var(--colors-text-accent);
}

.card-dates {
    margin-top: var(--layout-spacing-chip-gap);
    color: var(--colors-text-subtle);
}

.card-expiry {
    display: block;
}

.card-quiet {
    margin-top: 3px;
    color: var(--colors-text-subtle);
}

.card-quiet a {
    overflow-wrap: anywhere;
}

.card-text {
    margin-top: var(--layout-spacing-chip-gap);
    color: var(--colors-text-body);
}

.language-item {
    display: flex;
    justify-content: space-between;
    gap: var(--layout-spacing-date-gap);
    padding: 5px 0;
    border-bottom: 1px solid var(--colors-background-chip);
    font-size: var(--typography-font-size-small);
}

.language-item:last-child {
    border-bottom: none;
}

.language-name {
    font-weight: var(--typography-font-weight-strong);
    color: var(--colors-text-headings);
}

.language-level {
    color: var(--colors-text-subtle);
    text-align: right;
}
`;

const sectionCss = {};

export const horizonData = {
  seed_key: 'horizon',
  name: 'Horizon',
  description: `A CV set in a 3D dawn landscape. The name, role and contact details sit as real text on a calm dusk sky above layered, faceted mountains that fade into fog. The mountains give way to a light paper page, and a rock wall of layered strata rises out of the mist down the left edge and carries on, seamless, through every later page. Summary, experience, education and projects run in a wide column with a narrow column of skills, languages, certifications and awards beside it. Suits architecture, design, outdoor, engineering and research roles.`,
  styleIds: ['3d', 'modern', 'natural'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  scene_js: sceneJs,

  style_variables: styleVariables,
  is_public: true,
};
