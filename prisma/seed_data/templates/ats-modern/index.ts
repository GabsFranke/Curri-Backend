import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// Single column, parser-safe reading order. Header, then the sections in order.
const layoutHtml = `
<div class="cv-container">
    <header class="cv-header">
        {{#with about_me}}
            <h1 class="cv-name" data-editable data-path="about_me.full_name">{{full_name}}</h1>
            {{#if target_job_title}}
                <h2 class="cv-job-title" data-editable data-path="about_me.target_job_title">{{target_job_title}}</h2>
            {{/if}}
            <div class="contact-info">
                {{#if email}}
                    <div class="contact-item" data-editable data-path="about_me.email">{{email}}</div>
                {{/if}}
                {{#if phone}}
                    <div class="contact-item" data-editable data-path="about_me.phone">{{phone}}</div>
                {{/if}}
                {{#if address}}
                    <div class="contact-item" data-editable data-path="about_me.address">{{address}}</div>
                {{/if}}
            </div>
            {{#if links}}
                <div class="link-info">
                    {{#each links}}
                        <div class="link-item" data-deletable-item data-path="about_me.links.{{@index}}">{{#if key}}<span class="link-key" data-editable data-path="about_me.links.{{@index}}.key">{{key}}</span>{{/if}}<span class="link-value" data-editable data-path="about_me.links.{{@index}}.value">{{value}}</span></div>
                    {{/each}}
                </div>
            {{/if}}
        {{/with}}
    </header>

    <main class="cv-main">
        {{#> section "summary"}}{{/section}}

        {{#> section "experience"}}{{/section}}

        {{#> section "education"}}{{/section}}

        {{#> section "projects"}}{{/section}}

        {{#> section "skills"}}{{/section}}

        {{#> section "certifications"}}{{/section}}

        {{#> section "awards"}}{{/section}}

        {{#> section "publications"}}{{/section}}

        {{#> section "volunteer_experience"}}{{/section}}

        {{#> section "languages"}}{{/section}}
    </main>
</div>
`;

const sections = {
  summary: `
<section class="cv-section summary-section">
    <h3 class="section-title" data-editable data-path="section_metadata.summary.title">{{section_metadata.summary.title}}</h3>
    <div class="section-content summary-text" data-editable data-path="summary">{{{summary}}}</div>
</section>
`,

  experience: `
<section class="cv-section experience-section">
    <h3 class="section-title" data-editable data-path="section_metadata.experience.title">{{section_metadata.experience.title}}</h3>
    <div class="section-content">
        {{#each experience as |job jobIndex|}}
            <div class="experience-item" data-deletable-item data-path="experience.{{jobIndex}}">
                <div class="item-head">
                    <h4 class="item-title" data-editable data-path="experience.{{jobIndex}}.job_title">{{job.job_title}}</h4>
                    {{#if job.start_date}}
                        <div class="item-date-range"><span data-editable data-path="experience.{{jobIndex}}.start_date">{{formatDate job.start_date}}</span> - <span data-editable data-path="experience.{{jobIndex}}.end_date">{{formatDate job.end_date}}</span></div>
                    {{/if}}
                </div>
                <div class="item-subtitle">
                    <span class="item-org" data-editable data-path="experience.{{jobIndex}}.company_name">{{job.company_name}}</span>
                    {{#if job.location}}
                        <span class="meta-sep"> &middot; </span>
                        <span class="item-place" data-editable data-path="experience.{{jobIndex}}.location">{{job.location}}</span>
                    {{/if}}
                </div>
                {{#if job.description}}
                    <div class="item-description" data-editable data-path="experience.{{jobIndex}}.description">{{{job.description}}}</div>
                {{/if}}
                {{#if job.highlights}}
                    <ul class="highlights-list">
                        {{#each job.highlights as |highlight highlightIndex|}}
                            <li class="highlight-item" data-editable data-deletable-item data-path="experience.{{jobIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>
                        {{/each}}
                    </ul>
                {{/if}}
            </div>
        {{/each}}
    </div>
</section>
`,

  education: `
<section class="cv-section education-section">
    <h3 class="section-title" data-editable data-path="section_metadata.education.title">{{section_metadata.education.title}}</h3>
    <div class="section-content">
        {{#each education as |edu eduIndex|}}
            <div class="education-item" data-deletable-item data-path="education.{{eduIndex}}">
                <div class="item-head">
                    <h4 class="item-title" data-editable data-path="education.{{eduIndex}}.institution_name">{{edu.institution_name}}</h4>
                    {{#if edu.start_date}}
                        <div class="item-date-range"><span data-editable data-path="education.{{eduIndex}}.start_date">{{formatDate edu.start_date}}</span>{{#if edu.end_date}} - <span data-editable data-path="education.{{eduIndex}}.end_date">{{formatDate edu.end_date}}</span>{{/if}}</div>
                    {{else}}
                        {{#if edu.end_date}}
                            <div class="item-date-range"><span data-editable data-path="education.{{eduIndex}}.end_date">{{formatDate edu.end_date}}</span></div>
                        {{/if}}
                    {{/if}}
                </div>
                <div class="item-subtitle">
                    <span class="item-org" data-editable data-path="education.{{eduIndex}}.degree_name">{{edu.degree_name}}</span>
                    {{#if edu.field_of_study}}
                        <span class="meta-sep"> &middot; </span>
                        <span data-editable data-path="education.{{eduIndex}}.field_of_study">{{edu.field_of_study}}</span>
                    {{/if}}
                </div>
                {{#if edu.gpa}}
                    <div class="item-meta"><span class="meta-label">GPA</span> <span data-editable data-path="education.{{eduIndex}}.gpa">{{edu.gpa}}</span></div>
                {{/if}}
                {{#if edu.description}}
                    <div class="item-description" data-editable data-path="education.{{eduIndex}}.description">{{{edu.description}}}</div>
                {{/if}}
            </div>
        {{/each}}
    </div>
</section>
`,

  projects: `
<section class="cv-section projects-section">
    <h3 class="section-title" data-editable data-path="section_metadata.projects.title">{{section_metadata.projects.title}}</h3>
    <div class="section-content">
        {{#each projects as |proj projIndex|}}
            <div class="project-item" data-deletable-item data-path="projects.{{projIndex}}">
                <div class="item-head">
                    <h4 class="item-title" data-editable data-path="projects.{{projIndex}}.project_name">{{proj.project_name}}</h4>
                    {{#if proj.start_date}}
                        <div class="item-date-range"><span data-editable data-path="projects.{{projIndex}}.start_date">{{formatDate proj.start_date}}</span>{{#if proj.end_date}} - <span data-editable data-path="projects.{{projIndex}}.end_date">{{formatDate proj.end_date}}</span>{{/if}}</div>
                    {{/if}}
                </div>
                {{#if proj.role}}
                    <div class="item-subtitle"><span class="item-org" data-editable data-path="projects.{{projIndex}}.role">{{proj.role}}</span></div>
                {{/if}}
                {{#if proj.project_url}}
                    <div class="item-meta project-url"><a href="{{proj.project_url}}" target="_blank" data-editable data-path="projects.{{projIndex}}.project_url">{{proj.project_url}}</a></div>
                {{/if}}
                {{#if proj.repository_url}}
                    <div class="item-meta repository-url"><span class="meta-label">Repository</span> <a href="{{proj.repository_url}}" target="_blank" data-editable data-path="projects.{{projIndex}}.repository_url">{{proj.repository_url}}</a></div>
                {{/if}}
                {{#if proj.description}}
                    <div class="item-description" data-editable data-path="projects.{{projIndex}}.description">{{{proj.description}}}</div>
                {{/if}}
                {{#if proj.highlights}}
                    <ul class="highlights-list">
                        {{#each proj.highlights as |highlight highlightIndex|}}
                            <li class="highlight-item" data-editable data-deletable-item data-path="projects.{{projIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>
                        {{/each}}
                    </ul>
                {{/if}}
                {{#if proj.technologies_used}}
                    <div class="item-meta tech-list"><span class="meta-label">Technologies</span> {{#each proj.technologies_used as |tech techIndex|}}<span class="tech-item" data-editable data-deletable-item data-path="projects.{{projIndex}}.technologies_used.{{techIndex}}">{{tech}}</span>{{#unless @last}}<span class="meta-sep"> &middot; </span>{{/unless}}{{/each}}</div>
                {{/if}}
            </div>
        {{/each}}
    </div>
</section>
`,

  skills: `
<section class="cv-section skills-section">
    <h3 class="section-title" data-editable data-path="section_metadata.skills.title">{{section_metadata.skills.title}}</h3>
    <div class="section-content">
        {{#if skills.summary_text}}
            <div class="skills-summary" data-editable data-path="skills.summary_text">{{skills.summary_text}}</div>
        {{/if}}
        {{#each skills.categorized as |category catIndex|}}
            <div class="skill-category" data-deletable-item data-path="skills.categorized.{{catIndex}}">
                <h4 class="category-title" data-editable data-path="skills.categorized.{{catIndex}}.category_name">{{category.category_name}}</h4>
                <div class="skill-list">{{#each category.skill_list as |skill skillIndex|}}<span class="skill-item" data-editable data-deletable-item data-path="skills.categorized.{{catIndex}}.skill_list.{{skillIndex}}">{{skill}}</span>{{#unless @last}}<span class="meta-sep"> &middot; </span>{{/unless}}{{/each}}</div>
            </div>
        {{/each}}
    </div>
</section>
`,

  certifications: `
<section class="cv-section certifications-section">
    <h3 class="section-title" data-editable data-path="section_metadata.certifications.title">{{section_metadata.certifications.title}}</h3>
    <div class="section-content">
        {{#each certifications as |cert certIndex|}}
            <div class="certification-item" data-deletable-item data-path="certifications.{{certIndex}}">
                <div class="item-head">
                    <h4 class="item-title" data-editable data-path="certifications.{{certIndex}}.name">{{cert.name}}</h4>
                    {{#if cert.date_obtained}}
                        <div class="item-date-range"><span data-editable data-path="certifications.{{certIndex}}.date_obtained">{{formatDate cert.date_obtained}}</span></div>
                    {{/if}}
                </div>
                <div class="item-subtitle"><span class="item-org" data-editable data-path="certifications.{{certIndex}}.issuing_organization">{{cert.issuing_organization}}</span></div>
                {{#if cert.expiration_date}}
                    <div class="item-meta"><span class="meta-label">Expires</span> <span data-editable data-path="certifications.{{certIndex}}.expiration_date">{{formatDate cert.expiration_date}}</span></div>
                {{/if}}
                {{#if cert.credential_id}}
                    <div class="item-meta"><span class="meta-label">Credential ID</span> <span data-editable data-path="certifications.{{certIndex}}.credential_id">{{cert.credential_id}}</span></div>
                {{/if}}
                {{#if cert.credential_url}}
                    <div class="item-meta"><a href="{{cert.credential_url}}" target="_blank" data-editable data-path="certifications.{{certIndex}}.credential_url">{{cert.credential_url}}</a></div>
                {{/if}}
            </div>
        {{/each}}
    </div>
</section>
`,

  awards: `
<section class="cv-section awards-section">
    <h3 class="section-title" data-editable data-path="section_metadata.awards.title">{{section_metadata.awards.title}}</h3>
    <div class="section-content">
        {{#each awards as |award awardIndex|}}
            <div class="award-item" data-deletable-item data-path="awards.{{awardIndex}}">
                <div class="item-head">
                    <h4 class="item-title" data-editable data-path="awards.{{awardIndex}}.name">{{award.name}}</h4>
                    {{#if award.date_awarded}}
                        <div class="item-date-range"><span data-editable data-path="awards.{{awardIndex}}.date_awarded">{{formatDate award.date_awarded}}</span></div>
                    {{/if}}
                </div>
                <div class="item-subtitle"><span class="item-org" data-editable data-path="awards.{{awardIndex}}.awarding_body">{{award.awarding_body}}</span></div>
                {{#if award.description}}
                    <div class="item-meta item-note" data-editable data-path="awards.{{awardIndex}}.description">{{award.description}}</div>
                {{/if}}
            </div>
        {{/each}}
    </div>
</section>
`,

  publications: `
<section class="cv-section publications-section">
    <h3 class="section-title" data-editable data-path="section_metadata.publications.title">{{section_metadata.publications.title}}</h3>
    <div class="section-content">
        {{#each publications as |pub pubIndex|}}
            <div class="publication-item" data-deletable-item data-path="publications.{{pubIndex}}">
                <div class="item-head">
                    <h4 class="item-title" data-editable data-path="publications.{{pubIndex}}.title">{{pub.title}}</h4>
                    {{#if pub.publication_date}}
                        <div class="item-date-range"><span data-editable data-path="publications.{{pubIndex}}.publication_date">{{formatDate pub.publication_date}}</span></div>
                    {{/if}}
                </div>
                <div class="item-subtitle"><span class="item-org" data-editable data-path="publications.{{pubIndex}}.publisher_or_conference">{{pub.publisher_or_conference}}</span></div>
                {{#if pub.url}}
                    <div class="item-meta"><a href="{{pub.url}}" target="_blank" data-editable data-path="publications.{{pubIndex}}.url">{{pub.url}}</a></div>
                {{/if}}
                {{#if pub.description}}
                    <div class="item-meta item-note" data-editable data-path="publications.{{pubIndex}}.description">{{pub.description}}</div>
                {{/if}}
            </div>
        {{/each}}
    </div>
</section>
`,

  volunteer_experience: `
<section class="cv-section volunteer-section">
    <h3 class="section-title" data-editable data-path="section_metadata.volunteer_experience.title">{{section_metadata.volunteer_experience.title}}</h3>
    <div class="section-content">
        {{#each volunteer_experience as |vol volIndex|}}
            <div class="volunteer-item" data-deletable-item data-path="volunteer_experience.{{volIndex}}">
                <div class="item-head">
                    <h4 class="item-title" data-editable data-path="volunteer_experience.{{volIndex}}.organization_name">{{vol.organization_name}}</h4>
                    {{#if vol.start_date}}
                        <div class="item-date-range"><span data-editable data-path="volunteer_experience.{{volIndex}}.start_date">{{formatDate vol.start_date}}</span>{{#if vol.end_date}} - <span data-editable data-path="volunteer_experience.{{volIndex}}.end_date">{{formatDate vol.end_date}}</span>{{/if}}</div>
                    {{/if}}
                </div>
                <div class="item-subtitle">
                    <span class="item-org" data-editable data-path="volunteer_experience.{{volIndex}}.role">{{vol.role}}</span>
                    {{#if vol.cause}}
                        <span class="meta-sep"> &middot; </span>
                        <span data-editable data-path="volunteer_experience.{{volIndex}}.cause">{{vol.cause}}</span>
                    {{/if}}
                </div>
                {{#if vol.description}}
                    <div class="item-description" data-editable data-path="volunteer_experience.{{volIndex}}.description">{{{vol.description}}}</div>
                {{/if}}
                {{#if vol.highlights}}
                    <ul class="highlights-list">
                        {{#each vol.highlights as |highlight highlightIndex|}}
                            <li class="highlight-item" data-editable data-deletable-item data-path="volunteer_experience.{{volIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>
                        {{/each}}
                    </ul>
                {{/if}}
            </div>
        {{/each}}
    </div>
</section>
`,

  languages: `
<section class="cv-section languages-section">
    <h3 class="section-title" data-editable data-path="section_metadata.languages.title">{{section_metadata.languages.title}}</h3>
    <div class="section-content languages-grid">
        {{#each languages as |lang langIndex|}}
            <div class="language-item" data-deletable-item data-path="languages.{{langIndex}}">
                <span class="language-name" data-editable data-path="languages.{{langIndex}}.language_name">{{lang.language_name}}</span>
                {{#if lang.proficiency}}
                    <span class="meta-sep"> &middot; </span>
                    <span class="language-proficiency" data-editable data-path="languages.{{langIndex}}.proficiency">{{lang.proficiency}}</span>
                {{/if}}
            </div>
        {{/each}}
    </div>
</section>
`,
};

const globalCss = `
body {
    background-color: var(--colors-background-page);
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body);
    font-weight: var(--typography-font-weight-body);
    color: var(--colors-text-body);
    line-height: var(--typography-line-spacing-paragraph);
}

.cv-container {
    background-color: var(--colors-background-page);
}

/* Header: left aligned, large name, accent only on the job title */
.cv-header {
    padding-bottom: var(--layout-padding-header-bottom);
    margin-bottom: var(--layout-spacing-between-sections);
    border-bottom: 1px solid var(--colors-theme-divider);
}

.cv-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-text-headings);
    letter-spacing: -0.02em;
    margin: 0 0 var(--layout-margins-below-heading);
    line-height: var(--typography-line-spacing-headings);
}

.cv-job-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-job-title);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-theme-accent);
    margin: 0 0 var(--layout-padding-header-bottom);
    line-height: var(--typography-line-spacing-headings);
}

.contact-info,
.link-info {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--layout-spacing-contact-info-gap);
    row-gap: var(--layout-spacing-contact-row-gap);
    color: var(--colors-text-body);
}

.link-info {
    margin-top: var(--layout-spacing-contact-row-gap);
}

.link-key {
    font-size: var(--typography-font-size-small);
    font-weight: var(--typography-font-weight-emphasis);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--colors-text-subtle);
    margin-right: var(--layout-margins-below-heading);
}

/* Sections */
.cv-section {
    margin-bottom: var(--layout-spacing-between-sections);
}

.section-title {
    display: flex;
    align-items: center;
    column-gap: var(--layout-spacing-title-rule-gap);
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-headings);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--colors-theme-accent);
    margin: 0 0 var(--layout-margins-below-section-title);
    line-height: var(--typography-line-spacing-headings);
    break-after: avoid;
}

.section-title::after {
    content: "";
    flex: auto;
    border-top: 1px solid var(--colors-theme-divider);
}

/* Items */
.item-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    column-gap: var(--layout-spacing-date-gap);
    break-after: avoid;
}

.item-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-item-title);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-text-headings);
    line-height: var(--typography-line-spacing-headings);
    margin: 0 0 var(--layout-margins-below-item-title);
}

.item-date-range {
    flex: none;
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-subtle);
    white-space: nowrap;
    text-align: right;
}

.item-subtitle {
    font-size: var(--typography-font-size-item-subtitle);
    color: var(--colors-text-subtle);
    margin-bottom: var(--layout-margins-below-item-title);
}

.item-org {
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-body);
}

.meta-sep {
    color: var(--colors-text-subtle);
}

.item-meta {
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-subtle);
    margin-top: var(--layout-margins-item-meta-top);
    overflow-wrap: anywhere;
}

.item-meta a {
    color: var(--colors-text-subtle);
    text-decoration: underline;
}

.tech-list {
    margin-top: var(--layout-margins-item-description-top);
}

.meta-label {
    font-weight: var(--typography-font-weight-emphasis);
    letter-spacing: 0.04em;
    text-transform: uppercase;
}

.item-description {
    margin-top: var(--layout-margins-item-description-top);
}

.highlights-list {
    margin: var(--layout-margins-item-description-top) 0 0;
    padding-left: var(--layout-padding-highlights-list-left);
    list-style: disc;
}

.highlight-item {
    margin-bottom: var(--layout-margins-highlight-item-bottom);
}

.highlight-item::marker {
    color: var(--colors-theme-accent);
}

/* Summary reads as a lead paragraph */
.summary-text {
    color: var(--colors-text-headings);
}

/* Skills: compact inline groups, label then values */
.skills-summary {
    margin-bottom: var(--layout-margins-skill-category-bottom);
    color: var(--colors-text-subtle);
}

.skill-category {
    display: grid;
    grid-template-columns: var(--layout-spacing-skill-label-width) 1fr;
    column-gap: var(--layout-spacing-contact-info-gap);
    align-items: baseline;
    margin-bottom: var(--layout-margins-skill-category-bottom);
}

.category-title {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin: 0;
}

.skill-list {
    color: var(--colors-text-body);
}

/* Languages in two columns */
.languages-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    column-gap: var(--layout-margins-language-item-right);
    row-gap: var(--layout-margins-highlight-item-bottom);
}

.language-name {
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
}

.language-proficiency {
    color: var(--colors-text-subtle);
}
`;

const sectionCss = {
  experience: `
.experience-item,
.education-item,
.project-item,
.certification-item,
.award-item,
.publication-item,
.volunteer-item {
    margin-bottom: var(--layout-margins-between-items);
}
`,
};

export const ats_modernData = {
  seed_key: 'ats-modern',
  name: 'ATS Modern',
  description: `A clean, modern template optimized for Applicant Tracking Systems (ATS), ensuring readability for both humans and machines.`,
  styleIds: ['modern', 'ats'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,

  style_variables: styleVariables,
  is_public: true,
};
