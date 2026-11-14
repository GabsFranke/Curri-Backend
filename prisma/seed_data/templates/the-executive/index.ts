import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// Layout: an ink-blue sidebar (name, contact, skills, languages) beside a wide
// main column. The sidebar colour is a background gradient on .cv-container,
// so it runs down every printed page whatever the sidebar's own height.
const layoutHtml = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>The Executive</title>
</head>
<body>
    <div class="cv-container">
        <aside class="sidebar">
            {{#with about_me}}
            <header class="cv-header">
                <h1 class="cv-name" data-editable data-path="about_me.full_name">{{full_name}}</h1>
                {{#if target_job_title}}
                <h2 class="cv-job-title" data-editable data-path="about_me.target_job_title">{{target_job_title}}</h2>
                {{/if}}
            </header>

            <section class="cv-section contact-info">
                <h3 class="sidebar-title">{{cvText "contact"}}</h3>
                <ul class="contact-list">
                    {{#if email}}
                    <li class="contact-item">
                        <span class="contact-label">Email</span>
                        <span class="contact-value" data-editable data-path="about_me.email">{{email}}</span>
                    </li>
                    {{/if}}
                    {{#if phone}}
                    <li class="contact-item">
                        <span class="contact-label">Phone</span>
                        <span class="contact-value" data-editable data-path="about_me.phone">{{phone}}</span>
                    </li>
                    {{/if}}
                    {{#if address}}
                    <li class="contact-item">
                        <span class="contact-label">Address</span>
                        <span class="contact-value" data-editable data-path="about_me.address">{{address}}</span>
                    </li>
                    {{/if}}
                    {{#each links as |link linkIndex|}}
                    <li class="contact-item" data-deletable-item data-path="about_me.links.{{linkIndex}}">
                        {{#if link.key}}
                        <span class="contact-label" data-editable data-path="about_me.links.{{linkIndex}}.key">{{link.key}}</span>
                        {{/if}}
                        <span class="contact-value" data-editable data-path="about_me.links.{{linkIndex}}.value">{{link.value}}</span>
                    </li>
                    {{/each}}
                </ul>
            </section>
            {{/with}}

            {{#> section "skills"}}{{/section}}

            {{#> section "languages"}}{{/section}}
        </aside>

        <main class="main-content">
            {{#> section "summary"}}{{/section}}

            {{#> section "experience"}}{{/section}}

            {{#> section "education"}}{{/section}}

            {{#> section "projects"}}{{/section}}

            {{#> section "certifications"}}{{/section}}

            {{#> section "awards"}}{{/section}}

            {{#> section "publications"}}{{/section}}

            {{#> section "volunteer_experience"}}{{/section}}
        </main>
    </div>
</body>
</html>
`;

const sections = {
  skills: `
<section class="cv-section skills-section">
    <h3 class="sidebar-title" data-editable data-path="section_metadata.skills.title">{{section_metadata.skills.title}}</h3>
    {{#if skills.summary_text}}
    <p class="skills-summary" data-editable data-path="skills.summary_text">{{{skills.summary_text}}}</p>
    {{/if}}
    {{#each skills.categorized as |category categoryIndex|}}
    <div class="skill-category" data-deletable-item data-path="skills.categorized.{{categoryIndex}}">
        {{#if category.category_name}}
        <h4 class="skill-category-title" data-editable data-path="skills.categorized.{{categoryIndex}}.category_name">{{category.category_name}}</h4>
        {{/if}}
        <ul class="skill-list">
            {{#each category.skill_list as |skill skillIndex|}}
            <li class="skill-item" data-deletable-item data-path="skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}"><span data-editable data-path="skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}">{{skill}}</span></li>
            {{/each}}
        </ul>
    </div>
    {{/each}}
</section>
`,
  languages: `
<section class="cv-section languages-section">
    <h3 class="sidebar-title" data-editable data-path="section_metadata.languages.title">{{section_metadata.languages.title}}</h3>
    <ul class="languages-list">
        {{#each languages as |language languageIndex|}}
        <li class="language-item" data-deletable-item data-path="languages.{{languageIndex}}">
            <span class="language-name" data-editable data-path="languages.{{languageIndex}}.language_name">{{language.language_name}}</span>
            {{#if language.proficiency}}
            <span class="language-proficiency" data-editable data-path="languages.{{languageIndex}}.proficiency">{{language.proficiency}}</span>
            {{/if}}
        </li>
        {{/each}}
    </ul>
</section>
`,
  summary: `
<section class="cv-section summary-section">
    <h2 class="section-title" data-editable data-path="section_metadata.summary.title">{{section_metadata.summary.title}}</h2>
    <div class="summary-text" data-editable data-path="summary">{{{summary}}}</div>
</section>
`,
  experience: `
<section class="cv-section experience-section">
    <h2 class="section-title" data-editable data-path="section_metadata.experience.title">{{section_metadata.experience.title}}</h2>
    {{#each experience as |job experienceIndex|}}
    <div class="experience-item" data-deletable-item data-path="experience.{{experienceIndex}}">
        <div class="item-header">
            <h3 class="item-title job-title" data-editable data-path="experience.{{experienceIndex}}.job_title">{{job.job_title}}</h3>
            <div class="date-range">
                <span data-editable data-path="experience.{{experienceIndex}}.start_date">{{formatDate job.start_date}}</span>{{#if job.start_date}}{{#if job.end_date}} - {{/if}}{{/if}}<span data-editable data-path="experience.{{experienceIndex}}.end_date">{{formatDate job.end_date}}</span>
            </div>
        </div>
        <div class="meta-line company-info">
            <span class="meta-part company-name" data-editable data-path="experience.{{experienceIndex}}.company_name">{{job.company_name}}</span>
            {{#if job.location}}
            <span class="meta-part location" data-editable data-path="experience.{{experienceIndex}}.location">{{job.location}}</span>
            {{/if}}
        </div>
        {{#if job.description}}
        <div class="item-description job-description" data-editable data-path="experience.{{experienceIndex}}.description">{{{job.description}}}</div>
        {{/if}}
        {{#if job.highlights}}
        <ul class="highlights-list">
            {{#each job.highlights as |highlight highlightIndex|}}
            <li class="highlight-item" data-deletable-item data-path="experience.{{experienceIndex}}.highlights.{{highlightIndex}}"><span data-editable data-path="experience.{{experienceIndex}}.highlights.{{highlightIndex}}">{{highlight}}</span></li>
            {{/each}}
        </ul>
        {{/if}}
    </div>
    {{/each}}
</section>
`,
  education: `
<section class="cv-section education-section">
    <h2 class="section-title" data-editable data-path="section_metadata.education.title">{{section_metadata.education.title}}</h2>
    {{#each education as |edu educationIndex|}}
    <div class="education-item" data-deletable-item data-path="education.{{educationIndex}}">
        <div class="item-header">
            <h3 class="item-title degree-name" data-editable data-path="education.{{educationIndex}}.degree_name">{{edu.degree_name}}</h3>
            <div class="date-range">
                <span data-editable data-path="education.{{educationIndex}}.start_date">{{formatDate edu.start_date}}</span>{{#if edu.start_date}}{{#if edu.end_date}} - {{/if}}{{/if}}<span data-editable data-path="education.{{educationIndex}}.end_date">{{formatDate edu.end_date}}</span>
            </div>
        </div>
        <div class="meta-line institution-info">
            <span class="meta-part institution-name" data-editable data-path="education.{{educationIndex}}.institution_name">{{edu.institution_name}}</span>
            {{#if edu.field_of_study}}
            <span class="meta-part field-of-study" data-editable data-path="education.{{educationIndex}}.field_of_study">{{edu.field_of_study}}</span>
            {{/if}}
        </div>
        {{#if edu.gpa}}
        <div class="quiet-line gpa-line">
            <span class="quiet-label">GPA</span> <span data-editable data-path="education.{{educationIndex}}.gpa">{{edu.gpa}}</span>
        </div>
        {{/if}}
        {{#if edu.description}}
        <div class="item-description education-description" data-editable data-path="education.{{educationIndex}}.description">{{{edu.description}}}</div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,
  projects: `
<section class="cv-section projects-section">
    <h2 class="section-title" data-editable data-path="section_metadata.projects.title">{{section_metadata.projects.title}}</h2>
    {{#each projects as |proj projectIndex|}}
    <div class="project-item" data-deletable-item data-path="projects.{{projectIndex}}">
        <div class="item-header">
            <h3 class="item-title project-name" data-editable data-path="projects.{{projectIndex}}.project_name">{{proj.project_name}}</h3>
            {{#if proj.start_date}}
            <div class="date-range">
                <span data-editable data-path="projects.{{projectIndex}}.start_date">{{formatDate proj.start_date}}</span>{{#if proj.end_date}} - <span data-editable data-path="projects.{{projectIndex}}.end_date">{{formatDate proj.end_date}}</span>{{/if}}
            </div>
            {{/if}}
        </div>
        {{#if proj.role}}
        <div class="project-role" data-editable data-path="projects.{{projectIndex}}.role">{{proj.role}}</div>
        {{/if}}
        {{#if proj.project_url}}
        <div class="link-line project-url">
            <a href="{{proj.project_url}}" target="_blank" data-editable data-path="projects.{{projectIndex}}.project_url">{{proj.project_url}}</a>
        </div>
        {{/if}}
        {{#if proj.repository_url}}
        <div class="link-line repository-url">
            <span class="quiet-label">Repository</span> <a href="{{proj.repository_url}}" target="_blank" data-editable data-path="projects.{{projectIndex}}.repository_url">{{proj.repository_url}}</a>
        </div>
        {{/if}}
        {{#if proj.description}}
        <div class="item-description project-description" data-editable data-path="projects.{{projectIndex}}.description">{{{proj.description}}}</div>
        {{/if}}
        {{#if proj.highlights}}
        <ul class="highlights-list">
            {{#each proj.highlights as |highlight highlightIndex|}}
            <li class="highlight-item" data-deletable-item data-path="projects.{{projectIndex}}.highlights.{{highlightIndex}}"><span data-editable data-path="projects.{{projectIndex}}.highlights.{{highlightIndex}}">{{highlight}}</span></li>
            {{/each}}
        </ul>
        {{/if}}
        {{#if proj.technologies_used}}
        <div class="technologies-used">
            <span class="quiet-label">Technologies</span>
            {{#each proj.technologies_used as |tech techIndex|}}
            <span class="tech-tag" data-deletable-item data-path="projects.{{projectIndex}}.technologies_used.{{techIndex}}"><span data-editable data-path="projects.{{projectIndex}}.technologies_used.{{techIndex}}">{{tech}}</span></span>
            {{/each}}
        </div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,
  certifications: `
<section class="cv-section certifications-section">
    <h2 class="section-title" data-editable data-path="section_metadata.certifications.title">{{section_metadata.certifications.title}}</h2>
    {{#each certifications as |cert certIndex|}}
    <div class="certification-item" data-deletable-item data-path="certifications.{{certIndex}}">
        <h3 class="item-title cert-name" data-editable data-path="certifications.{{certIndex}}.name">{{cert.name}}</h3>
        <div class="cert-issuer" data-editable data-path="certifications.{{certIndex}}.issuing_organization">{{cert.issuing_organization}}</div>
        {{#if (or cert.date_obtained cert.expiration_date)}}
        <div class="meta-line">
            {{#if cert.date_obtained}}
            <span class="meta-part cert-date" data-editable data-path="certifications.{{certIndex}}.date_obtained">{{formatDate cert.date_obtained}}</span>
            {{/if}}
            {{#if cert.expiration_date}}
            <span class="meta-part cert-expiry"><span class="quiet-label">Expires</span> <span data-editable data-path="certifications.{{certIndex}}.expiration_date">{{formatDate cert.expiration_date}}</span></span>
            {{/if}}
        </div>
        {{/if}}
        {{#if cert.credential_id}}
        <div class="quiet-line">
            <span class="quiet-label">ID</span> <span data-editable data-path="certifications.{{certIndex}}.credential_id">{{cert.credential_id}}</span>
        </div>
        {{/if}}
        {{#if cert.credential_url}}
        <div class="quiet-line">
            <a href="{{cert.credential_url}}" target="_blank" data-editable data-path="certifications.{{certIndex}}.credential_url">{{cert.credential_url}}</a>
        </div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,
  awards: `
<section class="cv-section awards-section">
    <h2 class="section-title" data-editable data-path="section_metadata.awards.title">{{section_metadata.awards.title}}</h2>
    {{#each awards as |award awardIndex|}}
    <div class="award-item" data-deletable-item data-path="awards.{{awardIndex}}">
        <h3 class="item-title award-name" data-editable data-path="awards.{{awardIndex}}.name">{{award.name}}</h3>
        <div class="award-body" data-editable data-path="awards.{{awardIndex}}.awarding_body">{{award.awarding_body}}</div>
        {{#if award.date_awarded}}
        <div class="meta-line">
            <span class="meta-part award-date" data-editable data-path="awards.{{awardIndex}}.date_awarded">{{formatDate award.date_awarded}}</span>
        </div>
        {{/if}}
        {{#if award.description}}
        <div class="quiet-line award-description" data-editable data-path="awards.{{awardIndex}}.description">{{{award.description}}}</div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,
  publications: `
<section class="cv-section publications-section">
    <h2 class="section-title" data-editable data-path="section_metadata.publications.title">{{section_metadata.publications.title}}</h2>
    {{#each publications as |pub pubIndex|}}
    <div class="publication-item" data-deletable-item data-path="publications.{{pubIndex}}">
        <h3 class="item-title pub-title" data-editable data-path="publications.{{pubIndex}}.title">{{pub.title}}</h3>
        <div class="meta-line">
            <span class="meta-part publisher" data-editable data-path="publications.{{pubIndex}}.publisher_or_conference">{{pub.publisher_or_conference}}</span>
            {{#if pub.publication_date}}
            <span class="meta-part pub-date" data-editable data-path="publications.{{pubIndex}}.publication_date">{{formatDate pub.publication_date}}</span>
            {{/if}}
        </div>
        {{#if pub.url}}
        <div class="link-line">
            <a href="{{pub.url}}" target="_blank" data-editable data-path="publications.{{pubIndex}}.url">{{pub.url}}</a>
        </div>
        {{/if}}
        {{#if pub.description}}
        <div class="item-description pub-description" data-editable data-path="publications.{{pubIndex}}.description">{{{pub.description}}}</div>
        {{/if}}
    </div>
    {{/each}}
</section>
`,
  volunteer_experience: `
<section class="cv-section volunteer-section">
    <h2 class="section-title" data-editable data-path="section_metadata.volunteer_experience.title">{{section_metadata.volunteer_experience.title}}</h2>
    {{#each volunteer_experience as |vol volIndex|}}
    <div class="volunteer-item" data-deletable-item data-path="volunteer_experience.{{volIndex}}">
        <div class="item-header">
            <h3 class="item-title vol-role" data-editable data-path="volunteer_experience.{{volIndex}}.role">{{vol.role}}</h3>
            {{#if vol.start_date}}
            <div class="date-range">
                <span data-editable data-path="volunteer_experience.{{volIndex}}.start_date">{{formatDate vol.start_date}}</span>{{#if vol.end_date}} - <span data-editable data-path="volunteer_experience.{{volIndex}}.end_date">{{formatDate vol.end_date}}</span>{{/if}}
            </div>
            {{/if}}
        </div>
        <div class="meta-line">
            <span class="meta-part vol-org" data-editable data-path="volunteer_experience.{{volIndex}}.organization_name">{{vol.organization_name}}</span>
            {{#if vol.cause}}
            <span class="meta-part vol-cause" data-editable data-path="volunteer_experience.{{volIndex}}.cause">{{vol.cause}}</span>
            {{/if}}
        </div>
        {{#if vol.description}}
        <div class="item-description volunteer-description" data-editable data-path="volunteer_experience.{{volIndex}}.description">{{{vol.description}}}</div>
        {{/if}}
        {{#if vol.highlights}}
        <ul class="highlights-list">
            {{#each vol.highlights as |highlight highlightIndex|}}
            <li class="highlight-item" data-deletable-item data-path="volunteer_experience.{{volIndex}}.highlights.{{highlightIndex}}"><span data-editable data-path="volunteer_experience.{{volIndex}}.highlights.{{highlightIndex}}">{{highlight}}</span></li>
            {{/each}}
        </ul>
        {{/if}}
    </div>
    {{/each}}
</section>
`,
};

// Global CSS. Every colour and size is a style variable. The sidebar colour and
// the brass edge line are one gradient on .cv-container, so they continue on
// every page. Page margins stay at 0 for full bleed; the columns carry their
// own padding, repeated on each printed page by box-decoration-break.
const globalCss = `
body {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-body);
}

/* In the PDF the container sits directly in body. Painting the same stripe on the
   page canvas keeps the sidebar colour going to the foot of the last page too. */
html:has(body > .cv-container) {
    background-color: var(--colors-background-main);
    background-size: 100% 96px;
    background-image: linear-gradient(
    to right,
    var(--colors-background-sidebar) var(--layout-sizing-sidebar-width),
    var(--colors-theme-accent) var(--layout-sizing-sidebar-width),
    var(--colors-theme-accent) calc(var(--layout-sizing-sidebar-width) + var(--layout-sizing-edge-width)),
    var(--colors-background-main) calc(var(--layout-sizing-sidebar-width) + var(--layout-sizing-edge-width))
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
    background-color: var(--colors-background-main);
    background-image: linear-gradient(
        to right,
        var(--colors-background-sidebar) var(--layout-sizing-sidebar-width),
        var(--colors-theme-accent) var(--layout-sizing-sidebar-width),
        var(--colors-theme-accent) calc(var(--layout-sizing-sidebar-width) + var(--layout-sizing-edge-width)),
        var(--colors-background-main) calc(var(--layout-sizing-sidebar-width) + var(--layout-sizing-edge-width))
    );
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

.sidebar {
    box-sizing: border-box;
    flex: none;
    width: var(--layout-sizing-sidebar-width);
    padding: var(--layout-padding-sidebar-top) var(--layout-padding-sidebar) var(--layout-padding-sidebar-bottom);
    color: var(--colors-text-sidebar);
    font-size: var(--typography-font-size-sidebar-body);
    overflow-wrap: anywhere;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

.main-content {
    box-sizing: border-box;
    width: calc(100% - var(--layout-sizing-sidebar-width) - var(--layout-sizing-edge-width));
    margin-left: var(--layout-sizing-edge-width);
    padding: var(--layout-padding-main-top) var(--layout-padding-container) var(--layout-padding-main-bottom) var(--layout-padding-main-left);
    overflow-wrap: anywhere;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
}

.cv-section {
    margin-bottom: var(--layout-margins-section-bottom);
}

/* Sidebar header */

.cv-header {
    margin-bottom: var(--layout-margins-sidebar-section);
    padding-bottom: var(--layout-padding-header-bottom);
    background-image: linear-gradient(var(--colors-theme-accent), var(--colors-theme-accent));
    background-repeat: no-repeat;
    background-position: left bottom;
    background-size: var(--layout-sizing-accent-bar-width) var(--layout-sizing-accent-bar-height);
}

.cv-name {
    margin-block: 0;
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-h1);
    font-weight: var(--typography-font-weight-bold);
    line-height: var(--typography-line-height-headings);
    color: var(--colors-text-sidebar);
}

.cv-job-title {
    margin-block: var(--layout-margins-below-page-title) 0;
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-label);
    letter-spacing: var(--typography-letter-spacing-caps);
    text-transform: uppercase;
    line-height: var(--typography-line-height-body);
    color: var(--colors-theme-accent);
}

/* Sidebar sections */

.sidebar .cv-section {
    margin-bottom: var(--layout-margins-sidebar-section);
}

.sidebar-title {
    margin-block: 0 var(--layout-margins-below-sidebar-title);
    padding-bottom: var(--layout-margins-small-gap);
    border-bottom: 1px solid var(--colors-theme-sidebar-divider);
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-label);
    letter-spacing: var(--typography-letter-spacing-caps);
    text-transform: uppercase;
    line-height: var(--typography-line-height-body);
    color: var(--colors-theme-accent);
    break-after: avoid;
}

.contact-list,
.languages-list,
.skill-list {
    margin-block: 0;
    padding-inline-start: 0;
    list-style: none;
}

.contact-item {
    margin-bottom: var(--layout-margins-list-item);
    line-height: var(--typography-line-height-body);
}

.contact-label {
    display: block;
    margin-bottom: var(--layout-margins-label-gap);
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-label);
    letter-spacing: var(--typography-letter-spacing-caps);
    text-transform: uppercase;
    color: var(--colors-text-sidebar-subtle);
}

.contact-value {
    display: block;
    color: var(--colors-text-sidebar);
}

/* Main column titles */

.section-title {
    margin-block: 0 var(--layout-margins-below-section-title);
    padding-bottom: var(--layout-padding-section-title-bottom);
    border-bottom: 1px solid var(--colors-theme-divider);
    background-image: linear-gradient(var(--colors-theme-accent), var(--colors-theme-accent));
    background-repeat: no-repeat;
    background-origin: border-box;
    background-position: left bottom;
    background-size: var(--layout-sizing-accent-bar-width) var(--layout-sizing-accent-bar-height);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-h2);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-height-headings);
    color: var(--colors-text-headings);
    break-after: avoid;
}

/* Items */

.item-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    column-gap: var(--layout-margins-column-gap);
}

.item-title {
    margin-block: 0 var(--layout-margins-below-item-title);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-h3);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-height-headings);
    color: var(--colors-text-headings);
}

.date-range {
    flex: none;
    font-size: var(--typography-font-size-small);
    font-weight: var(--typography-font-weight-label);
    color: var(--colors-theme-accent-text);
    white-space: nowrap;
}

.meta-line {
    color: var(--colors-text-subtle);
}

.meta-part:not(:last-child)::after {
    content: "\\00B7";
    margin-inline: var(--layout-margins-small-gap);
    font-weight: var(--typography-font-weight-bold);
    color: var(--colors-theme-accent);
}

.company-name,
.institution-name,
.vol-org,
.cert-issuer,
.award-body,
.publisher {
    font-weight: var(--typography-font-weight-bold);
    color: var(--colors-theme-primary);
}

.cert-issuer,
.award-body {
    margin-top: var(--layout-margins-label-gap);
}

.quiet-line,
.link-line {
    margin-top: var(--layout-margins-label-gap);
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-subtle);
}

.quiet-label {
    font-size: var(--typography-font-size-label);
    font-weight: var(--typography-font-weight-label);
    letter-spacing: var(--typography-letter-spacing-caps);
    text-transform: uppercase;
    color: var(--colors-text-subtle);
}

.link-line a,
.quiet-line a {
    color: var(--colors-theme-accent-text);
    text-decoration: underline;
}

.item-description {
    margin-top: var(--layout-margins-above-details);
}

.item-description p {
    margin-block: 0 var(--layout-margins-small-gap);
}

.highlights-list {
    margin-block: var(--layout-margins-above-details) 0;
    padding-inline-start: var(--layout-padding-highlights-list);
    list-style-type: square;
}

.highlight-item {
    margin-bottom: var(--layout-margins-highlight-item);
}

.highlight-item::marker {
    color: var(--colors-theme-accent);
}

.experience-item,
.education-item,
.project-item,
.certification-item,
.award-item,
.publication-item,
.volunteer-item {
    margin-bottom: var(--layout-margins-item-vertical);
}

.cv-section > :last-child {
    margin-bottom: 0;
}
`;

const sectionCss = {
  skills: `
.skills-summary {
    margin-block: 0 var(--layout-margins-skill-category);
    color: var(--colors-text-sidebar-subtle);
}

.skill-category {
    margin-bottom: var(--layout-margins-skill-category);
}

.skill-category-title {
    margin-block: 0 var(--layout-margins-label-gap);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-sidebar-category);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-height-headings);
    color: var(--colors-text-sidebar);
}

.skill-item {
    display: inline;
    color: var(--colors-text-sidebar-subtle);
}

.skill-item:not(:last-child)::after {
    content: "\\00B7";
    margin-inline: var(--layout-margins-small-gap);
    font-weight: var(--typography-font-weight-bold);
    color: var(--colors-theme-accent);
}
`,
  languages: `
.language-item {
    margin-bottom: var(--layout-margins-list-item);
}

.language-name {
    display: block;
    font-weight: var(--typography-font-weight-label);
    color: var(--colors-text-sidebar);
}

.language-proficiency {
    display: block;
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-sidebar-subtle);
}
`,
  summary: `
.summary-text {
    padding-left: var(--layout-padding-summary-left);
    border-left: var(--layout-sizing-accent-bar-height) solid var(--colors-theme-accent);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-summary);
    font-weight: var(--typography-font-weight-summary);
    line-height: var(--typography-line-height-body);
    color: var(--colors-theme-primary);
}

.summary-text p {
    margin-block: 0 var(--layout-margins-small-gap);
}
`,
  projects: `
.project-role {
    font-style: italic;
    color: var(--colors-text-subtle);
}

.technologies-used {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--layout-margins-small-gap);
    margin-top: var(--layout-margins-above-details);
}

.tech-tag {
    padding: var(--layout-padding-tag-vertical) var(--layout-padding-tag-horizontal);
    border: 1px solid var(--colors-theme-divider);
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-body);
}
`,
  certifications: `
.certifications-section,
.awards-section {
    display: grid;
    grid-template-columns: 1fr 1fr;
    column-gap: var(--layout-margins-column-gap);
}

.certifications-section .section-title,
.awards-section .section-title {
    grid-column: 1 / -1;
}
`,
  awards: `
.award-description {
    margin-top: var(--layout-margins-small-gap);
}
`,
};

export const the_executiveData = {
  seed_key: 'the-executive',
  name: 'The Executive',
  description: `A sophisticated template that balances corporate professionalism with creative flair.`,
  styleIds: ['creative', 'corporate'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,

  style_variables: styleVariables,
  // The persona its previews show: corporate professionalism for senior leaders, so a chief financial officer
  sample_persona: { persona: 'mei-lin-wong' },
  is_public: true,
};
