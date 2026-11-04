import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// Layout: one column, file order is the reading order a parser sees.
const layoutHtml = `
<div class="cv-container">
  <header class="cv-header">
    {{#with about_me}}
      <div class="cv-identity">
        <h1 class="cv-name" data-editable data-path="about_me.full_name">{{full_name}}</h1>
        {{#if target_job_title}}
          <h2 class="cv-job-title" data-editable data-path="about_me.target_job_title">{{target_job_title}}</h2>
        {{/if}}
      </div>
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
        <div class="contact-links">
          {{#each links}}
            <div class="link-item" data-deletable-item data-path="about_me.links.{{@index}}">
              {{#if key}}<span class="link-key" data-editable data-path="about_me.links.{{@index}}.key">{{key}}</span>{{/if}}
              <a href="{{value}}" target="_blank" rel="noopener noreferrer" data-editable data-path="about_me.links.{{@index}}.value">{{value}}</a>
            </div>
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
        <div class="section-content" data-editable data-path="summary">{{{summary}}}</div>
      </section>
    `,

  experience: `
      <section class="cv-section experience-section">
        <h3 class="section-title" data-editable data-path="section_metadata.experience.title">{{section_metadata.experience.title}}</h3>
        <div class="section-content">
          {{#each experience as |job jobIndex|}}
            <div class="experience-item" data-deletable-item data-path="experience.{{jobIndex}}">
              <div class="item-header">
                <h4 class="item-title" data-editable data-path="experience.{{jobIndex}}.job_title">{{job.job_title}}</h4>
                <div class="date-range">
                  <span data-editable data-path="experience.{{jobIndex}}.start_date">{{formatDate job.start_date}}</span>{{#if job.start_date}}{{#if job.end_date}} - {{/if}}{{/if}}<span data-editable data-path="experience.{{jobIndex}}.end_date">{{formatDate job.end_date}}</span>
                </div>
              </div>
              <div class="item-subtitle">
                <span class="item-org" data-editable data-path="experience.{{jobIndex}}.company_name">{{job.company_name}}</span>{{#if job.location}}<span class="item-place" data-editable data-path="experience.{{jobIndex}}.location">{{job.location}}</span>{{/if}}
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
                <h4 class="item-title" data-editable data-path="education.{{eduIndex}}.degree_name">{{edu.degree_name}}</h4>
                <div class="date-range">
                  <span data-editable data-path="education.{{eduIndex}}.start_date">{{formatDate edu.start_date}}</span>{{#if edu.start_date}}{{#if edu.end_date}} - {{/if}}{{/if}}<span data-editable data-path="education.{{eduIndex}}.end_date">{{formatDate edu.end_date}}</span>
                </div>
              </div>
              <div class="item-subtitle">
                <span class="item-org" data-editable data-path="education.{{eduIndex}}.institution_name">{{edu.institution_name}}</span>{{#if edu.field_of_study}}<span class="item-place" data-editable data-path="education.{{eduIndex}}.field_of_study">{{edu.field_of_study}}</span>{{/if}}
              </div>
              {{#if edu.gpa}}
                <div class="item-meta">
                  <span class="meta-pair"><span class="meta-label">GPA</span> <span data-editable data-path="education.{{eduIndex}}.gpa">{{edu.gpa}}</span></span>
                </div>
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
              <div class="item-header">
                <h4 class="item-title" data-editable data-path="projects.{{projIndex}}.project_name">{{proj.project_name}}</h4>
                {{#if proj.start_date}}
                  <div class="date-range">
                    <span data-editable data-path="projects.{{projIndex}}.start_date">{{formatDate proj.start_date}}</span>{{#if proj.end_date}} - <span data-editable data-path="projects.{{projIndex}}.end_date">{{formatDate proj.end_date}}</span>{{/if}}
                  </div>
                {{/if}}
              </div>
              {{#if proj.role}}
                <div class="item-subtitle">
                  <span class="item-org" data-editable data-path="projects.{{projIndex}}.role">{{proj.role}}</span>
                </div>
              {{/if}}
              {{#if proj.project_url}}
                <div class="item-meta project-url">
                  <span class="meta-pair"><span class="meta-label">Project</span> <a href="{{proj.project_url}}" target="_blank" data-editable data-path="projects.{{projIndex}}.project_url">{{proj.project_url}}</a></span>
                </div>
              {{/if}}
              {{#if proj.repository_url}}
                <div class="item-meta repository-url">
                  <span class="meta-pair"><span class="meta-label">Repository</span> <a href="{{proj.repository_url}}" target="_blank" data-editable data-path="projects.{{projIndex}}.repository_url">{{proj.repository_url}}</a></span>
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
                <div class="tech-list">
                  <span class="meta-label">Technologies</span>
                  {{#each proj.technologies_used as |tech techIndex|}}
                    <span class="tech-item" data-editable data-deletable-item data-path="projects.{{projIndex}}.technologies_used.{{techIndex}}">{{tech}}</span>{{#unless @last}}, {{/unless}}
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
              <h4 class="skill-category-title" data-editable data-path="skills.categorized.{{catIndex}}.category_name">{{category.category_name}}</h4>
              <div class="skill-list">
                {{#each category.skill_list as |skill skillIndex|}}
                  <span class="skill-item" data-deletable-item data-path="skills.categorized.{{catIndex}}.skill_list.{{skillIndex}}"><span data-editable data-path="skills.categorized.{{catIndex}}.skill_list.{{skillIndex}}">{{skill}}</span>{{#unless @last}}, {{/unless}}</span>
                {{/each}}
              </div>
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
                <h4 class="item-title" data-editable data-path="certifications.{{certIndex}}.name">{{cert.name}}</h4>
                {{#if cert.date_obtained}}
                  <div class="date-range">
                    <span data-editable data-path="certifications.{{certIndex}}.date_obtained">{{formatDate cert.date_obtained}}</span>
                  </div>
                {{/if}}
              </div>
              <div class="item-subtitle">
                <span class="item-org" data-editable data-path="certifications.{{certIndex}}.issuing_organization">{{cert.issuing_organization}}</span>
              </div>
              {{#if (or cert.credential_id cert.credential_url cert.expiration_date)}}
                <div class="item-meta">
                  {{#if cert.credential_id}}
                    <span class="meta-pair"><span class="meta-label">Credential ID</span> <span data-editable data-path="certifications.{{certIndex}}.credential_id">{{cert.credential_id}}</span></span>
                  {{/if}}
                  {{#if cert.credential_url}}
                    <span class="meta-pair"><span class="meta-label">Credential URL</span> <a href="{{cert.credential_url}}" target="_blank" data-editable data-path="certifications.{{certIndex}}.credential_url">{{cert.credential_url}}</a></span>
                  {{/if}}
                  {{#if cert.expiration_date}}
                    <span class="meta-pair"><span class="meta-label">Expires</span> <span data-editable data-path="certifications.{{certIndex}}.expiration_date">{{formatDate cert.expiration_date}}</span></span>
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
                <h4 class="item-title" data-editable data-path="awards.{{awardIndex}}.name">{{award.name}}</h4>
                {{#if award.date_awarded}}
                  <div class="date-range">
                    <span data-editable data-path="awards.{{awardIndex}}.date_awarded">{{formatDate award.date_awarded}}</span>
                  </div>
                {{/if}}
              </div>
              <div class="item-subtitle">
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
                <h4 class="item-title" data-editable data-path="publications.{{pubIndex}}.title">{{pub.title}}</h4>
                <div class="date-range">
                  <span data-editable data-path="publications.{{pubIndex}}.publication_date">{{formatDate pub.publication_date}}</span>
                </div>
              </div>
              <div class="item-subtitle">
                <span class="item-org" data-editable data-path="publications.{{pubIndex}}.publisher_or_conference">{{pub.publisher_or_conference}}</span>
              </div>
              {{#if pub.url}}
                <div class="item-meta">
                  <span class="meta-pair"><span class="meta-label">Link</span> <a href="{{pub.url}}" target="_blank" data-editable data-path="publications.{{pubIndex}}.url">{{pub.url}}</a></span>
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
                <h4 class="item-title" data-editable data-path="volunteer_experience.{{volIndex}}.role">{{vol.role}}</h4>
                <div class="date-range">
                  <span data-editable data-path="volunteer_experience.{{volIndex}}.start_date">{{formatDate vol.start_date}}</span>{{#if vol.start_date}}{{#if vol.end_date}} - {{/if}}{{/if}}<span data-editable data-path="volunteer_experience.{{volIndex}}.end_date">{{formatDate vol.end_date}}</span>
                </div>
              </div>
              <div class="item-subtitle">
                <span class="item-org" data-editable data-path="volunteer_experience.{{volIndex}}.organization_name">{{vol.organization_name}}</span>{{#if vol.cause}}<span class="item-place" data-editable data-path="volunteer_experience.{{volIndex}}.cause">{{vol.cause}}</span>{{/if}}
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

  languages: `
      <section class="cv-section languages-section">
        <h3 class="section-title" data-editable data-path="section_metadata.languages.title">{{section_metadata.languages.title}}</h3>
        <div class="section-content language-list">
          {{#each languages as |lang langIndex|}}
            <div class="language-item" data-deletable-item data-path="languages.{{langIndex}}">
              <span class="language-name" data-editable data-path="languages.{{langIndex}}.language_name">{{lang.language_name}}</span>{{#if lang.proficiency}} &middot; <span class="language-proficiency" data-editable data-path="languages.{{langIndex}}.proficiency">{{lang.proficiency}}</span>{{/if}}
            </div>
          {{/each}}
        </div>
      </section>
    `,
};

// Global CSS: page, header, section titles, shared item parts.
const globalCss = `/* --- Page and type --- */
.cv-container {
  background: var(--colors-background-page);
  font-family: var(--typography-font-family-body);
  font-size: var(--typography-font-size-body-text);
  font-weight: var(--typography-font-weight-body);
  line-height: var(--typography-line-spacing-paragraph);
  color: var(--colors-text-body);
}

a {
  color: var(--colors-theme-primary-accent);
  text-decoration: none;
}

/* --- Header: name, role, one heavy navy rule, then plain-text contacts --- */
.cv-header {
  margin-bottom: var(--layout-spacing-header-bottom);
}

.cv-identity {
  padding-bottom: var(--layout-spacing-header-rule-gap);
  border-bottom: var(--layout-rule-header) solid var(--colors-theme-primary-accent);
}

.cv-name {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-page-title);
  font-weight: var(--typography-font-weight-headings);
  letter-spacing: var(--typography-letter-spacing-page-title);
  color: var(--colors-text-headings);
  line-height: var(--typography-line-spacing-headings);
  margin: 0;
}

.cv-job-title {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-job-title);
  font-weight: var(--typography-font-weight-body);
  color: var(--colors-text-subtle-text);
  line-height: var(--typography-line-spacing-headings);
  margin: var(--layout-margins-below-job-title) 0 0 0;
}

.contact-info,
.contact-links {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--layout-spacing-between-contact-items);
  font-size: var(--typography-font-size-contact);
  line-height: var(--typography-line-spacing-paragraph);
}

.contact-info {
  margin-top: var(--layout-spacing-header-rule-gap);
}

.contact-links {
  margin-top: var(--layout-spacing-between-contact-rows);
  column-gap: var(--layout-spacing-meta-gap);
}

.contact-item {
  white-space: nowrap;
  font-weight: var(--typography-font-weight-emphasis);
}

.contact-item + .contact-item::before {
  content: "\\00B7";
  margin-right: var(--layout-spacing-between-contact-items);
  color: var(--colors-theme-secondary-accent);
  font-weight: var(--typography-font-weight-headings);
}

.link-item {
  white-space: nowrap;
}

.link-key {
  font-size: var(--typography-font-size-meta);
  font-weight: var(--typography-font-weight-emphasis);
  text-transform: uppercase;
  letter-spacing: var(--typography-letter-spacing-label);
  color: var(--colors-text-subtle-text);
  margin-right: var(--layout-margins-below-heading);
}

/* --- Sections --- */
.cv-main {
  display: block;
}

.cv-section {
  margin-top: var(--layout-spacing-between-sections);
}

.cv-main .cv-section:first-child {
  margin-top: 0;
}

.section-title {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-section-header);
  font-weight: var(--typography-font-weight-headings);
  color: var(--colors-theme-primary-accent);
  text-transform: uppercase;
  letter-spacing: var(--typography-letter-spacing-section-header);
  line-height: var(--typography-line-spacing-headings);
  margin: 0 0 var(--layout-margins-below-section-title) 0;
  padding-bottom: var(--layout-spacing-title-rule-gap);
  background-image:
    linear-gradient(var(--colors-theme-primary-accent), var(--colors-theme-primary-accent)),
    linear-gradient(var(--colors-theme-secondary-accent), var(--colors-theme-secondary-accent));
  background-size:
    var(--layout-rule-title-bar-length) var(--layout-rule-title-bar),
    100% var(--layout-rule-thin);
  background-position: left bottom, left bottom;
  background-repeat: no-repeat;
  break-after: avoid;
}

/* --- Items --- */
.item-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  column-gap: var(--layout-spacing-date-gap);
  margin-bottom: var(--layout-margins-below-item-header);
  break-after: avoid;
}

.item-title {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-subsection-header);
  font-weight: var(--typography-font-weight-headings);
  color: var(--colors-text-headings);
  line-height: var(--typography-line-spacing-headings);
  margin: 0;
}

.date-range {
  flex-shrink: 0;
  white-space: nowrap;
  text-align: right;
  font-size: var(--typography-font-size-body-text);
  font-weight: var(--typography-font-weight-emphasis);
  font-variant-numeric: tabular-nums;
  color: var(--colors-text-subtle-text);
}

.item-subtitle {
  color: var(--colors-text-subtle-text);
  margin-bottom: var(--layout-margins-below-heading);
}

.item-org {
  font-weight: var(--typography-font-weight-emphasis);
  color: var(--colors-text-body);
}

.item-place::before {
  content: "\\00B7";
  margin: 0 var(--layout-margins-between-skill-categories);
  color: var(--colors-theme-secondary-accent);
  font-weight: var(--typography-font-weight-headings);
}

.item-meta {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--layout-spacing-meta-gap);
  margin-top: var(--layout-margins-above-meta);
  font-size: var(--typography-font-size-meta);
  line-height: var(--typography-line-spacing-paragraph);
  color: var(--colors-text-subtle-text);
}

.meta-pair {
  white-space: nowrap;
}

.meta-label {
  font-weight: var(--typography-font-weight-emphasis);
  text-transform: uppercase;
  letter-spacing: var(--typography-letter-spacing-label);
  color: var(--colors-text-subtle-text);
  margin-right: var(--layout-margins-below-heading);
}

.item-description {
  margin-top: var(--layout-margins-above-description);
}

.highlights-list {
  list-style-type: disc;
  padding-left: var(--layout-spacing-list-indentation);
  margin: var(--layout-margins-above-description) 0 0 0;
}

.highlight-item {
  margin-top: var(--layout-margins-between-highlights);
}

.highlight-item::marker {
  color: var(--colors-theme-primary-accent);
}
`;

// Section CSS: spacing between items, plus skills and languages rows.
const sectionCss = {
  experience: `
/* --- Items: one rhythm for every list section --- */
.experience-item,
.education-item,
.project-item,
.certification-item,
.award-item,
.publication-item,
.volunteer-item {
  margin-top: var(--layout-margins-between-items);
}

.section-content > .experience-item:first-child,
.section-content > .education-item:first-child,
.section-content > .project-item:first-child,
.section-content > .certification-item:first-child,
.section-content > .award-item:first-child,
.section-content > .publication-item:first-child,
.section-content > .volunteer-item:first-child {
  margin-top: 0;
}

.tech-list {
  margin-top: var(--layout-margins-above-description);
  font-size: var(--typography-font-size-meta);
  color: var(--colors-text-subtle-text);
}
`,
  skills: `
/* --- Skills: label and list on one line each --- */
.skills-summary {
  margin-bottom: var(--layout-margins-above-description);
}

.skill-category {
  display: flex;
  align-items: baseline;
  column-gap: var(--layout-spacing-date-gap);
  margin-top: var(--layout-margins-between-skill-categories);
}

.skills-section .section-content > .skill-category:first-child {
  margin-top: 0;
}

.skill-category-title {
  flex: 0 0 var(--layout-sizes-skill-label-width);
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-meta);
  font-weight: var(--typography-font-weight-headings);
  color: var(--colors-text-headings);
  line-height: var(--typography-line-spacing-paragraph);
  margin: var(--layout-margins-below-skill-category-title) 0 0 0;
}

.skill-list {
  flex: 1 1 0;
  min-width: 0;
}
`,
  languages: `
/* --- Languages: a single wrapped line --- */
.language-list {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--layout-spacing-date-gap);
  row-gap: var(--layout-margins-between-skill-categories);
}

.language-name {
  font-weight: var(--typography-font-weight-emphasis);
  color: var(--colors-text-headings);
}

.language-proficiency {
  color: var(--colors-text-subtle-text);
}
`,
};

export const ats_corporateData = {
  seed_key: 'ats-corporate',
  name: 'ATS Corporate',
  description: `A professional and clean template optimized for Applicant Tracking Systems (ATS) while maintaining a strong corporate aesthetic. It features a clear, single-column layout, standard fonts, and distinct sections for excellent readability by both machines and humans.`,
  styleIds: ['corporate', 'ats'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,

  style_variables: styleVariables,
  is_public: true,
};
