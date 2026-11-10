import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

const sceneJs = fs.readFileSync(path.join(__dirname, 'scene.js'), 'utf-8');

// Layout: every page is space. Page 1 is the "cover" spot: a nebula with dark dust
// lanes, a star field, a ringed gas giant with an atmosphere. The name, role and
// contact details are real text on the calm dark corner beside the planet. The body
// is two dark glass panels (plain translucent CSS boxes, so they print), a wide one
// for the heavy sections and a narrow one for the light ones. From page 2 on, the
// "strip" spot repeats a full-width page of fainter space behind the panels, with a
// nebula and stars that are periodic in y, so no join shows. The "foot", the last
// thing in the page, is the dark limb of a planet with a thin glowing atmosphere
// that fades in over the stars, and the page colour is the foot's own end colour, so
// the rest of the last page matches. Header, main and side are separate stacking
// contexts in markup order, so the PDF text reads name, role, contacts, main
// column, then side column. Every box is sized from layout.grid, the same numbers
// scene.js reads.
const layoutHtml = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Cosmos</title>
</head>
<body>
    <div class="cv-container">
        <div class="cover" data-scene="cover"></div>
        <div class="strip" data-scene="strip"></div>
        <div class="foot" data-scene="foot"></div>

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
                <div class="panel">
                    {{#> section "summary"}}{{/section}}

                    {{#> section "experience"}}{{/section}}

                    {{#> section "education"}}{{/section}}

                    {{#> section "projects"}}{{/section}}

                    {{#> section "volunteer_experience"}}{{/section}}

                    {{#> section "publications"}}{{/section}}
                </div>
            </main>

            <aside class="cv-side">
                <div class="panel">
                    {{#> section "skills"}}{{/section}}

                    {{#> section "languages"}}{{/section}}

                    {{#> section "certifications"}}{{/section}}

                    {{#> section "awards"}}{{/section}}
                </div>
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

/* In the PDF the container sits directly in body; the page colour (the foot's end
   colour) goes on the canvas too, so the rest of the last page matches the foot. */
html:has(body > .cv-container) {
    background-color: var(--colors-background-page);
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

html:has(body > .cv-container) .cv-container {
    background: none;
}

.cv-container {
    position: relative;
    box-sizing: border-box;
    min-height: calc(var(--layout-grid-page-height) - 0.6mm);
    /* The server stretches the container over the whole last page, so the foot sits at its bottom. */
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

/* The 3D pictures. The cover is page 1 in full; the strip repeats one page tall
   down the later pages; the foot ends the last page. None holds text. */
.cover {
    position: absolute;
    z-index: 0;
    top: 0;
    left: 0;
    width: var(--layout-grid-page-width);
    height: calc(var(--layout-grid-page-height) - 0.6mm);
    overflow: hidden;
    pointer-events: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

.cover .cv-scene {
    display: block;
    /* The container is 0.6mm shorter than the page, so the picture keeps its full
       height and the cover is cut there. */
    height: var(--layout-grid-page-height) !important;
}

.strip {
    position: absolute;
    z-index: 0;
    /* Starts at the second sheet (one gap lower in the editor), 0.6mm above it, where the cover is cut, so no gap shows at the join. */
    top: calc(var(--layout-grid-page-height) + var(--curri-page-gap, 0px) - 0.6mm);
    bottom: 0;
    left: 0;
    width: var(--layout-grid-page-width);
    --scene: none;
    pointer-events: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

/* The editor puts a gap between sheets (--curri-page-gap, in px, 0 when page breaks are hidden, and
   not defined at all in the PDF), so sheet N starts at (N - 1) * (sheet + gap). Two layers draw the
   strip, and the gap picks one by making the other one zero tall (a height or max height of gap * 20000
   is clamped to the strip; 100% minus that is clamped to nothing):
   - after: the plain repeat, one tile per page, shifted down by the 0.6mm so it lines up with the
     cover across the join. It is the layer in the PDF and when the gap is 0, where it is exact.
   - before: with a gap, whole 297mm tiles spread one gap apart ("space" repeat), so each tile is one
     sheet, undistorted: the drawn panels stay inside their sheet and above the foot on the last. */
.strip::after,
.strip::before {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    background-image: var(--scene);
    background-size: var(--layout-grid-page-width) var(--layout-grid-page-height);
}

.strip::after {
    top: 0;
    height: calc(100% - var(--curri-page-gap, 0px) * 20000);
    background-repeat: repeat-y;
    background-position: 0 0.6mm;
}

.strip::before {
    top: 0.6mm;
    bottom: -0.5mm;
    max-height: calc(var(--curri-page-gap, 0px) * 20000);
    background-repeat: no-repeat space;
}

/* The foot sits at the bottom of the container, which reaches the bottom of the last page.
   The columns' bottom padding keeps text clear of it on every page. */
.foot {
    position: absolute;
    z-index: 0;
    left: 0;
    right: 0;
    bottom: 0;
    height: var(--layout-grid-foot-height);
    overflow: hidden;
    pointer-events: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

.foot .cv-scene {
    display: block;
}

/* Header, on the calm dark corner left of the planet */
.hero {
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    height: var(--layout-grid-header-height);
    padding: var(--layout-padding-header-top) 0 0 var(--layout-padding-header-left);
    color: var(--colors-text-on-sky);
}

.hero > * {
    max-width: var(--layout-sizing-contact-width);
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
    color: var(--colors-text-accent);
}

.contact {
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
    top: 0.2em;
    width: var(--layout-sizing-bullet-width);
    height: var(--layout-sizing-bullet-width);
    background: var(--colors-theme-accent);
    clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%);
}

.link-list {
    margin-top: var(--layout-spacing-contact-gap);
}

.link-key {
    margin-right: 0.6em;
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-label);
    color: var(--colors-text-accent-warm);
}

/* Columns. The main column comes first in the markup; each is a stacking context
   in markup order. The bottom padding keeps text above the foot on every page. */
.cv-body {
    box-sizing: border-box;
    min-height: calc(var(--layout-grid-page-height) - 0.6mm - var(--layout-grid-header-height));
    display: flex;
    flex-direction: row;
    align-items: flex-start;
    padding: 0 var(--layout-grid-inset);
}

.cv-main,
.cv-side {
    position: relative;
    box-sizing: border-box;
    min-width: 0;
    padding-top: var(--layout-grid-inset);
    padding-bottom: var(--layout-grid-foot-height);
    overflow-wrap: break-word;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

.cv-main {
    z-index: 2;
    flex: 1 1 auto;
    margin-right: var(--layout-grid-gap);
}

.cv-side {
    z-index: 3;
    flex: none;
    width: var(--layout-grid-rail-width);
}

/* The dark glass panels are drawn in the cover and the strip (scene.js), full height on every
   page and equal in height, from the same layout.grid numbers. This box only holds the text,
   inset by the panel padding and the 1px edge. */
.panel {
    box-sizing: border-box;
    padding: var(--layout-grid-panel-padding);
    border: 1px solid transparent;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

/* Sections and titles. A four-point star marks each title. */
.cv-section {
    margin-bottom: var(--layout-spacing-between-sections);
}

.cv-section:last-child {
    margin-bottom: 0;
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
    height: var(--layout-sizing-marker-width);
    background: var(--colors-theme-accent);
    clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%);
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
    font-weight: var(--typography-font-weight-strong);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-headings);
}

.date-chip {
    flex: none;
    padding: var(--layout-padding-chip-vertical) var(--layout-padding-chip-horizontal);
    border: 1px solid var(--colors-theme-chip-edge);
    border-radius: 99px;
    background: var(--colors-background-chip);
    font-size: var(--typography-font-size-small);
    font-weight: var(--typography-font-weight-emphasis);
    line-height: var(--typography-line-height-compact);
    white-space: nowrap;
    color: var(--colors-text-body);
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
    color: var(--colors-text-accent-warm);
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
    top: 0.42em;
    width: var(--layout-sizing-bullet-width);
    height: var(--layout-sizing-bullet-width);
    background: var(--colors-theme-accent-warm);
    clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%);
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
    border: 1px solid var(--colors-theme-chip-edge);
    border-radius: 99px;
    background: var(--colors-background-chip);
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-body);
}

/* The side panel: plain entries */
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
    font-family: var(--typography-font-family-headings);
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
    color: var(--colors-text-accent-warm);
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
    border-bottom: 1px solid var(--colors-theme-divider);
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

export const cosmosData = {
  seed_key: 'cosmos',
  name: 'Cosmos',
  description: `A CV set in deep space. A nebula with dark dust lanes, a star field and a ringed planet with a glowing atmosphere fill page 1, with the name, role and contact details as real text on the calm dark corner beside the planet. The sections sit on dark glass panels, a wide one for experience, education and projects and a narrow one for skills, languages, certifications and awards. Every later page stays in the same universe, and the last one ends on the glowing limb of a planet. Suits science, engineering, game, data and creative technology roles.`,
  styleIds: ['3d', 'creative', 'dark', 'glow'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  scene_js: sceneJs,

  style_variables: styleVariables,
  // The persona its previews show: made for science, engineering, game, data and creative technology roles
  sample_persona: { persona: 'daniel-okafor' },
  is_public: true,
};
