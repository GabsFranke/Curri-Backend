import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

const layoutHtml = `<div class="cv-container">
  {{#> section "about_me"}}{{/section}}
  <div class="cv-body">
    <div class="cv-main">
      {{#> section "summary"}}{{/section}}
      {{#> section "experience"}}{{/section}}
      {{#> section "education"}}{{/section}}
      {{#> section "projects"}}{{/section}}
      {{#> section "publications"}}{{/section}}
      {{#> section "volunteer_experience"}}{{/section}}
    </div>
    <div class="cv-side">
      {{#> section "skills"}}{{/section}}
      {{#> section "languages"}}{{/section}}
      {{#> section "certifications"}}{{/section}}
      {{#> section "awards"}}{{/section}}
    </div>
  </div>
</div>
`;

const sections = {
  about_me: `<header class="hero">
  <svg class="hero-art" viewBox="0 0 240 200" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
    <circle class="art-hill-back" cx="190" cy="232" r="112"></circle>
    <circle class="art-hill-front" cx="70" cy="255" r="100"></circle>
    <circle class="art-sun-ring" cx="135" cy="68" r="46"></circle>
    <circle class="art-sun" cx="135" cy="68" r="30"></circle>
    <path class="art-stem" d="M208 126 C 205 106 210 92 208 66"></path>
    <ellipse class="art-leaf" cx="197" cy="102" rx="13" ry="6" transform="rotate(-35 197 102)"></ellipse>
    <ellipse class="art-leaf" cx="219" cy="90" rx="13" ry="6" transform="rotate(35 219 90)"></ellipse>
    <ellipse class="art-leaf" cx="198" cy="78" rx="11" ry="5" transform="rotate(-40 198 78)"></ellipse>
    <circle class="art-leaf" cx="208" cy="62" r="6"></circle>
    <circle class="art-sand" cx="55" cy="38" r="6"></circle>
    <circle class="art-sand" cx="92" cy="112" r="3"></circle>
    <circle class="art-sand" cx="22" cy="92" r="4"></circle>
    <circle class="art-sand" cx="228" cy="26" r="5"></circle>
    <circle class="art-sand" cx="182" cy="24" r="3"></circle>
  </svg>
  <div class="hero-top">
    <div class="hero-text">
      <h1 class="name">{{about_me.full_name}}</h1>
      {{#if about_me.target_job_title}}<p class="role">{{about_me.target_job_title}}</p>{{/if}}
    </div>
  </div>
  {{#if (or about_me.email about_me.phone about_me.address about_me.links)}}
  <ul class="contact">
    {{#if about_me.email}}<li class="chip"><a href="mailto:{{about_me.email}}">{{about_me.email}}</a></li>{{/if}}
    {{#if about_me.phone}}<li class="chip">{{about_me.phone}}</li>{{/if}}
    {{#if about_me.address}}<li class="chip">{{about_me.address}}</li>{{/if}}
    {{#each about_me.links}}<li class="chip">{{key}}: <a href="{{value}}">{{value}}</a></li>{{/each}}
  </ul>
  {{/if}}
</header>
`,
  awards: `<section class="cv-section side-card awards-section">
  <h3 class="section-title">{{section_metadata.awards.title}}</h3>
  {{#each awards as |award|}}
    <div class="award-item small-item">
      <h4 class="small-title">{{award.name}}</h4>
      <div class="small-meta">{{award.awarding_body}}</div>
      {{#if award.date_awarded}}<div class="small-meta">{{formatDate award.date_awarded}}</div>{{/if}}
      {{#if award.description}}<p class="small-text">{{award.description}}</p>{{/if}}
    </div>
  {{/each}}
</section>
`,
  certifications: `<section class="cv-section side-card certifications-section">
  <h3 class="section-title">{{section_metadata.certifications.title}}</h3>
  {{#each certifications as |cert|}}
    <div class="certification-item small-item">
      <h4 class="small-title">{{cert.name}}</h4>
      <div class="small-meta">{{cert.issuing_organization}}</div>
      {{#if cert.date_obtained}}<div class="small-meta">{{formatDate cert.date_obtained}}{{#if cert.expiration_date}} - {{formatDate cert.expiration_date}}{{/if}}</div>{{/if}}
      {{#if cert.credential_id}}<div class="small-meta">ID: {{cert.credential_id}}</div>{{/if}}
      {{#if cert.credential_url}}<div class="small-meta"><a href="{{cert.credential_url}}">{{cert.credential_url}}</a></div>{{/if}}
    </div>
  {{/each}}
</section>
`,
  education: `<section class="cv-section education-section">
  <h3 class="section-title">{{section_metadata.education.title}}</h3>
  {{#each education as |edu|}}
    <div class="education-item timeline-item">
      <h4 class="item-title">{{edu.degree_name}}{{#if edu.field_of_study}}, {{edu.field_of_study}}{{/if}}</h4>
      <div class="item-subtitle">{{edu.institution_name}}</div>
      <div class="item-dates"><span class="date-pill">{{#if edu.start_date}}{{formatDate edu.start_date}}{{/if}}{{#if edu.end_date}} - {{formatDate edu.end_date}}{{/if}}</span>{{#if edu.gpa}}<span class="date-pill gpa-pill">{{edu.gpa}}</span>{{/if}}</div>
      {{#if edu.description}}<p class="item-description">{{edu.description}}</p>{{/if}}
    </div>
  {{/each}}
</section>
`,
  experience: `<section class="cv-section experience-section">
  <h3 class="section-title">{{section_metadata.experience.title}}</h3>
  {{#each experience as |job|}}
    <div class="experience-item timeline-item">
      <h4 class="item-title">{{job.job_title}}</h4>
      <div class="item-subtitle">{{job.company_name}}{{#if job.location}} · {{job.location}}{{/if}}</div>
      <div class="item-dates"><span class="date-pill">{{formatDate job.start_date}}{{#if job.end_date}} - {{formatDate job.end_date}}{{/if}}</span></div>
      {{#if job.description}}<p class="item-description">{{job.description}}</p>{{/if}}
      {{#if job.highlights}}
        <ul class="highlights-list">
          {{#each job.highlights}}<li>{{this}}</li>{{/each}}
        </ul>
      {{/if}}
    </div>
  {{/each}}
</section>
`,
  languages: `<section class="cv-section side-card languages-section">
  <h3 class="section-title">{{section_metadata.languages.title}}</h3>
  {{#each languages as |lang|}}
    <div class="language-item">
      <span class="language-name">{{lang.language_name}}</span>
      {{#if lang.proficiency}}<span class="language-level">{{lang.proficiency}}</span>{{/if}}
    </div>
  {{/each}}
</section>
`,
  projects: `<section class="cv-section projects-section">
  <h3 class="section-title">{{section_metadata.projects.title}}</h3>
  {{#each projects as |project|}}
    <div class="project-item timeline-item">
      <h4 class="item-title">{{project.project_name}}</h4>
      {{#if project.role}}<div class="item-subtitle">{{project.role}}</div>{{/if}}
      {{#if (or project.start_date project.end_date)}}
        <div class="item-dates"><span class="date-pill">{{#if project.start_date}}{{formatDate project.start_date}}{{/if}}{{#if project.end_date}} - {{formatDate project.end_date}}{{/if}}</span></div>
      {{/if}}
      {{#if project.description}}<p class="item-description">{{project.description}}</p>{{/if}}
      {{#if project.highlights}}
        <ul class="highlights-list">
          {{#each project.highlights}}<li>{{this}}</li>{{/each}}
        </ul>
      {{/if}}
      {{#if project.technologies_used}}
        <div class="chip-row">
          {{#each project.technologies_used}}<span class="tag">{{this}}</span>{{/each}}
        </div>
      {{/if}}
      {{#if (or project.project_url project.repository_url)}}
        <div class="item-links">
          {{#if project.project_url}}<a href="{{project.project_url}}">{{project.project_url}}</a>{{/if}}
          {{#if project.repository_url}}<a href="{{project.repository_url}}">{{project.repository_url}}</a>{{/if}}
        </div>
      {{/if}}
    </div>
  {{/each}}
</section>
`,
  publications: `<section class="cv-section publications-section">
  <h3 class="section-title">{{section_metadata.publications.title}}</h3>
  {{#each publications as |pub|}}
    <div class="publication-item timeline-item">
      <h4 class="item-title">{{pub.title}}</h4>
      <div class="item-subtitle">{{pub.publisher_or_conference}}</div>
      {{#if pub.publication_date}}<div class="item-dates"><span class="date-pill">{{formatDate pub.publication_date}}</span></div>{{/if}}
      {{#if pub.description}}<p class="item-description">{{pub.description}}</p>{{/if}}
      {{#if pub.url}}<div class="item-links"><a href="{{pub.url}}">{{pub.url}}</a></div>{{/if}}
    </div>
  {{/each}}
</section>
`,
  skills: `<section class="cv-section side-card skills-section">
  <h3 class="section-title">{{section_metadata.skills.title}}</h3>
  {{#if skills.summary_text}}<p class="skills-summary">{{skills.summary_text}}</p>{{/if}}
  {{#each skills.categorized as |category|}}
    <div class="skill-category">
      <h4 class="category-title">{{category.category_name}}</h4>
      <div class="chip-row">
        {{#each category.skill_list as |skill|}}<span class="tag">{{skill}}</span>{{/each}}
      </div>
    </div>
  {{/each}}
</section>
`,
  summary: `<section class="cv-section summary-section">
  <h3 class="section-title">{{section_metadata.summary.title}}</h3>
  <p class="summary-text">{{summary}}</p>
</section>
`,
  volunteer_experience: `<section class="cv-section volunteer-section">
  <h3 class="section-title">{{section_metadata.volunteer_experience.title}}</h3>
  {{#each volunteer_experience as |vol|}}
    <div class="volunteer-item timeline-item">
      <h4 class="item-title">{{vol.role}}</h4>
      <div class="item-subtitle">{{vol.organization_name}}{{#if vol.cause}} · {{vol.cause}}{{/if}}</div>
      {{#if (or vol.start_date vol.end_date)}}
        <div class="item-dates"><span class="date-pill">{{#if vol.start_date}}{{formatDate vol.start_date}}{{/if}}{{#if vol.end_date}} - {{formatDate vol.end_date}}{{/if}}</span></div>
      {{/if}}
      {{#if vol.description}}<p class="item-description">{{vol.description}}</p>{{/if}}
      {{#if vol.highlights}}
        <ul class="highlights-list">
          {{#each vol.highlights}}<li>{{this}}</li>{{/each}}
        </ul>
      {{/if}}
    </div>
  {{/each}}
</section>
`,
};

const globalCss = `:where(.cv-container) :where(h1, h2, h3, h4, h5, h6, p, ul, ol, li, figure) {
  margin: 0;
  padding: 0;
}

:where(.cv-container) :where(ul, ol) {
  list-style: none;
}

.cv-container {
  font-family: var(--typography-font-family-body);
  font-size: var(--typography-font-size-body);
  font-weight: var(--typography-font-weight-body);
  line-height: var(--typography-line-spacing-paragraph);
  color: var(--colors-text-body);
}

.cv-container a {
  color: inherit;
  text-decoration: none;
  overflow-wrap: anywhere;
}

/* ---------- Hero ---------- */
.hero {
  position: relative;
  overflow: hidden;
  background: var(--colors-theme-secondary);
  color: var(--colors-text-on-hero);
  border-radius: var(--layout-radius-hero);
  padding: var(--layout-spacing-hero-padding);
  margin-bottom: var(--layout-spacing-hero-gap-below);
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}

.hero-art {
  position: absolute;
  right: 0;
  bottom: 0;
  width: var(--layout-spacing-hero-art-width);
  height: 100%;
  overflow: visible;
  pointer-events: none;
}

.art-hill-back { fill: var(--colors-illustration-hill-back); }
.art-hill-front { fill: var(--colors-illustration-hill-front); }
.art-sun-ring { fill: var(--colors-illustration-sun-ring); opacity: 0.35; }
.art-sun { fill: var(--colors-illustration-sun); }
.art-stem { fill: none; stroke: var(--colors-illustration-leaf); stroke-width: 3; stroke-linecap: round; }
.art-leaf { fill: var(--colors-illustration-leaf); }
.art-sand { fill: var(--colors-illustration-sand); opacity: 0.8; }

.hero-top {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  min-height: var(--layout-spacing-hero-height);
}

.hero-text {
  max-width: calc(100% - var(--layout-spacing-hero-art-width) + 12mm);
}

.name {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-page-title);
  font-weight: var(--typography-font-weight-headings);
  line-height: var(--typography-line-spacing-headings);
  color: var(--colors-text-on-hero);
  overflow-wrap: anywhere;
}

.role {
  margin-top: var(--layout-margins-role-top);
  font-size: var(--typography-font-size-role);
  font-weight: var(--typography-font-weight-emphasis);
  color: var(--colors-theme-hero-role);
}

.contact {
  position: relative;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  gap: var(--layout-spacing-chip-gap);
  margin-top: var(--layout-spacing-chip-gap);
  max-width: calc(100% - 8mm);
}

.chip {
  display: inline-block;
  padding: var(--layout-spacing-chip-padding-vertical) var(--layout-spacing-chip-padding-horizontal);
  border-radius: var(--layout-radius-chip);
  background: var(--colors-theme-hero-contact-background);
  color: var(--colors-text-on-hero);
  font-size: var(--typography-font-size-small);
  line-height: 1.4;
}

/* ---------- Body columns ---------- */
.cv-body {
  display: flex;
  align-items: flex-start;
  gap: var(--layout-spacing-column-gap);
}

.cv-main {
  flex: 1 1 0;
  min-width: 0;
  padding-left: var(--layout-padding-timeline-offset);
}

.cv-side {
  flex: 0 0 var(--layout-spacing-sidebar-width);
  width: var(--layout-spacing-sidebar-width);
  min-width: 0;
}

/* ---------- Sections ---------- */
.cv-section {
  margin-bottom: var(--layout-spacing-between-sections);
}

.section-title {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: var(--layout-margins-below-section-title);
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-section-header);
  font-weight: var(--typography-font-weight-headings);
  line-height: var(--typography-line-spacing-headings);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--colors-text-headings);
}

.section-title::before {
  content: "";
  flex: 0 0 auto;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--colors-theme-accent);
  box-shadow: 0 0 0 4px var(--colors-theme-accent-soft);
  position: relative;
  left: -5px;
}

.side-card .section-title::before {
  left: 0;
}

.summary-text {
  padding: 14px 18px;
  border-radius: var(--layout-radius-card);
  background: var(--colors-theme-accent-soft);
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}

/* ---------- Timeline items ---------- */
.timeline-item {
  position: relative;
  margin-bottom: var(--layout-margins-between-items);
  padding-left: var(--layout-padding-timeline-left);
  border-left: 2px solid var(--colors-theme-divider);
}

.timeline-item::before {
  content: "";
  position: absolute;
  left: -7px;
  top: 4px;
  width: 12px;
  height: 12px;
  box-sizing: border-box;
  border-radius: 50%;
  background: var(--colors-background-page);
  border: 3px solid var(--colors-theme-accent);
}

.item-title {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-item-title);
  font-weight: var(--typography-font-weight-emphasis);
  line-height: var(--typography-line-spacing-headings);
  color: var(--colors-text-headings);
}

.item-subtitle {
  margin-top: var(--layout-margins-below-item-title);
  font-size: var(--typography-font-size-item-subtitle);
  font-weight: var(--typography-font-weight-emphasis);
  color: var(--colors-text-subtle);
}

.item-dates {
  display: flex;
  flex-wrap: wrap;
  gap: var(--layout-spacing-chip-gap);
  margin-top: 6px;
}

.date-pill {
  display: inline-block;
  padding: 1px 10px;
  border-radius: var(--layout-radius-chip);
  background: var(--colors-theme-secondary-soft);
  color: var(--colors-theme-secondary);
  font-size: var(--typography-font-size-small);
  font-weight: var(--typography-font-weight-emphasis);
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}

.item-description {
  margin-top: var(--layout-margins-item-description-top);
}

.highlights-list {
  margin-top: var(--layout-margins-item-description-top);
}

.highlights-list li {
  position: relative;
  padding-left: var(--layout-padding-highlights-left);
  margin-bottom: var(--layout-margins-highlight-item-bottom);
}

.highlights-list li:last-child {
  margin-bottom: 0;
}

.highlights-list li::before {
  content: "";
  position: absolute;
  left: 2px;
  top: 0.62em;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--colors-theme-accent);
}

.item-links {
  display: flex;
  flex-direction: column;
  margin-top: 6px;
  font-size: var(--typography-font-size-small);
  color: var(--colors-theme-secondary);
}

/* ---------- Tags ---------- */
.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--layout-spacing-chip-gap);
  margin-top: var(--layout-margins-item-description-top);
}

.tag {
  display: inline-block;
  padding: var(--layout-spacing-chip-padding-vertical) var(--layout-spacing-chip-padding-horizontal);
  border-radius: var(--layout-radius-chip);
  background: var(--colors-theme-secondary-soft);
  color: var(--colors-theme-secondary);
  font-size: var(--typography-font-size-small);
  font-weight: var(--typography-font-weight-emphasis);
  line-height: 1.4;
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}

/* ---------- Sidebar cards ---------- */
.side-card {
  position: relative;
  overflow: hidden;
  padding: var(--layout-spacing-sidebar-card-padding);
  margin-bottom: var(--layout-spacing-sidebar-card-gap);
  border-radius: var(--layout-radius-card);
  background: var(--colors-theme-accent-soft);
  -webkit-box-decoration-break: clone;
  box-decoration-break: clone;
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}

.side-card::after {
  content: "";
  position: absolute;
  top: -16px;
  right: -16px;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  background: var(--colors-illustration-sand);
  opacity: 0.55;
  pointer-events: none;
}

.side-card .section-title {
  position: relative;
  z-index: 1;
  padding-right: 20px;
  font-size: var(--typography-font-size-item-subtitle);
}

.skills-section {
  background: var(--colors-theme-secondary-soft);
}

.skills-section::after {
  background: var(--colors-illustration-leaf);
}

.skills-section .tag {
  background: var(--colors-background-tag-on-card);
  border: 1px solid var(--colors-theme-divider);
}

.skills-summary {
  font-size: var(--typography-font-size-small);
  margin-bottom: var(--layout-margins-category-title-bottom);
}

.skill-category {
  margin-bottom: var(--layout-margins-skill-category-bottom);
}

.skill-category:last-child {
  margin-bottom: 0;
}

.category-title {
  font-size: var(--typography-font-size-small);
  font-weight: var(--typography-font-weight-emphasis);
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--colors-text-subtle);
}

.skill-category .chip-row {
  margin-top: var(--layout-margins-category-title-bottom);
}

.language-item {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 6px;
}

.language-item:last-child {
  margin-bottom: 0;
}

.language-name {
  font-weight: var(--typography-font-weight-emphasis);
  color: var(--colors-text-headings);
}

.language-level {
  font-size: var(--typography-font-size-small);
  color: var(--colors-text-subtle);
  text-align: right;
}

.small-item {
  margin-bottom: var(--layout-margins-skill-category-bottom);
}

.small-item:last-child {
  margin-bottom: 0;
}

.small-title {
  font-size: var(--typography-font-size-item-subtitle);
  font-weight: var(--typography-font-weight-emphasis);
  line-height: var(--typography-line-spacing-headings);
  color: var(--colors-text-headings);
}

.small-meta {
  font-size: var(--typography-font-size-small);
  color: var(--colors-text-subtle);
  overflow-wrap: anywhere;
}

.small-meta a {
  font-size: var(--typography-font-size-address);
  letter-spacing: -0.01em;
}

.small-text {
  margin-top: 4px;
  font-size: var(--typography-font-size-small);
}
`;

const sectionCss = {
};

export const sunrise_hillsData = {
  seed_key: 'sunrise-hills',
  name: 'Sunrise Hills',
  description: 'A friendly, rounded design with an illustrated sunrise-and-hills header, pill-shaped chips, soft cards and a dotted timeline.',
  styleIds: ['creative', 'organic'],

  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,

  style_variables: styleVariables,
  // The persona its previews show: a friendly, illustrated design that suits someone early in their career
  sample_persona: { persona: 'chloe-dubois' },
  is_public: true,
};
