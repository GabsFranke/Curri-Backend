import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

const sceneJs = fs.readFileSync(path.join(__dirname, 'scene.js'), 'utf-8');

// Layout: a dark navy header across the top of page 1 with a slanted lower edge
// and a thin amber edge line under it. The name, the role and every contact
// detail are real text on the left; on the right an empty scene spot holds the
// 3D crystal picture the server bakes from scene.js. Below the header the heavy
// sections (summary, experience, education, projects, volunteering,
// publications) run in a wide main column on a faceted timeline spine, and the
// light ones (skills, languages, certifications, awards) are layered cards in a
// tinted rail on the left. The main column comes first in the markup so a parser
// reads it before the rail. The header is page 1 only; the rail tint and its
// amber stripe carry the design onto later pages.
const layoutHtml = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Prism</title>
</head>
<body>
    <div class="cv-container">
        <header class="hero">
            <div class="hero-edge"></div>
            <div class="hero-bg">
                <span class="shard shard-panel"></span>
                <span class="shard shard-tip"></span>
            </div>
            <div class="hero-text">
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
            </div>
            <div class="scene-spot" data-scene="hero"></div>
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

            <aside class="cv-rail">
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

// The rail tint and its amber stripe are a horizontal gradient on the page canvas,
// so they run to the foot of every printed page whatever the columns' own height.
// The same layers are painted on the container for the screen.
const railPaint = `
        linear-gradient(to right, transparent calc(var(--layout-sizing-rail-width) - var(--layout-sizing-rail-stripe)), var(--colors-theme-accent) calc(var(--layout-sizing-rail-width) - var(--layout-sizing-rail-stripe)), var(--colors-theme-accent) var(--layout-sizing-rail-width), transparent var(--layout-sizing-rail-width)),
        linear-gradient(to right, var(--colors-background-rail) var(--layout-sizing-rail-width), transparent var(--layout-sizing-rail-width))`;

const globalCss = `
body {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body);
    font-weight: var(--typography-font-weight-body);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-body);
}

/* In the PDF the container sits directly in body. Painting the rail on the page
   canvas keeps it going to the foot of the last page too. */
html:has(body > .cv-container) {
    background-color: var(--colors-background-page);
    background-size: 100% 96px;
    background-image:${railPaint};
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

html:has(body > .cv-container) .cv-container {
    background: none;
}

.cv-container {
    position: relative;
    box-sizing: border-box;
    background-color: var(--colors-background-page);
    background-image:${railPaint};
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
    overflow-wrap: anywhere;
}

/* Header: a navy band with a slanted foot and an amber edge line under the slant */
.hero {
    position: relative;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: var(--layout-spacing-header-gap);
    z-index: 0;
    min-height: var(--layout-sizing-header-min-height);
    padding: var(--layout-padding-header-top) var(--layout-padding-header-right) var(--layout-padding-header-bottom) var(--layout-padding-header-left);
    color: var(--colors-text-on-header);
}

.hero-bg,
.hero-edge {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    pointer-events: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

.hero-bg {
    bottom: 0;
    overflow: hidden;
    background: var(--colors-theme-header);
    clip-path: polygon(0 0, 100% 0, 100% calc(100% - var(--layout-sizing-header-slant)), 0 100%);
}

.hero-edge {
    bottom: calc(var(--layout-sizing-header-edge) * -1);
    background: var(--colors-theme-accent);
    clip-path: polygon(0 0, 100% 0, 100% calc(100% - var(--layout-sizing-header-slant)), 0 100%);
}

.shard {
    position: absolute;
}

.shard-panel {
    top: 0;
    right: 0;
    bottom: 0;
    width: 88mm;
    background: var(--colors-theme-header-soft);
    clip-path: polygon(38% 0, 100% 0, 100% 100%, 0 100%);
}

.shard-tip {
    left: 58mm;
    bottom: 0;
    width: 34mm;
    height: 22mm;
    background: var(--colors-theme-header-deep);
    clip-path: polygon(0 100%, 100% 100%, 46% 0);
}

.hero-text {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
}

.applicant-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-height-headings);
    letter-spacing: var(--typography-letter-spacing-name);
    color: var(--colors-text-on-header);
    overflow-wrap: anywhere;
}

.applicant-role {
    margin-top: var(--layout-spacing-below-name);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-role);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-role);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-theme-accent-bright);
}

.contact {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    column-gap: var(--layout-spacing-contact-columns-gap);
    margin-top: var(--layout-spacing-below-role);
    font-size: var(--typography-font-size-contact);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-on-header-muted);
}

.contact a {
    color: var(--colors-text-on-header);
}

.contact-item,
.link-item {
    margin-bottom: var(--layout-spacing-contact-gap);
    overflow-wrap: anywhere;
}

.contact-item {
    position: relative;
    padding-left: calc(var(--layout-sizing-bullet-width) + var(--layout-spacing-title-gap));
}

.contact-item::before {
    content: "";
    position: absolute;
    left: 0;
    top: 0.3em;
    width: var(--layout-sizing-bullet-width);
    height: calc(var(--layout-sizing-bullet-width) * 1.3);
    background: var(--colors-theme-accent);
    clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
}

.link-key {
    display: block;
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    color: var(--colors-theme-accent-bright);
}

/* The 3D picture goes in the spot; a hexagon of deeper navy sits behind it. */
.scene-spot {
    position: relative;
    z-index: 1;
    isolation: isolate;
    flex: none;
    width: var(--layout-sizing-scene-size);
    height: var(--layout-sizing-scene-size);
}

.scene-spot::before {
    content: "";
    position: absolute;
    z-index: -1;
    inset: calc(var(--layout-sizing-scene-backdrop-overhang) * -1);
    background: var(--colors-theme-header-deep);
    clip-path: polygon(50% 0, 100% 25%, 100% 75%, 50% 100%, 0 75%, 0 25%);
    pointer-events: none;
}

.scene-spot .cv-scene {
    display: block;
}

/* Columns. The rail is on the left, but it comes last in the markup. */
.cv-body {
    display: flex;
    flex-direction: row-reverse;
    align-items: stretch;
}

.cv-main {
    position: relative;
    z-index: 0;
    box-sizing: border-box;
    flex: 1 1 auto;
    min-width: 0;
    padding: var(--layout-padding-main-top) var(--layout-padding-main-right) var(--layout-padding-main-bottom) var(--layout-padding-main-left);
    overflow-wrap: anywhere;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

.cv-rail {
    position: relative;
    z-index: 0;
    box-sizing: border-box;
    flex: none;
    width: var(--layout-sizing-rail-width);
    padding: var(--layout-padding-rail-top) var(--layout-padding-rail-right) var(--layout-padding-rail-bottom) var(--layout-padding-rail-left);
    overflow-wrap: anywhere;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

/* Sections and titles */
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
    text-transform: uppercase;
    color: var(--colors-text-headings);
}

.section-title::before {
    content: "";
    flex: none;
    width: var(--layout-sizing-marker-width);
    height: calc(var(--layout-sizing-marker-width) * 1.3);
    background: var(--colors-theme-accent);
    clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
}

.section-title::after {
    content: "";
    flex: 1 1 auto;
    height: 1px;
    background: var(--colors-theme-divider);
}

/* Summary: a layered panel, offset shadow in the soft amber */
.summary-text {
    padding: var(--layout-padding-summary-vertical) var(--layout-padding-summary-horizontal);
    border-left: 3px solid var(--colors-theme-accent);
    background: var(--colors-background-rail);
    box-shadow: var(--layout-spacing-shadow-offset) var(--layout-spacing-shadow-offset) 0 var(--colors-theme-accent-soft);
    font-size: var(--typography-font-size-lead);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-headings);
}

/* Items in the main column sit on a timeline spine with a faceted node */
.item {
    position: relative;
    margin-left: 4px;
    padding-left: var(--layout-padding-item-left);
    padding-bottom: var(--layout-margins-between-items);
    border-left: 1px solid var(--colors-theme-divider);
}

.item:last-child {
    padding-bottom: 0;
}

.item::before {
    content: "";
    position: absolute;
    left: calc(var(--layout-sizing-node-width) / -2 - 1px);
    top: 2px;
    width: var(--layout-sizing-node-width);
    height: calc(var(--layout-sizing-node-width) * 1.3);
    background: var(--colors-theme-accent);
    clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
}

.item-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--layout-spacing-title-gap);
}

.item-title {
    flex: 1 1 auto;
    min-width: 0;
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-item-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-height-compact);
    letter-spacing: var(--typography-letter-spacing-item);
    color: var(--colors-text-headings);
}

.date-chip {
    flex: none;
    margin-top: 1px;
    padding: var(--layout-padding-chip-vertical) var(--layout-padding-chip-horizontal);
    background: var(--colors-background-chip);
    clip-path: polygon(var(--layout-corner-cut) 0, 100% 0, 100% calc(100% - var(--layout-corner-cut)), calc(100% - var(--layout-corner-cut)) 100%, 0 100%, 0 var(--layout-corner-cut));
    font-size: var(--typography-font-size-small);
    font-weight: var(--typography-font-weight-strong);
    line-height: var(--typography-line-height-compact);
    white-space: nowrap;
    color: var(--colors-text-headings);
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
}

.quiet-label {
    margin-right: 0.4em;
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-headings);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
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
    top: 0.5em;
    width: var(--layout-sizing-bullet-width);
    height: calc(var(--layout-sizing-bullet-width) * 1.3);
    background: var(--colors-theme-accent);
    clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
}

.tag-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--layout-spacing-chip-gap);
    margin-top: var(--layout-margins-tags-top);
}

.tag {
    padding: var(--layout-padding-chip-vertical) var(--layout-padding-chip-horizontal);
    border: 1px solid var(--colors-theme-divider);
    border-radius: 2px;
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-body);
}

/* Cards in the rail: white, an amber top edge, a hard offset shadow and a cut corner */
.card {
    position: relative;
    box-sizing: border-box;
    margin-bottom: var(--layout-spacing-card-gap);
    padding: var(--layout-padding-card);
    border-top: 3px solid var(--colors-theme-accent);
    background: var(--colors-background-card);
    box-shadow: var(--layout-spacing-shadow-offset) var(--layout-spacing-shadow-offset) 0 var(--colors-theme-accent-soft), 0 8px 14px -8px var(--colors-effects-shadow);
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
}

.card::after {
    content: "";
    position: absolute;
    top: 0;
    right: 0;
    width: var(--layout-sizing-card-corner);
    height: var(--layout-sizing-card-corner);
    background: var(--colors-theme-accent-soft);
    clip-path: polygon(0 0, 100% 0, 100% 100%);
    pointer-events: none;
}

.cv-rail .cv-section > .card:last-child {
    margin-bottom: 0;
}

.card-title {
    padding-right: var(--layout-sizing-card-corner);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-card-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-height-compact);
    letter-spacing: var(--typography-letter-spacing-item);
    color: var(--colors-text-headings);
}

.chip-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--layout-spacing-chip-gap);
    margin-top: var(--layout-spacing-meta-gap);
}

.chip {
    padding: var(--layout-padding-chip-vertical) var(--layout-padding-chip-horizontal);
    background: var(--colors-background-chip);
    clip-path: polygon(var(--layout-corner-cut) 0, 100% 0, 100% calc(100% - var(--layout-corner-cut)), calc(100% - var(--layout-corner-cut)) 100%, 0 100%, 0 var(--layout-corner-cut));
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-body);
}

.skills-summary {
    margin-bottom: var(--layout-spacing-card-gap);
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-subtle);
}

.card-org {
    margin-top: 2px;
    font-weight: var(--typography-font-weight-strong);
    color: var(--colors-text-accent);
}

.card-dates {
    margin-top: var(--layout-spacing-meta-gap);
    color: var(--colors-text-subtle);
}

.card-expiry {
    display: block;
}

.card-quiet {
    margin-top: 3px;
    color: var(--colors-text-subtle);
}

.card-text {
    margin-top: var(--layout-spacing-meta-gap);
    color: var(--colors-text-body);
}

.card-rows {
    padding-top: calc(var(--layout-padding-card) - 3px);
    padding-bottom: calc(var(--layout-padding-card) - 3px);
}

.language-item {
    padding: 5px 0;
    border-bottom: 1px solid var(--colors-background-chip);
}

.language-item:last-child {
    border-bottom: none;
}

.language-name {
    display: block;
    font-weight: var(--typography-font-weight-strong);
    color: var(--colors-text-headings);
}

.language-level {
    display: block;
    overflow-wrap: normal;
    word-break: normal;
    color: var(--colors-text-subtle);
}
`;

const sectionCss = {};

export const prismData = {
  seed_key: 'prism',
  name: 'Prism',
  description: `A faceted CV with depth. A deep navy header with a slanted foot carries the name, role and contact details in real text beside a 3D amber and ice crystal cluster. Below it, the heavy sections run in a wide column on a timeline spine with diamond nodes, and skills, languages, certifications and awards are layered cards in a tinted rail with a cut corner and an offset shadow. The rail and its amber stripe run down every page. Suits design, product, technology and creative roles.`,
  styleIds: ['3d', 'modern', 'geometric'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  scene_js: sceneJs,

  style_variables: styleVariables,
  is_public: true,
};
