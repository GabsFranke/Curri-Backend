import * as fs from 'fs';
import * as path from 'path';
import { loadSeedPersona } from '../../load-seed-folder';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

const sceneJs = fs.readFileSync(path.join(__dirname, 'scene.js'), 'utf-8');

// Layout: every page is a holographic game HUD. Page 1 is the "cover" spot: a
// perspective grid floor receding to a horizon above the page, and three chamfered
// holographic panels with glowing chromatic edges, a player card for the name, role
// and contacts, a wide panel for the career sections and a narrow one on the right for
// the light ones. The text is real text on the dark panel interiors, and the CSS boxes
// use the same numbers as the 3D (style variables layout.grid), so panel and text line
// up. From page 2 on, the "strip" spot (a CSS background that repeats down the page,
// periodic in y) draws the data streams and both panels as straight columns at the
// same x positions. The "foot" spot, pinned to the bottom of the container (which is
// stretched to the bottom of its last page), draws the bottom of both panels there,
// in the page colour. Each region (header, main, side) is its own stacking context in
// markup order, so the PDF text reads name, role, contacts, main column, then the
// side column.
const layoutHtml = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Hologrid</title>
</head>
<body>
    <div class="cv-container">
        <div class="cover" data-scene="cover"></div>
        <div class="strip" data-scene="strip"></div>

        <header class="hero">
            <div class="hero-id">
                <h1 class="applicant-name">{{about_me.full_name}}</h1>
                {{#if about_me.target_job_title}}
                <p class="applicant-role">{{about_me.target_job_title}}</p>
                {{/if}}
            </div>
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

            <aside class="cv-rail">
                {{#> section "skills"}}{{/section}}

                {{#> section "languages"}}{{/section}}

                {{#> section "certifications"}}{{/section}}

                {{#> section "awards"}}{{/section}}
            </aside>
        </div>

        <div class="foot" data-scene="foot"></div>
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
    <div class="skill-category rail-block">
        <h3 class="rail-title">{{category.category_name}}</h3>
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
    <h2 class="section-title">{{section_metadata.certifications.title}}</h2>
    {{#each certifications as |cert|}}
    <div class="certification-item rail-block">
        <h3 class="rail-title">{{cert.name}}</h3>
        {{#if cert.issuing_organization}}
        <p class="rail-org">{{cert.issuing_organization}}</p>
        {{/if}}
        {{#if (or cert.date_obtained cert.expiration_date)}}
        <p class="rail-dates">
            {{#if cert.date_obtained}}<span>{{formatDate cert.date_obtained}}</span>{{/if}}
            {{#if cert.expiration_date}}<span class="rail-expiry"><span class="quiet-label">Expires</span> <span>{{formatDate cert.expiration_date}}</span></span>{{/if}}
        </p>
        {{/if}}
        {{#if cert.credential_id}}
        <p class="rail-quiet"><span class="quiet-label">ID</span> <span>{{cert.credential_id}}</span></p>
        {{/if}}
        {{#if cert.credential_url}}
        <p class="rail-quiet"><a href="{{cert.credential_url}}">{{cert.credential_url}}</a></p>
        {{/if}}
    </div>
    {{/each}}
</section>
`,

  awards: `
<section class="cv-section awards-section">
    <h2 class="section-title">{{section_metadata.awards.title}}</h2>
    {{#each awards as |award|}}
    <div class="award-item rail-block">
        <h3 class="rail-title">{{award.name}}</h3>
        {{#if award.awarding_body}}
        <p class="rail-org">{{award.awarding_body}}</p>
        {{/if}}
        {{#if award.date_awarded}}
        <p class="rail-dates"><span>{{formatDate award.date_awarded}}</span></p>
        {{/if}}
        {{#if award.description}}
        <p class="rail-text">{{award.description}}</p>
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

// Every box that has to line up with a panel is sized from layout.grid, the same
// numbers scene.js reads: inset (page edge to panel), gap (between panels), where the
// header panel starts and how tall it is, the side panel's width, and the padding
// between a panel's edge and its text.
const globalCss = `
body {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body);
    font-weight: var(--typography-font-weight-body);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-body);
}

/* In the PDF the container sits directly in body; the page colour (the void colour of
   the foot's last rows) goes on the canvas too, so the rest of the last page matches. */
html:has(body > .cv-container) {
    background-color: var(--colors-background-page);
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

html:has(body > .cv-container) .cv-container {
    background: none;
}

.cv-container {
    --cv-fill-last-page: 1;
    position: relative;
    box-sizing: border-box;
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
    overflow-wrap: anywhere;
}

/* The 3D pictures. The cover is page 1 in full; the strip repeats down the later
   pages at its own size. Neither holds text. */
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
       height and the cover is cut there; the foot then ends flush with the page. */
    height: var(--layout-grid-page-height) !important;
}

.strip {
    position: absolute;
    z-index: 0;
    /* starts where the cover ends (0.6mm short of the page), so no hairline shows */
    top: calc(var(--layout-grid-page-height) - 0.6mm);
    /* from the top of page 2 to a hair under the foot, which is painted over it, so no
       seam shows */
    bottom: calc(var(--layout-grid-foot-height) - 0.4mm);
    left: 0;
    width: var(--layout-grid-page-width);
    background-repeat: repeat-y;
    background-position: 0 0;
    background-size: var(--layout-grid-page-width) var(--layout-grid-strip-height);
    --scene: none;
    background-image: var(--scene);
    pointer-events: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

/* The foot is pinned to the bottom of the container. The container opts in to being
   stretched to the bottom of its last page (the editor does the same over every sheet),
   so the panels close at the very bottom of the last page. The bottom padding of both
   columns, repeated on every page, keeps text out of the foot area. */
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

/* Header: the player card. Name and role on the left, contacts on the right behind a
   hairline, centred in the header panel (the sky above it is the cover's). */
.hero {
    position: relative;
    z-index: 0;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: var(--layout-spacing-header-columns-gap);
    height: calc(var(--layout-grid-header-top) + var(--layout-grid-header-height) + var(--layout-grid-gap));
    padding: var(--layout-grid-header-top) calc(var(--layout-grid-inset) + var(--layout-grid-panel-padding)) var(--layout-grid-gap);
    color: var(--colors-text-on-header);
}

.hero-id {
    flex: 1 1 0;
    min-width: 0;
}

.applicant-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-height-headings);
    letter-spacing: var(--typography-letter-spacing-name);
    color: var(--colors-text-on-header);
    overflow-wrap: break-word;
}

.applicant-role {
    margin-top: var(--layout-spacing-below-name);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-role);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-role);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-accent-warm);
}

.contact {
    box-sizing: border-box;
    flex: 0 0 var(--layout-sizing-contact-width);
    min-width: 0;
    padding-left: var(--layout-spacing-header-columns-gap);
    border-left: 1px solid var(--colors-theme-divider);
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
    top: 0.42em;
    width: var(--layout-sizing-bullet-width);
    height: var(--layout-sizing-bullet-width);
    background: var(--colors-theme-accent);
    transform: rotate(45deg);
}

.link-list {
    margin-top: calc(var(--layout-spacing-contact-gap) * 2);
}

.link-key {
    display: block;
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    color: var(--colors-text-accent-warm);
}

/* Columns. The main column comes first in the markup and the side panel is on the
   right; each is a stacking context in markup order. Each text column sits inside its
   panel by the panel padding; the bottom padding keeps page 1 text above the foot. */
.cv-body {
    min-height: calc(var(--layout-grid-page-height) - 0.6mm - var(--layout-grid-header-top) - var(--layout-grid-header-height) - var(--layout-grid-gap));
    display: flex;
    flex-direction: row;
    align-items: stretch;
}

.cv-main {
    position: relative;
    z-index: 0;
    box-sizing: border-box;
    flex: 1 1 auto;
    min-width: 0;
    padding: var(--layout-grid-panel-padding) calc(var(--layout-grid-gap) + var(--layout-grid-panel-padding)) var(--layout-grid-foot-height) calc(var(--layout-grid-inset) + var(--layout-grid-panel-padding));
    overflow-wrap: break-word;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

.cv-rail {
    position: relative;
    z-index: 0;
    box-sizing: border-box;
    flex: none;
    width: calc(var(--layout-grid-inset) + var(--layout-grid-rail-width));
    padding: var(--layout-grid-panel-padding) calc(var(--layout-grid-inset) + var(--layout-grid-panel-padding)) var(--layout-grid-foot-height) var(--layout-grid-panel-padding);
    overflow-wrap: break-word;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

/* Sections and titles: a chevron marker, the title, then a hairline to the edge */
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
    height: calc(var(--layout-sizing-marker-width) * 0.62);
    background: var(--colors-theme-accent);
    clip-path: polygon(0 0, 68% 0, 100% 50%, 68% 100%, 0 100%, 32% 50%);
}

.section-title::after {
    content: "";
    flex: 1 1 auto;
    height: 1px;
    background: var(--colors-theme-divider);
}

.summary-text {
    padding: var(--layout-padding-summary-vertical) 0;
    font-size: var(--typography-font-size-lead);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-headings);
}

/* Items in the main column, divided by a hairline */
.item {
    margin-bottom: var(--layout-margins-between-items);
    padding-bottom: var(--layout-margins-between-items);
    border-bottom: 1px solid var(--colors-background-rule);
}

.item:last-child {
    margin-bottom: 0;
    padding-bottom: 0;
    border-bottom: none;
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

/* A date tag: a hairline box with a bright left edge */
.date-chip {
    flex: none;
    margin-top: 1px;
    padding: var(--layout-padding-chip-vertical) var(--layout-padding-chip-horizontal);
    border: 1px solid var(--colors-theme-chip-edge);
    border-left: 3px solid var(--colors-theme-accent);
    background: var(--colors-background-chip);
    font-size: var(--typography-font-size-small);
    font-weight: var(--typography-font-weight-strong);
    line-height: var(--typography-line-height-compact);
    white-space: nowrap;
    color: var(--colors-text-headings);
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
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
    color: var(--colors-text-accent-warm);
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
    left: 2px;
    top: 0.6em;
    width: var(--layout-sizing-bullet-width);
    height: var(--layout-sizing-bullet-width);
    background: var(--colors-theme-accent);
    transform: rotate(45deg);
}

.tag-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--layout-spacing-chip-gap);
    margin-top: var(--layout-margins-tags-top);
}

.tag {
    padding: var(--layout-padding-chip-vertical) var(--layout-padding-chip-horizontal);
    border: 1px solid var(--colors-theme-chip-edge);
    border-radius: 2px;
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-body);
}

/* The side panel: plain blocks on the dark glass */
.rail-block {
    margin-bottom: var(--layout-margins-rail-block-gap);
}

.cv-rail .cv-section > .rail-block:last-child {
    margin-bottom: 0;
}

.rail-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-rail-title);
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
    border: 1px solid var(--colors-theme-chip-edge);
    border-radius: 2px;
    background: var(--colors-background-chip);
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-headings);
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

.skills-summary {
    margin-bottom: var(--layout-margins-rail-block-gap);
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-subtle);
}

.rail-org {
    margin-top: 2px;
    font-size: var(--typography-font-size-small);
    font-weight: var(--typography-font-weight-strong);
    color: var(--colors-text-accent);
}

.rail-dates,
.rail-quiet,
.rail-text {
    margin-top: 3px;
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-subtle);
}

.rail-text {
    color: var(--colors-text-body);
}

.rail-expiry {
    display: block;
}

.language-item {
    padding: 5px 0;
    border-bottom: 1px solid var(--colors-background-rule);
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
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-subtle);
}
`;

const sectionCss = {};

export const hologridData = {
  seed_key: 'hologrid',
  name: 'Hologrid',
  description: `A 3D page in the style of a futuristic game interface, drawn with shaders. The first page is one rendered picture: a glowing perspective grid floor receding behind three chamfered holographic panels whose bevelled edges glow with a chromatic fringe, a player card for the name, role and contact details, a wide panel for the career sections and a narrow one for skills, languages, certifications and awards. The text is real text on the dark panel interiors. From page 2 on, streams of light run down the margins and both panels continue as straight columns, ending with their bottom edges and corner brackets at the bottom of the last page. The 3D section of the Design tab sets the glow, the chromatic fringe, the grid, the panel tint and opacity, the hex pattern and the scanlines. Suits technology, games, engineering and creative roles.`,
  styleIds: ['3d', 'modern', 'geometric'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  scene_js: sceneJs,

  style_variables: styleVariables,
  // The persona its previews show (persona.json and persona.webp beside this file):
  // made for technology, games, engineering and creative roles
  sample_persona: loadSeedPersona(__dirname),
  is_public: true,
};
