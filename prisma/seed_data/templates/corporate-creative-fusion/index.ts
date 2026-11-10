import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// Header band with a diagonal cut, then a sidebar column and a main column.
// Source order is reading order: header, main column, then the sidebar.
const layoutHtml = `<div class="cv-container">
  <header class="cv-header">
    <div class="header-shape shape-wedge"></div>
    <div class="header-shape shape-ring"></div>
    <div class="header-shape shape-disc"></div>
    <div class="header-content">
      {{#> section "about_me"}}{{/section}}
    </div>
  </header>

  <div class="cv-body">
    <main class="cv-main">
      {{#> section "summary"}}{{/section}}
      {{#> section "experience"}}{{/section}}
      {{#> section "education"}}{{/section}}
      {{#> section "projects"}}{{/section}}
      {{#> section "awards"}}{{/section}}
      {{#> section "publications"}}{{/section}}
      {{#> section "volunteer_experience"}}{{/section}}
    </main>

    <aside class="cv-sidebar">
      {{#> section "skills"}}{{/section}}
      {{#> section "languages"}}{{/section}}
      {{#> section "certifications"}}{{/section}}
    </aside>
  </div>
</div>`;

const sections = {
  about_me: `<section class="cv-section about-section">
  <h1 class="name" data-editable data-path="about_me.full_name">{{about_me.full_name}}</h1>
  {{#if about_me.target_job_title}}<p class="role" data-editable data-path="about_me.target_job_title">{{about_me.target_job_title}}</p>{{/if}}
  <ul class="contact-info">
    {{#if about_me.email}}<li class="contact-item" data-editable data-path="about_me.email">{{about_me.email}}</li>{{/if}}
    {{#if about_me.phone}}<li class="contact-item" data-editable data-path="about_me.phone">{{about_me.phone}}</li>{{/if}}
    {{#if about_me.address}}<li class="contact-item" data-editable data-path="about_me.address">{{about_me.address}}</li>{{/if}}
    {{#each about_me.links}}<li class="contact-item contact-link" data-deletable-item data-path="about_me.links.{{@index}}">{{#if key}}<span class="contact-label" data-editable data-path="about_me.links.{{@index}}.key">{{key}}</span>{{/if}}<span class="contact-value" data-editable data-path="about_me.links.{{@index}}.value">{{value}}</span></li>{{/each}}
  </ul>
</section>`,

  summary: `<section class="cv-section summary-section">
  <h2 data-editable data-path="section_metadata.summary.title">{{section_metadata.summary.title}}</h2>
  <p class="summary-text" data-editable data-path="summary">{{summary}}</p>
</section>`,

  experience: `<section class="cv-section experience-section">
  <h2 data-editable data-path="section_metadata.experience.title">{{section_metadata.experience.title}}</h2>
  {{#each experience as |job jobIndex|}}
  <div class="experience-item" data-deletable-item data-path="experience.{{jobIndex}}">
    <span class="timeline-marker"></span>
    {{#if job.job_title}}<h3 data-editable data-path="experience.{{jobIndex}}.job_title">{{job.job_title}}</h3>{{/if}}
    <div class="item-subtitle">
      {{#if job.company_name}}<span class="company" data-editable data-path="experience.{{jobIndex}}.company_name">{{job.company_name}}</span>{{/if}}
      {{#if job.location}}<span class="location" data-editable data-path="experience.{{jobIndex}}.location">{{job.location}}</span>{{/if}}
    </div>
    {{#if (or job.start_date job.end_date)}}
    <div class="date-range">
      {{#if job.start_date}}<span data-editable data-path="experience.{{jobIndex}}.start_date">{{formatDate job.start_date}}</span>{{/if}}{{#if (and job.start_date job.end_date)}}<span class="date-sep"> - </span>{{/if}}{{#if job.end_date}}<span data-editable data-path="experience.{{jobIndex}}.end_date">{{formatDate job.end_date}}</span>{{/if}}
    </div>
    {{/if}}
    {{#if job.description}}<p class="item-description" data-editable data-path="experience.{{jobIndex}}.description">{{job.description}}</p>{{/if}}
    {{#if job.highlights}}
    <ul class="highlights-list">
      {{#each job.highlights as |highlight highlightIndex|}}<li class="highlight-item" data-editable data-deletable-item data-path="experience.{{jobIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>{{/each}}
    </ul>
    {{/if}}
  </div>
  {{/each}}
</section>`,

  education: `<section class="cv-section education-section">
  <h2 data-editable data-path="section_metadata.education.title">{{section_metadata.education.title}}</h2>
  {{#each education as |edu eduIndex|}}
  <div class="education-item" data-deletable-item data-path="education.{{eduIndex}}">
    {{#if edu.degree_name}}<h3 data-editable data-path="education.{{eduIndex}}.degree_name">{{edu.degree_name}}</h3>{{/if}}
    <div class="item-subtitle">
      {{#if edu.institution_name}}<span class="institution" data-editable data-path="education.{{eduIndex}}.institution_name">{{edu.institution_name}}</span>{{/if}}
      {{#if edu.field_of_study}}<span class="field-of-study" data-editable data-path="education.{{eduIndex}}.field_of_study">{{edu.field_of_study}}</span>{{/if}}
    </div>
    <div class="meta-row">
      {{#if (or edu.start_date edu.end_date)}}
      <div class="date-range">
        {{#if edu.start_date}}<span data-editable data-path="education.{{eduIndex}}.start_date">{{formatDate edu.start_date}}</span>{{/if}}{{#if (and edu.start_date edu.end_date)}}<span class="date-sep"> - </span>{{/if}}{{#if edu.end_date}}<span data-editable data-path="education.{{eduIndex}}.end_date">{{formatDate edu.end_date}}</span>{{/if}}
      </div>
      {{/if}}
      {{#if edu.gpa}}<div class="meta-chip"><span class="meta-label">GPA</span><span data-editable data-path="education.{{eduIndex}}.gpa">{{edu.gpa}}</span></div>{{/if}}
    </div>
    {{#if edu.description}}<p class="item-description" data-editable data-path="education.{{eduIndex}}.description">{{edu.description}}</p>{{/if}}
  </div>
  {{/each}}
</section>`,

  projects: `<section class="cv-section projects-section">
  <h2 data-editable data-path="section_metadata.projects.title">{{section_metadata.projects.title}}</h2>
  {{#each projects as |proj projIndex|}}
  <div class="project-item" data-deletable-item data-path="projects.{{projIndex}}">
    {{#if proj.project_name}}<h3 data-editable data-path="projects.{{projIndex}}.project_name">{{proj.project_name}}</h3>{{/if}}
    {{#if proj.role}}<div class="item-subtitle"><span class="project-role" data-editable data-path="projects.{{projIndex}}.role">{{proj.role}}</span></div>{{/if}}
    <div class="meta-row">
      {{#if (or proj.start_date proj.end_date)}}
      <div class="date-range">
        {{#if proj.start_date}}<span data-editable data-path="projects.{{projIndex}}.start_date">{{formatDate proj.start_date}}</span>{{/if}}{{#if (and proj.start_date proj.end_date)}}<span class="date-sep"> - </span>{{/if}}{{#if proj.end_date}}<span data-editable data-path="projects.{{projIndex}}.end_date">{{formatDate proj.end_date}}</span>{{/if}}
      </div>
      {{/if}}
    </div>
    {{#if proj.project_url}}<div class="link-line"><span class="meta-label">Link</span><a href="{{proj.project_url}}" data-editable data-path="projects.{{projIndex}}.project_url">{{proj.project_url}}</a></div>{{/if}}
    {{#if proj.repository_url}}<div class="link-line"><span class="meta-label">Repo</span><a href="{{proj.repository_url}}" data-editable data-path="projects.{{projIndex}}.repository_url">{{proj.repository_url}}</a></div>{{/if}}
    {{#if proj.description}}<p class="item-description" data-editable data-path="projects.{{projIndex}}.description">{{proj.description}}</p>{{/if}}
    {{#if proj.highlights}}
    <ul class="highlights-list">
      {{#each proj.highlights as |highlight highlightIndex|}}<li class="highlight-item" data-editable data-deletable-item data-path="projects.{{projIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>{{/each}}
    </ul>
    {{/if}}
    {{#if proj.technologies_used}}
    <div class="tech-list">
      {{#each proj.technologies_used as |tech techIndex|}}<span class="tech-tag" data-editable data-deletable-item data-path="projects.{{projIndex}}.technologies_used.{{techIndex}}">{{tech}}</span>{{/each}}
    </div>
    {{/if}}
  </div>
  {{/each}}
</section>`,

  awards: `<section class="cv-section awards-section">
  <h2 data-editable data-path="section_metadata.awards.title">{{section_metadata.awards.title}}</h2>
  {{#each awards as |award awardIndex|}}
  <div class="award-item" data-deletable-item data-path="awards.{{awardIndex}}">
    {{#if award.name}}<h3 data-editable data-path="awards.{{awardIndex}}.name">{{award.name}}</h3>{{/if}}
    <div class="item-subtitle">
      {{#if award.awarding_body}}<span class="awarding-body" data-editable data-path="awards.{{awardIndex}}.awarding_body">{{award.awarding_body}}</span>{{/if}}
      {{#if award.date_awarded}}<span class="item-date" data-editable data-path="awards.{{awardIndex}}.date_awarded">{{formatDate award.date_awarded}}</span>{{/if}}
    </div>
    {{#if award.description}}<p class="item-description" data-editable data-path="awards.{{awardIndex}}.description">{{award.description}}</p>{{/if}}
  </div>
  {{/each}}
</section>`,

  publications: `<section class="cv-section publications-section">
  <h2 data-editable data-path="section_metadata.publications.title">{{section_metadata.publications.title}}</h2>
  {{#each publications as |pub pubIndex|}}
  <div class="publication-item" data-deletable-item data-path="publications.{{pubIndex}}">
    {{#if pub.title}}<h3 data-editable data-path="publications.{{pubIndex}}.title">{{pub.title}}</h3>{{/if}}
    <div class="item-subtitle">
      {{#if pub.publisher_or_conference}}<span class="publisher" data-editable data-path="publications.{{pubIndex}}.publisher_or_conference">{{pub.publisher_or_conference}}</span>{{/if}}
      {{#if pub.publication_date}}<span class="item-date" data-editable data-path="publications.{{pubIndex}}.publication_date">{{formatDate pub.publication_date}}</span>{{/if}}
    </div>
    {{#if pub.url}}<div class="link-line"><span class="meta-label">Read</span><a href="{{pub.url}}" data-editable data-path="publications.{{pubIndex}}.url">{{pub.url}}</a></div>{{/if}}
    {{#if pub.description}}<p class="item-description" data-editable data-path="publications.{{pubIndex}}.description">{{pub.description}}</p>{{/if}}
  </div>
  {{/each}}
</section>`,

  volunteer_experience: `<section class="cv-section volunteer-section">
  <h2 data-editable data-path="section_metadata.volunteer_experience.title">{{section_metadata.volunteer_experience.title}}</h2>
  {{#each volunteer_experience as |vol volIndex|}}
  <div class="volunteer-item" data-deletable-item data-path="volunteer_experience.{{volIndex}}">
    {{#if vol.role}}<h3 data-editable data-path="volunteer_experience.{{volIndex}}.role">{{vol.role}}</h3>{{/if}}
    <div class="item-subtitle">
      {{#if vol.organization_name}}<span class="organization" data-editable data-path="volunteer_experience.{{volIndex}}.organization_name">{{vol.organization_name}}</span>{{/if}}
      {{#if vol.cause}}<span class="cause" data-editable data-path="volunteer_experience.{{volIndex}}.cause">{{vol.cause}}</span>{{/if}}
    </div>
    {{#if (or vol.start_date vol.end_date)}}
    <div class="date-range">
      {{#if vol.start_date}}<span data-editable data-path="volunteer_experience.{{volIndex}}.start_date">{{formatDate vol.start_date}}</span>{{/if}}{{#if (and vol.start_date vol.end_date)}}<span class="date-sep"> - </span>{{/if}}{{#if vol.end_date}}<span data-editable data-path="volunteer_experience.{{volIndex}}.end_date">{{formatDate vol.end_date}}</span>{{/if}}
    </div>
    {{/if}}
    {{#if vol.description}}<p class="item-description" data-editable data-path="volunteer_experience.{{volIndex}}.description">{{vol.description}}</p>{{/if}}
    {{#if vol.highlights}}
    <ul class="highlights-list">
      {{#each vol.highlights as |highlight highlightIndex|}}<li class="highlight-item" data-editable data-deletable-item data-path="volunteer_experience.{{volIndex}}.highlights.{{highlightIndex}}">{{highlight}}</li>{{/each}}
    </ul>
    {{/if}}
  </div>
  {{/each}}
</section>`,

  skills: `<section class="cv-section skills-section">
  <h2 data-editable data-path="section_metadata.skills.title">{{section_metadata.skills.title}}</h2>
  {{#if skills.summary_text}}<p class="skills-summary" data-editable data-path="skills.summary_text">{{skills.summary_text}}</p>{{/if}}
  {{#each skills.categorized as |category categoryIndex|}}
  <div class="skill-category" data-deletable-item data-path="skills.categorized.{{categoryIndex}}">
    {{#if category.category_name}}<h3 class="category-name" data-editable data-path="skills.categorized.{{categoryIndex}}.category_name">{{category.category_name}}</h3>{{/if}}
    <div class="skill-list">
      {{#each category.skill_list as |skill skillIndex|}}<span class="skill-pill" data-editable data-deletable-item data-path="skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}">{{skill}}</span>{{/each}}
    </div>
  </div>
  {{/each}}
</section>`,

  languages: `<section class="cv-section languages-section">
  <h2 data-editable data-path="section_metadata.languages.title">{{section_metadata.languages.title}}</h2>
  {{#each languages as |lang langIndex|}}
  <div class="language-item" data-deletable-item data-path="languages.{{langIndex}}">
    {{#if lang.language_name}}<span class="language-name" data-editable data-path="languages.{{langIndex}}.language_name">{{lang.language_name}}</span>{{/if}}
    {{#if lang.proficiency}}<span class="language-proficiency" data-editable data-path="languages.{{langIndex}}.proficiency">{{lang.proficiency}}</span>{{/if}}
  </div>
  {{/each}}
</section>`,

  certifications: `<section class="cv-section certifications-section">
  <h2 data-editable data-path="section_metadata.certifications.title">{{section_metadata.certifications.title}}</h2>
  {{#each certifications as |cert certIndex|}}
  <div class="certification-item" data-deletable-item data-path="certifications.{{certIndex}}">
    {{#if cert.name}}<h3 data-editable data-path="certifications.{{certIndex}}.name">{{cert.name}}</h3>{{/if}}
    {{#if cert.issuing_organization}}<div class="item-subtitle"><span class="certifying-org" data-editable data-path="certifications.{{certIndex}}.issuing_organization">{{cert.issuing_organization}}</span></div>{{/if}}
    {{#if cert.date_obtained}}<div class="cert-meta"><span class="meta-label">Issued</span><span data-editable data-path="certifications.{{certIndex}}.date_obtained">{{formatDate cert.date_obtained}}</span></div>{{/if}}
    {{#if cert.expiration_date}}<div class="cert-meta"><span class="meta-label">Expires</span><span data-editable data-path="certifications.{{certIndex}}.expiration_date">{{formatDate cert.expiration_date}}</span></div>{{/if}}
    {{#if cert.credential_id}}<div class="cert-meta"><span class="meta-label">ID</span><span data-editable data-path="certifications.{{certIndex}}.credential_id">{{cert.credential_id}}</span></div>{{/if}}
    {{#if cert.credential_url}}<div class="cert-meta"><span class="meta-label">Verify</span><a href="{{cert.credential_url}}" data-editable data-path="certifications.{{certIndex}}.credential_url">{{cert.credential_url}}</a></div>{{/if}}
  </div>
  {{/each}}
</section>`,
};

const globalCss = `/* Base */
.cv-container {
  position: relative;
  background: var(--colors-background);
  color: var(--colors-text-body);
  font-family: var(--typography-font-family-body);
  font-size: var(--typography-font-size-body);
  font-weight: var(--typography-font-weight-body);
  line-height: var(--typography-line-height-body);
  overflow-wrap: break-word;
}

/* Header band: a colour block with a diagonal cut, inside the page margins */
.cv-header {
  position: relative;
  overflow: hidden;
  margin: var(--layout-zero) var(--layout-zero) var(--layout-spacing-between-sections);
  padding: var(--layout-padding-header-top) var(--layout-padding-header-side) calc(var(--layout-size-header-cut) + var(--layout-padding-header-bottom));
  background: var(--colors-primary);
  color: var(--colors-text-on-primary);
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - var(--layout-size-header-cut)), 0 100%);
}

.cv-header:not(:has(.cv-section)) {
  display: none;
}

.header-shape {
  position: absolute;
}

.shape-wedge {
  top: var(--layout-zero);
  right: var(--layout-zero);
  width: var(--layout-size-wedge-width);
  height: 100%;
  background: var(--colors-ink);
  clip-path: polygon(46% 0, 100% 0, 100% 100%, 0 100%);
}

.shape-ring {
  top: calc(var(--layout-size-ring) / -3);
  right: 3%;
  width: var(--layout-size-ring);
  height: var(--layout-size-ring);
  box-sizing: border-box;
  border: var(--layout-size-accent-width) solid var(--colors-accent);
  border-radius: 50%;
}

.shape-disc {
  bottom: calc(var(--layout-size-header-cut) + var(--layout-padding-header-bottom));
  right: 11%;
  width: var(--layout-size-disc);
  height: var(--layout-size-disc);
  border-radius: 50%;
  background: var(--colors-accent);
}

.header-content {
  position: relative;
  max-width: var(--layout-size-header-content-width);
}

/* Columns */
.cv-body {
  display: flex;
  align-items: flex-start;
  gap: var(--layout-spacing-column-gap);
}

.cv-main {
  flex: auto;
  min-width: var(--layout-zero);
}

.cv-sidebar {
  order: -1;
  flex: none;
  width: var(--layout-size-sidebar-width);
  box-sizing: border-box;
  padding: var(--layout-padding-sidebar);
  background: var(--colors-background-subtle);
  border-top: var(--layout-size-accent-width) solid var(--colors-primary);
  border-radius: var(--layout-border-radius);
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
  font-size: var(--typography-font-size-small);
}

/* No sidebar sections: the main column takes the full width */
.cv-sidebar:not(:has(.cv-section)) {
  display: none;
}

.cv-section {
  margin: var(--layout-zero) var(--layout-zero) var(--layout-spacing-between-sections);
}

.cv-main .cv-section:last-of-type,
.cv-sidebar .cv-section:last-of-type {
  margin-bottom: var(--layout-zero);
}

/* Type */
h1, h2, h3, p, ul {
  margin: var(--layout-zero);
  padding: var(--layout-zero);
}

h2 {
  display: flex;
  align-items: center;
  gap: var(--layout-size-title-gap);
  margin-bottom: var(--layout-spacing-below-section-title);
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-section-title);
  font-weight: var(--typography-font-weight-headings);
  line-height: var(--typography-line-height-headings);
  letter-spacing: var(--typography-letter-spacing-headings);
  text-transform: uppercase;
  color: var(--colors-text-headings);
}

h2::before {
  content: '';
  flex: none;
  width: var(--layout-size-title-marker);
  height: var(--layout-size-title-marker);
  background: var(--colors-primary);
  transform: rotate(45deg);
}

h2::after {
  content: '';
  flex: auto;
  border-top: var(--layout-size-rule-width) solid var(--colors-border-strong);
}

h3 {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-item-title);
  font-weight: var(--typography-font-weight-headings);
  line-height: var(--typography-line-height-headings);
  color: var(--colors-text-headings);
}

p {
  font-size: var(--typography-font-size-body);
  color: var(--colors-text-body);
}

a {
  color: var(--colors-text-muted);
  text-decoration: underline;
  overflow-wrap: anywhere;
}

.item-subtitle {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--layout-spacing-chip-gap);
  margin-top: var(--layout-spacing-inside-item);
  font-size: var(--typography-font-size-item-subtitle);
  line-height: var(--typography-line-height-compact);
  color: var(--colors-text-muted);
}

.item-subtitle > span:first-child {
  font-weight: var(--typography-font-weight-emphasis);
  color: var(--colors-primary);
}

.item-subtitle > span + span::before {
  content: '\\00b7';
  margin-right: var(--layout-spacing-chip-gap);
  color: var(--colors-text-muted);
}

.item-date {
  font-size: var(--typography-font-size-meta);
}

.item-description {
  margin-top: var(--layout-spacing-inside-item);
}

.meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--layout-spacing-chip-gap);
  margin-top: var(--layout-spacing-chip-gap);
}

.meta-row:not(:has(*)) {
  display: none;
}

.date-range,
.meta-chip {
  display: inline-block;
  padding: var(--layout-padding-chip-vertical) var(--layout-padding-chip-horizontal);
  border: var(--layout-size-rule-width) solid var(--colors-border-strong);
  border-radius: var(--layout-pill-radius);
  background: var(--colors-background);
  font-size: var(--typography-font-size-meta);
  font-weight: var(--typography-font-weight-emphasis);
  line-height: var(--typography-line-height-compact);
  color: var(--colors-ink);
  white-space: nowrap;
}

.experience-item .date-range,
.volunteer-item .date-range {
  margin-top: var(--layout-spacing-chip-gap);
}

.meta-label {
  margin-right: var(--layout-spacing-chip-gap);
  font-size: var(--typography-font-size-label);
  font-weight: var(--typography-font-weight-headings);
  letter-spacing: var(--typography-letter-spacing-labels);
  text-transform: uppercase;
  color: var(--colors-text-muted);
}

.link-line {
  margin-top: var(--layout-spacing-inside-item);
  font-size: var(--typography-font-size-meta);
  line-height: var(--typography-line-height-compact);
}

.highlights-list {
  list-style: none;
  margin-top: var(--layout-spacing-chip-gap);
}

.highlight-item {
  position: relative;
  padding-left: var(--layout-padding-list-indent);
  margin-bottom: var(--layout-spacing-between-bullets);
}

.highlight-item:last-child {
  margin-bottom: var(--layout-zero);
}

.highlight-item::before {
  content: '';
  position: absolute;
  left: var(--layout-zero);
  top: calc((1em * var(--typography-line-height-body) - var(--layout-size-bullet)) / 2);
  width: var(--layout-size-bullet);
  height: var(--layout-size-bullet);
  background: var(--colors-primary);
  transform: rotate(45deg);
}

.education-item,
.award-item,
.publication-item,
.experience-item,
.volunteer-item,
.project-item,
.certification-item,
.language-item,
.skill-category {
  margin-bottom: var(--layout-spacing-between-items);
}

.education-item:last-child,
.award-item:last-child,
.publication-item:last-child,
.volunteer-item:last-child,
.project-item:last-child,
.certification-item:last-child,
.language-item:last-child,
.skill-category:last-child {
  margin-bottom: var(--layout-zero);
}`;

const sectionCss = {
  about_me: `.about-section {
  margin: var(--layout-zero);
}

.name {
  font-family: var(--typography-font-family-name);
  font-size: var(--typography-font-size-name);
  font-weight: var(--typography-font-weight-name);
  line-height: var(--typography-line-height-headings);
  letter-spacing: var(--typography-letter-spacing-name);
  color: var(--colors-text-on-primary);
}

.role {
  display: flex;
  align-items: center;
  gap: var(--layout-size-title-gap);
  margin-top: var(--layout-spacing-between-items);
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-role);
  font-weight: var(--typography-font-weight-role);
  letter-spacing: var(--typography-letter-spacing-role);
  text-transform: uppercase;
  color: var(--colors-text-on-primary);
}

.role::before {
  content: '';
  flex: none;
  width: var(--layout-size-role-bar-width);
  height: var(--layout-size-role-bar-height);
  background: var(--colors-accent);
}

.contact-info {
  display: flex;
  flex-wrap: wrap;
  gap: var(--layout-spacing-contact-row-gap) var(--layout-spacing-contact-column-gap);
  margin-top: var(--layout-spacing-between-items);
  list-style: none;
}

.contact-item {
  font-size: var(--typography-font-size-contact);
  line-height: var(--typography-line-height-compact);
  color: var(--colors-text-on-primary);
}

.contact-label {
  margin-right: var(--layout-spacing-chip-gap);
  font-size: var(--typography-font-size-label);
  font-weight: var(--typography-font-weight-headings);
  letter-spacing: var(--typography-letter-spacing-labels);
  text-transform: uppercase;
}

.contact-label::after {
  content: ':';
}`,

  summary: `.summary-text {
  padding-left: var(--layout-padding-summary-indent);
  border-left: var(--layout-size-accent-width) solid var(--colors-primary);
  font-size: var(--typography-font-size-summary);
  line-height: var(--typography-line-height-body);
  color: var(--colors-text-headings);
}`,

  experience: `.experience-item {
  position: relative;
  margin-left: calc(var(--layout-size-marker) / 2);
  padding-left: var(--layout-padding-timeline-indent);
  padding-bottom: var(--layout-spacing-between-items);
  margin-bottom: var(--layout-zero);
  border-left: var(--layout-size-line-width) solid var(--colors-border-strong);
}

.experience-item:last-of-type {
  padding-bottom: var(--layout-zero);
  border-left-color: transparent;
}

.timeline-marker {
  position: absolute;
  left: calc((var(--layout-size-line-width) + var(--layout-size-marker)) / -2);
  top: var(--layout-size-marker-top);
  box-sizing: border-box;
  width: var(--layout-size-marker);
  height: var(--layout-size-marker);
  border: var(--layout-size-accent-width) solid var(--colors-primary);
  border-radius: 50%;
  background: var(--colors-background);
}

.experience-item:first-of-type .timeline-marker {
  background: var(--colors-primary);
}`,

  education: `.education-item {
  padding-left: var(--layout-padding-summary-indent);
  border-left: var(--layout-size-accent-width) solid var(--colors-accent);
}`,

  projects: `.project-item {
  padding: var(--layout-padding-card);
  border-left: var(--layout-size-accent-width) solid var(--colors-primary);
  border-radius: var(--layout-border-radius);
  background: var(--colors-background-subtle);
}

.tech-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--layout-spacing-chip-gap);
  margin-top: var(--layout-spacing-between-bullets);
  padding-top: var(--layout-spacing-chip-gap);
  border-top: var(--layout-size-rule-width) solid var(--colors-border);
}

.tech-tag {
  padding: var(--layout-padding-chip-vertical) var(--layout-padding-chip-horizontal);
  border-radius: var(--layout-border-radius);
  background: var(--colors-ink);
  font-size: var(--typography-font-size-meta);
  line-height: var(--typography-line-height-compact);
  color: var(--colors-text-on-primary);
}`,

  awards: `.award-item {
  padding-left: var(--layout-padding-summary-indent);
  border-left: var(--layout-size-accent-width) solid var(--colors-accent);
}`,

  publications: `.publication-item {
  padding-left: var(--layout-padding-summary-indent);
  border-left: var(--layout-size-accent-width) solid var(--colors-border-strong);
}`,

  volunteer_experience: `.volunteer-item {
  padding-left: var(--layout-padding-summary-indent);
  border-left: var(--layout-size-accent-width) solid var(--colors-border-strong);
}

.cause {
  font-style: italic;
}`,

  skills: `.skills-summary {
  margin-bottom: var(--layout-spacing-between-items);
  font-size: var(--typography-font-size-small);
  line-height: var(--typography-line-height-compact);
  color: var(--colors-text-muted);
}

.category-name {
  margin-bottom: var(--layout-spacing-chip-gap);
  font-size: var(--typography-font-size-label);
  letter-spacing: var(--typography-letter-spacing-labels);
  text-transform: uppercase;
  color: var(--colors-ink);
}

.skill-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--layout-spacing-chip-gap);
}

.skill-pill {
  padding: var(--layout-padding-pill-vertical) var(--layout-padding-pill-horizontal);
  border: var(--layout-size-rule-width) solid var(--colors-primary);
  border-radius: var(--layout-pill-radius);
  background: var(--colors-background);
  font-size: var(--typography-font-size-pill);
  font-weight: var(--typography-font-weight-emphasis);
  line-height: var(--typography-line-height-compact);
  color: var(--colors-ink);
}`,

  languages: `.language-item {
  display: flex;
  flex-direction: column;
  gap: var(--layout-spacing-inside-item);
}

.language-name {
  font-weight: var(--typography-font-weight-emphasis);
  color: var(--colors-ink);
}

.language-proficiency {
  font-size: var(--typography-font-size-meta);
  line-height: var(--typography-line-height-compact);
  color: var(--colors-text-muted);
}`,

  certifications: `.certification-item h3 {
  font-size: var(--typography-font-size-item-subtitle);
}

.cert-meta {
  margin-top: var(--layout-spacing-inside-item);
  font-size: var(--typography-font-size-meta);
  line-height: var(--typography-line-height-compact);
  color: var(--colors-text-muted);
}

.certification-item .item-subtitle {
  font-size: var(--typography-font-size-small);
}

.certification-item + .certification-item {
  padding-top: var(--layout-spacing-between-items);
  border-top: var(--layout-size-rule-width) solid var(--colors-border-strong);
}`,
};

export const corporate_creative_fusionData = {
  seed_key: 'corporate-creative-fusion',
  name: 'Corporate Creative Fusion',
  description: `A confident, expressive CV for marketing, design and product people: a bold full-bleed colour header with geometric shapes and a diagonal cut, a light sidebar with skills as pills, and a timeline with markers for experience. Distinctive and memorable, yet easy to scan and readable in grayscale.`,
  styleIds: ['corporate', 'creative', 'elegant'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,

  style_variables: styleVariables,
  // The persona its previews show: made for marketing, design and product people
  sample_persona: { persona: 'sofia-martinez' },
  is_public: true,
};
