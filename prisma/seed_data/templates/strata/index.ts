import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

const sceneJs = fs.readFileSync(path.join(__dirname, 'scene.js'), 'utf-8');

// Layout: every box is a frosted glass slab with real 3D edges. One baked slab picture
// (the "slab" spot, a background spot on .cv-container, so --scene inherits to every box)
// is applied to each box as a 9-slice border-image; the backdrop is a baked pleated tile
// (the "backdrop" spot) that repeats down the page. The sidebar is a slim float on the
// left, its sections are boxes; each main section is a small title box plus one box per
// job, project, degree and so on, all display: flow-root. A box that starts beside the
// sidebar sits narrow beside it, one that starts below the sidebar's end runs full width,
// and the sidebar ends where its own content ends. Items never split across a page; a box
// cut by a break (long summary, tall sidebar) is closed on both pages
// (box-decoration-break: clone). The header and the sidebar come first in the markup, so
// the name is the first line of the PDF text, then the sidebar, then the main column.
const layoutHtml = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Strata</title>
</head>
<body>
    <div class="cv-container" data-scene="slab">
        <div class="backdrop" data-scene="backdrop"></div>

        <div class="wrap">
            <header class="box hero">
                <h1 class="applicant-name">{{about_me.full_name}}</h1>
                {{#if about_me.target_job_title}}
                <p class="applicant-role">{{about_me.target_job_title}}</p>
                {{/if}}
                {{#if (or about_me.email about_me.phone about_me.address about_me.links)}}
                <div class="contact">
                    {{#if about_me.email}}
                    <span class="contact-item"><a href="mailto:{{about_me.email}}">{{about_me.email}}</a></span>
                    {{/if}}
                    {{#if about_me.phone}}
                    <span class="contact-item">{{about_me.phone}}</span>
                    {{/if}}
                    {{#if about_me.address}}
                    <span class="contact-item">{{about_me.address}}</span>
                    {{/if}}
                    {{#each about_me.links as |link|}}
                    <span class="contact-item link-item">
                        {{#if link.key}}
                        <span class="link-key">{{link.key}}</span>
                        {{/if}}
                        <a class="link-value" href="{{link.value}}">{{link.value}}</a>
                    </span>
                    {{/each}}
                </div>
                {{/if}}
            </header>

            <aside class="side">
                {{#> section "skills"}}{{/section}}

                {{#> section "languages"}}{{/section}}

                {{#> section "certifications"}}{{/section}}

                {{#> section "awards"}}{{/section}}
            </aside>

            {{#> section "summary"}}{{/section}}

            {{#> section "experience"}}{{/section}}

            {{#> section "education"}}{{/section}}

            {{#> section "projects"}}{{/section}}

            {{#> section "volunteer_experience"}}{{/section}}

            {{#> section "publications"}}{{/section}}
        </div>
    </div>
</body>
</html>
`;

const sections = {
  summary: `
<section class="box cv-section summary-section">
    <h2 class="section-title">{{section_metadata.summary.title}}</h2>
    <p class="summary-text">{{summary}}</p>
</section>
`,

  experience: `
<div class="box titlebox">
    <h2 class="section-title">{{section_metadata.experience.title}}</h2>
</div>
{{#each experience as |job|}}
<article class="box item experience-item">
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
`,

  education: `
<div class="box titlebox">
    <h2 class="section-title">{{section_metadata.education.title}}</h2>
</div>
{{#each education as |edu|}}
<article class="box item education-item">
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
`,

  projects: `
<div class="box titlebox">
    <h2 class="section-title">{{section_metadata.projects.title}}</h2>
</div>
{{#each projects as |proj|}}
<article class="box item project-item">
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
`,

  publications: `
<div class="box titlebox">
    <h2 class="section-title">{{section_metadata.publications.title}}</h2>
</div>
{{#each publications as |pub|}}
<article class="box item publication-item">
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
`,

  volunteer_experience: `
<div class="box titlebox">
    <h2 class="section-title">{{section_metadata.volunteer_experience.title}}</h2>
</div>
{{#each volunteer_experience as |vol|}}
<article class="box item volunteer-item">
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
`,

  skills: `
<section class="box cv-section skills-section">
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
<section class="box cv-section languages-section">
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
<section class="box cv-section certifications-section">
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
<section class="box cv-section awards-section">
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
};

// The border-image numbers (8mm border, slices, widths, outsets) belong to the baked slab
// picture in scene.js: 8 px per mm, slab margins left 4, top 3, right 14, bottom 15 mm.
// The outsets let the soft shadow reach past the box without taking layout space, so
// boxes are 6mm apart, a bit more than the shadow halo on their near sides.
const globalCss = `
body {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body);
    font-weight: var(--typography-font-weight-body);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-body);
}

html:has(body > .cv-container) {
    background-color: var(--colors-background-page);
}

html:has(body > .cv-container) .cv-container {
    background: none;
}

.cv-container {
    /* Opt in: the backdrop reaches the bottom of the last sheet */
    --cv-fill-last-page: 1;
    --box-border: 8mm;
    position: relative;
    box-sizing: border-box;
    min-height: calc(297mm - 0.6mm);
    background-color: var(--colors-background-page);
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

/* The backdrop: a baked tile, repeated down the whole container */
.backdrop {
    position: absolute;
    z-index: 0;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background-image: var(--scene);
    background-repeat: repeat-y;
    background-position: 0 0;
    background-size: 100% auto;
    pointer-events: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

/* The page padding repeats on every printed sheet */
.wrap {
    position: relative;
    z-index: 0;
    box-sizing: border-box;
    padding: var(--layout-padding-page-top) var(--layout-padding-page-right) var(--layout-padding-page-bottom) var(--layout-padding-page-left);
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

/* Every box: the slab picture as a 9-slice border-image. */
.box {
    display: flow-root;
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    margin: 0 0 var(--layout-spacing-between-boxes) 0;
    border: var(--box-border) solid transparent;
    border-image-source: var(--scene);
    border-image-slice: 88 176 184 96 fill;
    border-image-width: 11mm 22mm 23mm 12mm;
    border-image-outset: 3mm 14mm 15mm 4mm;
    border-image-repeat: stretch;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
    overflow-wrap: break-word;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

/* Floats paint over in-flow boxes, so the header and the sidebar sit in the same layer
   in markup order and the main boxes above them: no shadow lands on a box above it. */
.hero {
    z-index: 0;
}

.side {
    position: relative;
    z-index: 0;
    float: left;
    width: var(--layout-sizing-sidebar-width);
    margin: 0 var(--layout-spacing-between-boxes) 0 0;
}

.side .box {
    z-index: auto;
}

.side:not(:has(.box)) {
    display: none;
}

/* Header */
.applicant-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-height-headings);
    letter-spacing: var(--typography-letter-spacing-name);
    color: var(--colors-text-headings);
}

.applicant-role {
    margin-top: var(--layout-spacing-below-name);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-role);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-role);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-accent);
}

.contact {
    display: flex;
    flex-wrap: wrap;
    gap: var(--layout-spacing-contact-gap) var(--layout-spacing-header-gap);
    margin-top: var(--layout-spacing-below-role);
    font-size: var(--typography-font-size-contact);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-subtle);
}

.contact a {
    color: var(--colors-text-subtle);
}

.link-key {
    margin-right: 0.4em;
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-strong);
    letter-spacing: var(--typography-letter-spacing-label);
    text-transform: uppercase;
    color: var(--colors-text-accent);
}

/* Titles */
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
    height: 4px;
    border-radius: 2px;
    background: var(--colors-theme-accent);
}

.section-title::after {
    content: "";
    flex: 1 1 auto;
    height: 1px;
    background: var(--colors-theme-divider);
}

.titlebox {
    break-after: avoid;
}

.titlebox .section-title {
    margin-bottom: 0;
}

.side .section-title {
    margin-bottom: var(--layout-margins-below-section-title);
}

.summary-text {
    font-size: var(--typography-font-size-lead);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-headings);
}

/* Items */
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
    border-radius: 4px;
    background: var(--colors-background-chip);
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
    top: 0.62em;
    width: var(--layout-sizing-bullet-width);
    height: var(--layout-sizing-bullet-width);
    border-radius: 2px;
    background: var(--colors-theme-accent);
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
    border-radius: 4px;
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-body);
}

/* Sidebar blocks */
.rail-block {
    margin-bottom: var(--layout-margins-rail-block-gap);
}

.side .box > .rail-block:last-child {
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
    border-radius: 4px;
    background: var(--colors-background-chip);
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-headings);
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

export const strataData = {
  seed_key: 'strata',
  name: 'Strata',
  description: `A 3D page of frosted glass boxes. Every job, project, degree and section is its own glass slab with a bevelled edge and a soft shadow, floating over a deep pleated backdrop, all baked into the pictures so the text stays real text. A slim sidebar of skills, languages, certifications and awards sits to the left and ends where its content ends; the career boxes sit beside it and run full width below it. The 3D tab controls the glass, bevel, shadow, light and backdrop. Suits design, product, technology and creative roles.`,
  styleIds: ['3d', 'modern', 'geometric'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  scene_js: sceneJs,

  style_variables: styleVariables,
  is_public: true,
};
