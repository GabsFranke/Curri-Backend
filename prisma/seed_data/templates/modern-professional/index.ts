import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// Layout: a large light name, then contact details on the content column of
// the grid. Every section below sits on the same two-part grid.
const layoutHtml = `
<div class="cv-container">
  <header class="cv-header">
    {{#with about_me}}
      <h1 class="applicant-name" data-editable data-path="about_me.full_name">{{full_name}}</h1>
      {{#if target_job_title}}
        <h2 class="job-title" data-editable data-path="about_me.target_job_title">{{target_job_title}}</h2>
      {{/if}}
      <div class="contact-info">
        <div class="contact-primary">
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
          <div class="contact-links">
            {{#each links as |link linkIndex|}}
              <div class="link-item" data-deletable-item data-path="about_me.links.{{linkIndex}}">
                {{#if link.key}}
                  <span class="link-key" data-editable data-path="about_me.links.{{linkIndex}}.key">{{link.key}}</span>
                {{/if}}
                <a href="{{link.value}}" target="_blank" rel="noopener noreferrer" class="contact-item" data-editable data-path="about_me.links.{{linkIndex}}.value">{{link.value}}</a>
              </div>
            {{/each}}
          </div>
        {{/if}}
      </div>
    {{/with}}
  </header>

  <main class="cv-main">
    {{#> section "summary"}}{{/section}}

    {{#> section "experience"}}{{/section}}

    {{#> section "education"}}{{/section}}

    {{#> section "projects"}}{{/section}}

    {{#> section "skills"}}{{/section}}

    {{#> section "languages"}}{{/section}}

    {{#> section "certifications"}}{{/section}}

    {{#> section "awards"}}{{/section}}

    {{#> section "publications"}}{{/section}}

    {{#> section "volunteer_experience"}}{{/section}}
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
        <div class="item-header">
          <span class="item-title" data-editable data-path="experience.{{jobIndex}}.job_title">{{job.job_title}}</span>
          <span class="item-date">
            <span data-editable data-path="experience.{{jobIndex}}.start_date">{{formatDate job.start_date}}</span>{{#if job.start_date}}{{#if job.end_date}} - {{/if}}{{/if}}<span data-editable data-path="experience.{{jobIndex}}.end_date">{{formatDate job.end_date}}</span>
          </span>
        </div>
        <div class="item-subheader">
          <span class="item-org" data-editable data-path="experience.{{jobIndex}}.company_name">{{job.company_name}}</span>
          {{#if job.location}}
            <span class="item-sep">&middot;</span>
            <span data-editable data-path="experience.{{jobIndex}}.location">{{job.location}}</span>
          {{/if}}
        </div>
        {{#if job.description}}
          <div class="item-description" data-editable data-path="experience.{{jobIndex}}.description">{{{job.description}}}</div>
        {{/if}}
        {{#if job.highlights}}
          <ul class="highlights-list">
            {{#each job.highlights as |highlight highlightIndex|}}
              <li class="highlight-item" data-deletable-item data-path="experience.{{jobIndex}}.highlights.{{highlightIndex}}">
                <span data-editable data-path="experience.{{jobIndex}}.highlights.{{highlightIndex}}">{{highlight}}</span>
              </li>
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
        <div class="item-header">
          <span class="item-title" data-editable data-path="education.{{eduIndex}}.institution_name">{{edu.institution_name}}</span>
          <span class="item-date">
            <span data-editable data-path="education.{{eduIndex}}.start_date">{{formatDate edu.start_date}}</span>{{#if edu.start_date}}{{#if edu.end_date}} - {{/if}}{{/if}}<span data-editable data-path="education.{{eduIndex}}.end_date">{{formatDate edu.end_date}}</span>
          </span>
        </div>
        <div class="item-subheader">
          <span class="item-org" data-editable data-path="education.{{eduIndex}}.degree_name">{{edu.degree_name}}</span>
          {{#if edu.field_of_study}}
            <span class="item-sep">&middot;</span>
            <span data-editable data-path="education.{{eduIndex}}.field_of_study">{{edu.field_of_study}}</span>
          {{/if}}
          {{#if edu.gpa}}
            <span class="item-sep">&middot;</span>
            <span class="detail-part"><span class="detail-label">GPA</span> <span data-editable data-path="education.{{eduIndex}}.gpa">{{edu.gpa}}</span></span>
          {{/if}}
        </div>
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
        <div class="item-header">
          <span class="item-title" data-editable data-path="projects.{{projIndex}}.project_name">{{proj.project_name}}</span>
          {{#if proj.start_date}}
            <span class="item-date">
              <span data-editable data-path="projects.{{projIndex}}.start_date">{{formatDate proj.start_date}}</span>{{#if proj.end_date}} - <span data-editable data-path="projects.{{projIndex}}.end_date">{{formatDate proj.end_date}}</span>{{/if}}
            </span>
          {{/if}}
        </div>
        {{#if proj.role}}
          <div class="item-subheader">
            <span class="item-org" data-editable data-path="projects.{{projIndex}}.role">{{proj.role}}</span>
          </div>
        {{/if}}
        {{#if proj.project_url}}
          <div class="item-detail">
            <a href="{{proj.project_url}}" target="_blank" rel="noopener noreferrer" data-editable data-path="projects.{{projIndex}}.project_url">{{proj.project_url}}</a>
          </div>
        {{/if}}
        {{#if proj.repository_url}}
          <div class="item-detail">
            <a href="{{proj.repository_url}}" target="_blank" rel="noopener noreferrer" data-editable data-path="projects.{{projIndex}}.repository_url">{{proj.repository_url}}</a>
          </div>
        {{/if}}
        {{#if proj.description}}
          <div class="item-description" data-editable data-path="projects.{{projIndex}}.description">{{{proj.description}}}</div>
        {{/if}}
        {{#if proj.highlights}}
          <ul class="highlights-list">
            {{#each proj.highlights as |highlight highlightIndex|}}
              <li class="highlight-item" data-deletable-item data-path="projects.{{projIndex}}.highlights.{{highlightIndex}}">
                <span data-editable data-path="projects.{{projIndex}}.highlights.{{highlightIndex}}">{{highlight}}</span>
              </li>
            {{/each}}
          </ul>
        {{/if}}
        {{#if proj.technologies_used}}
          <div class="tech-tags">
            {{#each proj.technologies_used as |tech techIndex|}}
              <span class="tech-tag" data-editable data-deletable-item data-path="projects.{{projIndex}}.technologies_used.{{techIndex}}">{{tech}}</span>
            {{/each}}
          </div>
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
        <span class="skill-category-title" data-editable data-path="skills.categorized.{{catIndex}}.category_name">{{category.category_name}}</span>
        <div class="skill-list">
          {{#each category.skill_list as |skill skillIndex|}}
            <span class="skill-item" data-editable data-deletable-item data-path="skills.categorized.{{catIndex}}.skill_list.{{skillIndex}}">{{skill}}</span>
          {{/each}}
        </div>
      </div>
    {{/each}}
  </div>
</section>
`,

  languages: `
<section class="cv-section languages-section">
  <h3 class="section-title" data-editable data-path="section_metadata.languages.title">{{section_metadata.languages.title}}</h3>
  <div class="section-content">
    {{#each languages as |lang langIndex|}}
      <div class="language-item" data-deletable-item data-path="languages.{{langIndex}}">
        <span class="language-name" data-editable data-path="languages.{{langIndex}}.language_name">{{lang.language_name}}</span>
        <span class="language-proficiency" data-editable data-path="languages.{{langIndex}}.proficiency">{{lang.proficiency}}</span>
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
        <div class="item-header">
          <span class="item-title" data-editable data-path="certifications.{{certIndex}}.name">{{cert.name}}</span>
          <span class="item-date" data-editable data-path="certifications.{{certIndex}}.date_obtained">{{formatDate cert.date_obtained}}</span>
        </div>
        <div class="item-subheader">
          <span class="item-org" data-editable data-path="certifications.{{certIndex}}.issuing_organization">{{cert.issuing_organization}}</span>
        </div>
        {{#if (or cert.credential_id (or cert.expiration_date cert.credential_url))}}
          <div class="item-detail">
            {{#if cert.credential_id}}
              <span class="detail-part"><span class="detail-label">ID</span> <span data-editable data-path="certifications.{{certIndex}}.credential_id">{{cert.credential_id}}</span></span>
            {{/if}}
            {{#if cert.expiration_date}}
              <span class="detail-part"><span class="detail-label">Expires</span> <span data-editable data-path="certifications.{{certIndex}}.expiration_date">{{formatDate cert.expiration_date}}</span></span>
            {{/if}}
            {{#if cert.credential_url}}
              <a href="{{cert.credential_url}}" target="_blank" rel="noopener noreferrer" data-editable data-path="certifications.{{certIndex}}.credential_url">{{cert.credential_url}}</a>
            {{/if}}
          </div>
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
        <div class="item-header">
          <span class="item-title" data-editable data-path="awards.{{awardIndex}}.name">{{award.name}}</span>
          <span class="item-date" data-editable data-path="awards.{{awardIndex}}.date_awarded">{{formatDate award.date_awarded}}</span>
        </div>
        <div class="item-subheader">
          <span class="item-org" data-editable data-path="awards.{{awardIndex}}.awarding_body">{{award.awarding_body}}</span>
        </div>
        {{#if award.description}}
          <div class="item-description" data-editable data-path="awards.{{awardIndex}}.description">{{{award.description}}}</div>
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
        <div class="item-header">
          <span class="item-title" data-editable data-path="publications.{{pubIndex}}.title">{{pub.title}}</span>
          <span class="item-date" data-editable data-path="publications.{{pubIndex}}.publication_date">{{formatDate pub.publication_date}}</span>
        </div>
        <div class="item-subheader">
          <span class="item-org" data-editable data-path="publications.{{pubIndex}}.publisher_or_conference">{{pub.publisher_or_conference}}</span>
        </div>
        {{#if pub.url}}
          <div class="item-detail">
            <a href="{{pub.url}}" target="_blank" rel="noopener noreferrer" data-editable data-path="publications.{{pubIndex}}.url">{{pub.url}}</a>
          </div>
        {{/if}}
        {{#if pub.description}}
          <div class="item-description" data-editable data-path="publications.{{pubIndex}}.description">{{{pub.description}}}</div>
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
        <div class="item-header">
          <span class="item-title" data-editable data-path="volunteer_experience.{{volIndex}}.role">{{vol.role}}</span>
          <span class="item-date">
            <span data-editable data-path="volunteer_experience.{{volIndex}}.start_date">{{formatDate vol.start_date}}</span>{{#if vol.start_date}}{{#if vol.end_date}} - {{/if}}{{/if}}<span data-editable data-path="volunteer_experience.{{volIndex}}.end_date">{{formatDate vol.end_date}}</span>
          </span>
        </div>
        <div class="item-subheader">
          <span class="item-org" data-editable data-path="volunteer_experience.{{volIndex}}.organization_name">{{vol.organization_name}}</span>
          {{#if vol.cause}}
            <span class="item-sep">&middot;</span>
            <span data-editable data-path="volunteer_experience.{{volIndex}}.cause">{{vol.cause}}</span>
          {{/if}}
        </div>
        {{#if vol.description}}
          <div class="item-description" data-editable data-path="volunteer_experience.{{volIndex}}.description">{{{vol.description}}}</div>
        {{/if}}
        {{#if vol.highlights}}
          <ul class="highlights-list">
            {{#each vol.highlights as |highlight highlightIndex|}}
              <li class="highlight-item" data-deletable-item data-path="volunteer_experience.{{volIndex}}.highlights.{{highlightIndex}}">
                <span data-editable data-path="volunteer_experience.{{volIndex}}.highlights.{{highlightIndex}}">{{highlight}}</span>
              </li>
            {{/each}}
          </ul>
        {{/if}}
      </div>
    {{/each}}
  </div>
</section>
`,
};

const globalCss = `
body {
  font-family: var(--typography-font-family-body);
  font-size: var(--typography-font-size-body-text);
  font-weight: var(--typography-font-weight-body);
  color: var(--colors-text-body);
  background-color: var(--colors-background-page);
  line-height: var(--typography-line-spacing-paragraph);
}

h1, h2, h3, p, ul {
  margin-block: 0;
}

/* Header */
.cv-header::before {
  content: "";
  display: block;
  width: var(--layout-elements-accent-bar-width);
  height: var(--layout-elements-accent-bar-height);
  background-color: var(--colors-theme-primary-accent);
  margin-bottom: var(--layout-spacing-header-gap);
}

.applicant-name {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-page-title);
  font-weight: var(--typography-font-weight-headings);
  line-height: var(--typography-line-spacing-headings);
  letter-spacing: var(--typography-letter-spacing-page-title);
  color: var(--colors-text-headings);
}

.job-title {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-job-title);
  font-weight: var(--typography-font-weight-headings);
  line-height: var(--typography-line-spacing-headings);
  color: var(--colors-theme-primary-accent);
  margin-top: var(--layout-spacing-inline-gap);
}

.contact-info {
  display: grid;
  grid-template-columns: var(--layout-spacing-label-column) auto minmax(0, 1fr);
  column-gap: var(--layout-spacing-column-gap);
  margin-top: var(--layout-spacing-header-gap);
  font-size: var(--typography-font-size-small-text);
  color: var(--colors-text-body);
}

.contact-primary {
  grid-column: 2;
}

.contact-links {
  grid-column: 3;
}

.contact-item {
  color: var(--colors-text-body);
  text-decoration: none;
  overflow-wrap: anywhere;
}

.link-item {
  display: flex;
  align-items: baseline;
  gap: var(--layout-spacing-around-contact-separator);
}

.link-key {
  flex: none;
  min-width: var(--layout-spacing-link-key-width);
  font-size: var(--typography-font-size-section-header);
  font-weight: var(--typography-font-weight-section-header);
  letter-spacing: calc(var(--typography-letter-spacing-section-header) / 2);
  text-transform: uppercase;
  color: var(--colors-text-subtle-text);
}

/* Sections: label column on the left, content on the right */
.cv-section {
  display: grid;
  grid-template-columns: var(--layout-spacing-label-column) minmax(0, 1fr);
  column-gap: var(--layout-spacing-column-gap);
  margin-top: var(--layout-spacing-between-sections);
  padding-top: var(--layout-spacing-section-padding);
  border-top: var(--layout-elements-hairline) solid var(--colors-theme-divider);
}

.section-title {
  grid-column: 1;
  padding-top: var(--layout-spacing-label-offset);
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-section-header);
  font-weight: var(--typography-font-weight-section-header);
  letter-spacing: var(--typography-letter-spacing-section-header);
  line-height: var(--typography-line-spacing-headings);
  text-transform: uppercase;
  color: var(--colors-theme-primary-accent);
  overflow-wrap: break-word;
}

.section-content {
  grid-column: 2;
  display: flex;
  flex-direction: column;
  gap: var(--layout-margins-between-items);
  min-width: 0;
}

.summary-text {
  display: block;
  font-size: var(--typography-font-size-summary-text);
  font-weight: var(--typography-font-weight-light);
  color: var(--colors-text-headings);
  line-height: var(--typography-line-spacing-paragraph);
}

.summary-text p + p {
  margin-top: var(--layout-margins-below-item-header);
}

/* Items */
.item-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: var(--layout-spacing-column-gap);
}

.item-title {
  font-size: var(--typography-font-size-item-title);
  font-weight: var(--typography-font-weight-emphasis);
  line-height: var(--typography-line-spacing-headings);
  color: var(--colors-text-headings);
}

.item-date {
  flex: none;
  font-size: var(--typography-font-size-small-text);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--colors-text-subtle-text);
}

.item-subheader {
  margin-top: var(--layout-margins-below-heading);
  font-size: var(--typography-font-size-item-subheader);
  color: var(--colors-text-subtle-text);
}

.item-org {
  color: var(--colors-text-body);
  font-weight: var(--typography-font-weight-medium);
}

.item-sep {
  margin-inline: var(--layout-spacing-inline-gap);
  color: var(--colors-text-subtle-text);
}

.item-description {
  margin-top: var(--layout-margins-below-item-header);
}

.item-description p + p {
  margin-top: var(--layout-margins-between-list-items);
}

/* Quiet details: ids, expiry, urls, gpa */
.item-detail {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--layout-spacing-detail-gap);
  margin-top: var(--layout-margins-below-heading);
  font-size: var(--typography-font-size-small-text);
  color: var(--colors-text-subtle-text);
}

.detail-label {
  font-size: var(--typography-font-size-section-header);
  font-weight: var(--typography-font-weight-section-header);
  letter-spacing: var(--typography-letter-spacing-section-header);
  text-transform: uppercase;
}

.item-detail a,
.item-description a {
  color: inherit;
  text-decoration: underline;
  text-decoration-thickness: var(--layout-elements-hairline);
  text-underline-offset: var(--layout-spacing-label-offset);
}

/* Lists */
.highlights-list {
  list-style: none;
  padding-inline: 0;
  margin-top: var(--layout-margins-below-item-header);
}

.highlight-item {
  display: flex;
  gap: var(--layout-spacing-inline-gap);
}

.highlight-item + .highlight-item {
  margin-top: var(--layout-margins-between-list-items);
}

.highlight-item::before {
  content: "-";
  flex: none;
  min-width: var(--layout-spacing-list-indent);
  color: var(--colors-text-subtle-text);
}

/* Skills and languages: a narrow name column, then the values */
.skills-summary {
  color: var(--colors-text-body);
  margin-bottom: var(--layout-margins-below-heading);
}

.skill-category,
.language-item {
  display: grid;
  grid-template-columns: var(--layout-spacing-sub-column) minmax(0, 1fr);
  column-gap: var(--layout-spacing-column-gap);
}

.skill-category-title,
.language-name {
  font-weight: var(--typography-font-weight-emphasis);
  color: var(--colors-text-headings);
}

.language-proficiency {
  color: var(--colors-text-subtle-text);
}

.skill-list {
  display: block;
}

.skill-item:not(:last-child)::after {
  content: ", ";
}

.skills-section .section-content {
  gap: var(--layout-margins-below-item-header);
}

.languages-section .section-content {
  gap: var(--layout-margins-below-heading);
}

/* Technologies */
.tech-tags {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--layout-spacing-between-tags);
  margin-top: var(--layout-margins-below-item-header);
  font-size: var(--typography-font-size-small-text);
  color: var(--colors-text-subtle-text);
}

.tech-tag:not(:last-child)::after {
  content: "\\00b7";
  margin-left: var(--layout-spacing-between-tags);
}
`;

const sectionCss = {};

export const modern_professionalData = {
  seed_key: 'modern-professional',
  name: 'Modern Professional',
  description: `A Swiss-minimal template: a very large light name, one sans-serif in a clear scale, hairline rules and a strict two-part grid where small-caps section titles sit in a slim left column beside wide content, with a single restrained red accent.`,
  styleIds: ['clean', 'modern', 'ats'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,

  style_variables: styleVariables,
  is_public: true,
};
