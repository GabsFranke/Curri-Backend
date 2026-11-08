import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

const sceneJs = fs.readFileSync(path.join(__dirname, 'scene.js'), 'utf-8');

// Layout: a white, single-column CV that a parser reads in file order: name, role,
// contact details, summary, experience, education, skills, then the rest. There are no
// rules, separators or generated characters: dates read "March 2021 to Present", a
// place follows its company after a comma in the text, and the lists use plain bullets.
// The 3D is two pale relief pictures in places that hold no text: the "head" spot fills
// the right of the header band on page 1 (the name and contact details sit in the flat
// white left part of it), and the "foot" spot sits at the bottom of the container, which
// the server stretches to the bottom of the last page (--cv-fill-last-page). The body's
// bottom padding is as tall as the foot, so text stays clear of it on every page. The
// look of both pictures is set by the "scene" style variables (the Design tab's 3D section).
const layoutHtml = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Relief</title>
</head>
<body>
    <div class="cv-container">
        <header class="hero">
            <div class="relief-head" data-scene="head"></div>
            <div class="hero-text">
                <h1 class="applicant-name">{{about_me.full_name}}</h1>
                {{#if about_me.target_job_title}}
                <p class="applicant-role">{{about_me.target_job_title}}</p>
                {{/if}}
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
            <p class="item-dates">{{#if job.start_date}}<span>{{formatDate job.start_date}}</span>{{/if}}{{#if job.start_date}}{{#if job.end_date}}<span class="date-to">to</span>{{/if}}{{/if}}{{#if job.end_date}}<span>{{formatDate job.end_date}}</span>{{/if}}</p>
            {{/if}}
        </div>
        {{#if (or job.company_name job.location)}}
        <p class="item-sub">
            {{#if job.company_name}}<span class="item-org">{{job.company_name}}</span>{{/if}}{{#if (and job.company_name job.location)}}, {{/if}}{{#if job.location}}<span class="item-place">{{job.location}}</span>{{/if}}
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
            <p class="item-dates">{{#if edu.start_date}}<span>{{formatDate edu.start_date}}</span>{{/if}}{{#if edu.start_date}}{{#if edu.end_date}}<span class="date-to">to</span>{{/if}}{{/if}}{{#if edu.end_date}}<span>{{formatDate edu.end_date}}</span>{{/if}}</p>
            {{/if}}
        </div>
        {{#if (or edu.degree_name edu.field_of_study)}}
        <p class="item-sub">
            {{#if edu.degree_name}}<span class="item-org">{{edu.degree_name}}</span>{{/if}}{{#if (and edu.degree_name edu.field_of_study)}}, {{/if}}{{#if edu.field_of_study}}<span class="item-place">{{edu.field_of_study}}</span>{{/if}}
        </p>
        {{/if}}
        {{#if edu.gpa}}
        <p class="item-quiet"><span class="quiet-label">GPA</span> <span>{{edu.gpa}}</span></p>
        {{/if}}
        {{#if edu.description}}
        <div class="item-description">{{{edu.description}}}</div>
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
    <div class="skill-category">
        <p class="category-title">{{category.category_name}}</p>
        <p class="skill-list">{{#each category.skill_list as |skill|}}<span class="skill-item">{{skill}}</span>{{#unless @last}}, {{/unless}}{{/each}}</p>
    </div>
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
            <p class="item-dates">{{#if proj.start_date}}<span>{{formatDate proj.start_date}}</span>{{/if}}{{#if proj.start_date}}{{#if proj.end_date}}<span class="date-to">to</span>{{/if}}{{/if}}{{#if proj.end_date}}<span>{{formatDate proj.end_date}}</span>{{/if}}</p>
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
        <p class="item-tech">{{#each proj.technologies_used as |tech|}}<span class="tech-item">{{tech}}</span>{{#unless @last}}, {{/unless}}{{/each}}</p>
        {{/if}}
    </article>
    {{/each}}
</section>
`,

  certifications: `
<section class="cv-section certifications-section">
    <h2 class="section-title">{{section_metadata.certifications.title}}</h2>
    {{#each certifications as |cert|}}
    <article class="item certification-item">
        <div class="item-head">
            <h3 class="item-title">{{cert.name}}</h3>
            {{#if (or cert.date_obtained cert.expiration_date)}}
            <p class="item-dates">{{#if cert.date_obtained}}<span>{{formatDate cert.date_obtained}}</span>{{/if}}{{#if cert.date_obtained}}{{#if cert.expiration_date}}<span class="date-to">to</span>{{/if}}{{/if}}{{#if cert.expiration_date}}<span>{{formatDate cert.expiration_date}}</span>{{/if}}</p>
            {{/if}}
        </div>
        {{#if cert.issuing_organization}}
        <p class="item-sub"><span class="item-org">{{cert.issuing_organization}}</span></p>
        {{/if}}
        {{#if cert.credential_id}}
        <p class="item-quiet"><span class="quiet-label">ID</span> <span>{{cert.credential_id}}</span></p>
        {{/if}}
        {{#if cert.credential_url}}
        <p class="item-quiet"><a href="{{cert.credential_url}}">{{cert.credential_url}}</a></p>
        {{/if}}
    </article>
    {{/each}}
</section>
`,

  awards: `
<section class="cv-section awards-section">
    <h2 class="section-title">{{section_metadata.awards.title}}</h2>
    {{#each awards as |award|}}
    <article class="item award-item">
        <div class="item-head">
            <h3 class="item-title">{{award.name}}</h3>
            {{#if award.date_awarded}}
            <p class="item-dates"><span>{{formatDate award.date_awarded}}</span></p>
            {{/if}}
        </div>
        {{#if award.awarding_body}}
        <p class="item-sub"><span class="item-org">{{award.awarding_body}}</span></p>
        {{/if}}
        {{#if award.description}}
        <p class="item-description">{{award.description}}</p>
        {{/if}}
    </article>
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
            <p class="item-dates"><span>{{formatDate pub.publication_date}}</span></p>
            {{/if}}
        </div>
        {{#if pub.publisher_or_conference}}
        <p class="item-sub"><span class="item-org">{{pub.publisher_or_conference}}</span></p>
        {{/if}}
        {{#if pub.url}}
        <p class="item-quiet"><a href="{{pub.url}}">{{pub.url}}</a></p>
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
            <p class="item-dates">{{#if vol.start_date}}<span>{{formatDate vol.start_date}}</span>{{/if}}{{#if vol.start_date}}{{#if vol.end_date}}<span class="date-to">to</span>{{/if}}{{/if}}{{#if vol.end_date}}<span>{{formatDate vol.end_date}}</span>{{/if}}</p>
            {{/if}}
        </div>
        {{#if (or vol.role vol.cause)}}
        <p class="item-sub">
            {{#if vol.role}}<span class="item-org">{{vol.role}}</span>{{/if}}{{#if (and vol.role vol.cause)}}, {{/if}}{{#if vol.cause}}<span class="item-place">{{vol.cause}}</span>{{/if}}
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

  languages: `
<section class="cv-section languages-section">
    <h2 class="section-title">{{section_metadata.languages.title}}</h2>
    <div class="language-list">
        {{#each languages as |lang|}}
        <p class="language-item"><span class="language-name">{{lang.language_name}}</span>{{#if lang.proficiency}} <span class="language-level">{{lang.proficiency}}</span>{{/if}}</p>
        {{/each}}
    </div>
</section>
`,
};

// The header band is page_width by header_height, the size of the "head" picture;
// the name and contact details stay inside header_text_width, which is the flat
// white part of it. The page margins are 0 so the band reaches the page edge; the
// body gets its own side padding, and its top and bottom padding repeat on every
// page (box-decoration-break: clone), which is where the page margins would be.
// The "foot" ribbon sits in the bottom padding of the body, where the content ends.
const globalCss = `
body {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body);
    font-weight: var(--typography-font-weight-body);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-body);
}

/* In the PDF the container sits directly in body; the page colour goes on the canvas too. */
html:has(body > .cv-container) {
    background-color: var(--colors-background-page);
}

html:has(body > .cv-container) .cv-container {
    background: none;
}

.cv-container {
    /* Opt in: the page stretches to the bottom of its last sheet, where the foot is */
    --cv-fill-last-page: 1;
    position: relative;
    box-sizing: border-box;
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
}

/* The 3D pictures. Neither holds text, and neither is under body text. */
.relief-head {
    position: absolute;
    z-index: 0;
    top: 0;
    left: 0;
    width: var(--layout-grid-page-width);
    height: var(--layout-grid-header-height);
    overflow: hidden;
    pointer-events: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

/* The foot sits at the bottom of the container, which reaches the bottom of the last
   page. The body's bottom padding keeps text clear of it on every page. */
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

/* Header: name, role and contact details on the flat white part of the band */
.hero {
    position: relative;
    z-index: 0;
    box-sizing: border-box;
    min-height: var(--layout-grid-header-height);
    padding: var(--layout-grid-header-padding-top) 0 0 var(--layout-grid-side-padding);
}

.hero-text {
    position: relative;
    z-index: 1;
    width: var(--layout-grid-header-text-width);
}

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
    font-weight: var(--typography-font-weight-emphasis);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-accent);
}

.contact-list,
.link-list {
    margin-top: var(--layout-margins-contact-links-top);
    font-size: var(--typography-font-size-contact);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-body);
}

.link-list {
    margin-top: calc(var(--layout-margins-contact-links-top) / 2);
}

.contact-item,
.link-item {
    margin-bottom: var(--layout-spacing-contact-gap);
}

.link-key {
    margin-right: 0.5em;
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-subtle);
}

/* Body: one column. The vertical padding repeats on every printed page. */
.cv-body {
    position: relative;
    z-index: 0;
    box-sizing: border-box;
    padding: var(--layout-grid-body-padding-top) var(--layout-grid-side-padding) var(--layout-grid-body-padding-bottom);
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

.cv-section {
    margin-bottom: var(--layout-spacing-between-sections);
}

.section-title {
    margin-bottom: var(--layout-margins-below-section-title);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-height-compact);
    letter-spacing: var(--typography-letter-spacing-section);
    text-transform: uppercase;
    color: var(--colors-text-headings);
}

.summary-text {
    line-height: var(--typography-line-height-body);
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

.item-dates {
    flex: none;
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
    white-space: nowrap;
    color: var(--colors-text-subtle);
}

.date-to {
    margin: 0 0.4em;
}

.item-sub {
    margin-top: var(--layout-margins-below-item-title);
    font-size: var(--typography-font-size-item-subtitle);
    font-weight: var(--typography-font-weight-emphasis);
    line-height: var(--typography-line-height-compact);
}

.item-org {
    color: var(--colors-text-accent);
}

.item-place {
    font-weight: var(--typography-font-weight-body);
    color: var(--colors-text-subtle);
}

.item-quiet {
    margin-top: var(--layout-margins-item-meta-top);
    font-size: var(--typography-font-size-small);
    line-height: var(--typography-line-height-compact);
    color: var(--colors-text-subtle);
}

.item-links a {
    margin-right: var(--layout-spacing-date-gap);
}

.quiet-label {
    font-weight: var(--typography-font-weight-emphasis);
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

.cv-container .highlights {
    padding-left: var(--layout-padding-list-left);
    list-style: disc;
}

.highlights li {
    margin-bottom: var(--layout-margins-highlight-item-bottom);
}

.highlights li:last-child {
    margin-bottom: 0;
}

.item-tech {
    margin-top: var(--layout-margins-item-meta-top);
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-subtle);
}

/* Skills: the category name on the left, its skills running on beside it */
.skills-summary {
    margin-bottom: var(--layout-margins-skill-category-bottom);
}

.skill-category {
    display: flex;
    align-items: baseline;
    gap: var(--layout-spacing-date-gap);
    margin-bottom: var(--layout-margins-skill-category-bottom);
}

.skill-category:last-child {
    margin-bottom: 0;
}

.category-title {
    flex: none;
    width: var(--layout-spacing-skill-label-width);
    font-size: var(--typography-font-size-body);
    font-weight: var(--typography-font-weight-emphasis);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-headings);
}

.skill-list {
    flex: 1 1 auto;
    min-width: 0;
}

/* Languages */
.language-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--layout-margins-item-meta-top) var(--layout-spacing-between-sections);
}

.language-name {
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
}

.language-level {
    color: var(--colors-text-subtle);
}
`;

const sectionCss = {};

export const reliefData = {
  seed_key: 'relief',
  name: 'Relief',
  description: `An ATS-friendly CV with a sculpted 3D relief. The page is plain white with near-black text in a single column, in the order a parser reads it: name, contact details, summary, experience, education, skills. No rules, separators or icons, just text. The 3D is pale and soft: an embossed seal of rings with folds flowing around it at the right of the header, and low dunes that rise from the bottom edge of the last page. Neither sits behind any text, both are light in grayscale and use little ink. The 3D section of the Design tab sets the relief color, depth, fold size, light direction and height, shadow strength, and which pieces show. Suits any role where the CV has to pass a parser and still be remembered.`,
  styleIds: ['ats', '3d', 'minimal'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  scene_js: sceneJs,

  style_variables: styleVariables,
  is_public: true,
};
