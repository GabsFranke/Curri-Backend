import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// NEW ARCHITECTURE: Layout HTML (structure with section placeholders)
const layoutHtml = `<div class="cv-container">
  <div class="corner-accent top-right"></div>
  
  <header class="cv-header">
    <div class="accent-bar"></div>
    {{#> section "about_me"}}{{/section}}
  </header>
  
  <main class="cv-body">
    <div class="cv-main">
      {{#> section "summary"}}{{/section}}
      {{#> section "experience"}}{{/section}}
      {{#> section "education"}}{{/section}}
      {{#> section "projects"}}{{/section}}
      {{#> section "awards"}}{{/section}}
      {{#> section "publications"}}{{/section}}
      {{#> section "volunteer_experience"}}{{/section}}
    </div>
    
    <aside class="cv-sidebar">
      {{#> section "skills"}}{{/section}}
      {{#> section "languages"}}{{/section}}
      {{#> section "certifications"}}{{/section}}
    </aside>
  </main>
  
  <div class="corner-accent bottom-left"></div>
</div>`;

// NEW ARCHITECTURE: Section content (individual section HTML)
const sections = {
  "awards": "<h2 data-editable=\"\" data-path=\"section_metadata.awards.title\">{{section_metadata.awards.title}}</h2>\n{{#each awards}}<div class=\"award-item\" data-deletable-item=\"\">\n  <h3 data-editable=\"\" data-path=\"awards.{{@index}}.name\">{{name}}</h3>\n  <div class=\"awarding-body\" data-editable=\"\" data-path=\"awards.{{@index}}.awarding_body\">{{awarding_body}}</div>\n  <div class=\"award-date\" data-editable=\"\" data-path=\"awards.{{@index}}.date_awarded\">{{date_awarded}}</div>\n</div>{{/each}}",
  "skills": "<h2 data-editable=\"\" data-path=\"section_metadata.skills.title\">{{section_metadata.skills.title}}</h2>\n{{#if skills.summary_text}}\n<p class=\"skills-summary\" data-editable=\"\" data-path=\"skills.summary_text\">{{skills.summary_text}}</p>\n{{/if}}\n{{#if skills.categorized}}\n{{#each skills.categorized}}\n<div class=\"skill-category\" data-deletable-item=\"\">\n  <h3 class=\"category-name\" data-editable=\"\" data-path=\"skills.categorized.{{@index}}.category_name\">{{category_name}}</h3>\n  <div class=\"skill-list\">\n    {{#each skill_list}}\n    <span class=\"skill-tag\" data-editable=\"\" data-path=\"skills.categorized.{{@../index}}.skill_list.{{@index}}\">{{this}}</span>\n    {{/each}}\n  </div>\n</div>\n{{/each}}\n{{/if}}",
  "summary": "<h2 data-editable=\"\" data-path=\"section_metadata.summary.title\">{{section_metadata.summary.title}}</h2>\n<p class=\"summary-text\" data-editable=\"\" data-path=\"summary\">{{summary}}</p>",
  "about_me": "<h1 data-editable=\"\" data-path=\"about_me.full_name\">{{about_me.full_name}}</h1>\n<p class=\"role\" data-editable=\"\" data-path=\"about_me.target_job_title\">{{about_me.target_job_title}}</p>\n<hr class=\"name-divider\">\n\n<div class=\"contact-info\">\n  <div class=\"contact-item\" data-editable=\"\" data-path=\"about_me.email\">{{about_me.email}}</div>\n  <div class=\"contact-item\" data-editable=\"\" data-path=\"about_me.phone\">{{about_me.phone}}</div>\n  <div class=\"contact-item\" data-editable=\"\" data-path=\"about_me.address\">{{about_me.address}}</div>\n  {{#each about_me.links}}<div class=\"contact-item\" data-editable=\"\" data-path=\"about_me.links.{{@index}}.value\" data-deletable-item=\"\">{{value}}</div>{{/each}}\n</div>",
  "projects": "<h2 data-editable=\"\" data-path=\"section_metadata.projects.title\">{{section_metadata.projects.title}}</h2>\n{{#each projects}}<div class=\"project-item\" data-deletable-item=\"\">\n  <h3 data-editable=\"\" data-path=\"projects.{{@index}}.project_name\">{{project_name}}</h3>\n  {{#if role}}<div class=\"project-role\" data-editable=\"\" data-path=\"projects.{{@index}}.role\">{{role}}</div>{{/if}}\n  {{#if start_date}}<div class=\"date-range\">\n    <span data-editable=\"\" data-path=\"projects.{{@index}}.start_date\">{{start_date}}</span>{{#if end_date}}\n    <span> - </span><span data-editable=\"\" data-path=\"projects.{{@index}}.end_date\">{{end_date}}</span>{{/if}}\n  </div>{{/if}}\n  {{#if project_url}}<div class=\"project-url\">\n    <a href=\"{{project_url}}\" target=\"_blank\" data-editable=\"\" data-path=\"projects.{{@index}}.project_url\">{{project_url}}</a>\n  </div>{{/if}}\n  {{#if repository_url}}<div class=\"repository-url\">\n    <strong>Repository: </strong><a href=\"{{repository_url}}\" target=\"_blank\" data-editable=\"\" data-path=\"projects.{{@index}}.repository_url\">{{repository_url}}</a>\n  </div>{{/if}}\n  {{#if description}}<p class=\"project-description\" data-editable=\"\" data-path=\"projects.{{@index}}.description\">{{description}}</p>{{/if}}\n  {{#if highlights}}<ul class=\"highlights-list\">\n    {{#each highlights}}<li data-deletable-item=\"\" data-path=\"projects.{{@../index}}.highlights.{{@index}}\">\n      <span data-editable=\"\" data-path=\"projects.{{@../index}}.highlights.{{@index}}\">{{this}}</span>\n    </li>{{/each}}\n  </ul>{{/if}}\n  {{#if technologies_used}}<div class=\"technologies-used\">\n    <strong>Technologies: </strong>\n    {{#each technologies_used}}<span class=\"tech-tag\" data-deletable-item=\"\" data-path=\"projects.{{@../index}}.technologies_used.{{@index}}\">\n      <span data-editable=\"\" data-path=\"projects.{{@../index}}.technologies_used.{{@index}}\">{{this}}</span>{{#unless @last}}, {{/unless}}\n    </span>{{/each}}\n  </div>{{/if}}\n</div>{{/each}}",
  "education": "<h2 data-editable=\"\" data-path=\"section_metadata.education.title\">{{section_metadata.education.title}}</h2>\n{{#each education}}<div class=\"education-item\" data-deletable-item=\"\">\n  <h3 data-editable=\"\" data-path=\"education.{{@index}}.degree_name\">{{degree_name}}</h3>\n  <div class=\"institution-info\">\n    <span class=\"institution\" data-editable=\"\" data-path=\"education.{{@index}}.institution_name\">{{institution_name}}</span>\n    <span class=\"field-of-study\" data-editable=\"\" data-path=\"education.{{@index}}.field_of_study\">{{field_of_study}}</span>\n  </div>\n  <div class=\"date-range\">\n    <span data-editable=\"\" data-path=\"education.{{@index}}.start_date\">{{start_date}}</span>{{#if start_date}}{{#if end_date}}\n    <span> - </span>{{/if}}{{/if}}\n    <span data-editable=\"\" data-path=\"education.{{@index}}.end_date\">{{end_date}}</span>\n  </div>\n  {{#if gpa}}\n  <div class=\"gpa\">\n    <span data-editable=\"\" data-path=\"education.{{@index}}.gpa\">GPA: {{gpa}}</span>\n  </div>\n  {{/if}}\n</div>{{/each}}",
  "languages": "<h2 data-editable=\"\" data-path=\"section_metadata.languages.title\">{{section_metadata.languages.title}}</h2>\n{{#each languages}}<div class=\"language-item\" data-deletable-item=\"\">\n  <span class=\"language-name\" data-editable=\"\" data-path=\"languages.{{@index}}.language_name\">{{language_name}}</span>\n  <span class=\"language-proficiency\" data-editable=\"\" data-path=\"languages.{{@index}}.proficiency\">{{proficiency}}</span>\n</div>{{/each}}",
  "experience": "<h2 data-editable=\"\" data-path=\"section_metadata.experience.title\">{{section_metadata.experience.title}}</h2>\n{{#each experience}}<div class=\"experience-item\" data-deletable-item=\"\">\n  <div class=\"timeline-dot\"></div>\n  <div class=\"experience-content\">\n    <h3 data-editable=\"\" data-path=\"experience.{{@index}}.job_title\">{{job_title}}</h3>\n    <div class=\"company-info\">\n      <span class=\"company\" data-editable=\"\" data-path=\"experience.{{@index}}.company_name\">{{company_name}}</span>\n      <span class=\"location\" data-editable=\"\" data-path=\"experience.{{@index}}.location\">{{location}}</span>\n    </div>\n    <div class=\"date-range\">\n      <span data-editable=\"\" data-path=\"experience.{{@index}}.start_date\">{{start_date}}</span>{{#if start_date}}{{#if end_date}}\n      <span> - </span>{{/if}}{{/if}}\n      <span data-editable=\"\" data-path=\"experience.{{@index}}.end_date\">{{end_date}}</span>\n    </div>\n    <p class=\"job-description\" data-editable=\"\" data-path=\"experience.{{@index}}.description\">{{description}}</p>\n  </div>\n</div>{{/each}}",
  "publications": "<h2 data-editable=\"\" data-path=\"section_metadata.publications.title\">{{section_metadata.publications.title}}</h2>\n{{#each publications}}<div class=\"publication-item\" data-deletable-item=\"\">\n  <h3 data-editable=\"\" data-path=\"publications.{{@index}}.title\">{{title}}</h3>\n  <div class=\"publisher\" data-editable=\"\" data-path=\"publications.{{@index}}.publisher_or_conference\">{{publisher_or_conference}}</div>\n  <div class=\"publication-date\" data-editable=\"\" data-path=\"publications.{{@index}}.publication_date\">{{publication_date}}</div>\n</div>{{/each}}",
  "certifications": "<h2 data-editable=\"\" data-path=\"section_metadata.certifications.title\">{{section_metadata.certifications.title}}</h2>\n{{#each certifications}}<div class=\"certification-item\" data-deletable-item=\"\">\n  <h3 data-editable=\"\" data-path=\"certifications.{{@index}}.name\">{{name}}</h3>\n  <div class=\"certifying-org\" data-editable=\"\" data-path=\"certifications.{{@index}}.issuing_organization\">{{issuing_organization}}</div>\n  <div class=\"certification-date\" data-editable=\"\" data-path=\"certifications.{{@index}}.date_obtained\">{{date_obtained}}</div>\n</div>{{/each}}",
  "volunteer_experience": "<h2 data-editable=\"\" data-path=\"section_metadata.volunteer_experience.title\">{{section_metadata.volunteer_experience.title}}</h2>\n{{#each volunteer_experience}}<div class=\"volunteer-item\" data-deletable-item=\"\">\n  <h3 data-editable=\"\" data-path=\"volunteer_experience.{{@index}}.role\">{{role}}</h3>\n  <div class=\"organization\" data-editable=\"\" data-path=\"volunteer_experience.{{@index}}.organization_name\">{{organization_name}}</div>\n  <div class=\"cause\" data-editable=\"\" data-path=\"volunteer_experience.{{@index}}.cause\">{{cause}}</div>\n  <div class=\"date-range\">\n    <span data-editable=\"\" data-path=\"volunteer_experience.{{@index}}.start_date\">{{start_date}}</span>{{#if start_date}}{{#if end_date}}\n    <span> - </span>{{/if}}{{/if}}\n    <span data-editable=\"\" data-path=\"volunteer_experience.{{@index}}.end_date\">{{end_date}}</span>\n  </div>\n  <p class=\"volunteer-description\" data-editable=\"\" data-path=\"volunteer_experience.{{@index}}.description\">{{description}}</p>\n</div>{{/each}}"
};

// NEW ARCHITECTURE: Global CSS (applies to entire template)
const globalCss = `/* Base Container & Layout */
.cv-container {
  background: var(--colors-background);
  position: relative;
  font-family: var(--typography-font-family-body);
  color: var(--colors-text-body);
  line-height: var(--typography-line-height-body);
}

/* Corner Accents */
.corner-accent {
  position: absolute;
  width: var(--layout-zero);
  height: var(--layout-zero);
  border-style: solid;
}

.corner-accent.top-right {
  top: 0;
  right: 0;
  border-width: var(--layout-zero) var(--layout-corner-accent-size) var(--layout-corner-accent-size) var(--layout-zero);
  border-color: transparent var(--colors-primary) transparent transparent;
}

.corner-accent.bottom-left {
  bottom: 0;
  left: 0;
  border-width: var(--layout-corner-accent-size) var(--layout-zero) var(--layout-zero) var(--layout-corner-accent-size);
  border-color: transparent transparent transparent var(--colors-primary);
}

/* Header */
.cv-header {
  text-align: center;
  margin-bottom: var(--layout-spacing-sections);
  padding: var(--layout-spacing-sections) var(--layout-zero);
}

.accent-bar {
  width: var(--layout-accent-bar-width-container);
  height: var(--layout-accent-bar-horizontal);
  background: var(--colors-primary);
  margin: var(--layout-zero) auto var(--layout-spacing-items);
}

/* Two-Column Layout - Inverted */
.cv-body {
  display: grid;
  grid-template-columns: 1.857fr 1fr;
  gap: var(--layout-spacing-sections);
  margin-bottom: var(--layout-spacing-sections);
}

/* Typography */
h1 {
  font-family: var(--typography-font-family-name);
  font-size: var(--typography-font-size-name);
  font-weight: var(--typography-font-weight-name);
  color: var(--colors-text-primary);
  margin: var(--layout-zero) var(--layout-zero) var(--layout-spacing-tight);
  line-height: var(--typography-line-height-headings);
}

.role {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-role);
  font-weight: var(--typography-font-weight-role);
  color: var(--colors-text-role);
  margin: var(--layout-zero) var(--layout-zero) var(--layout-spacing-items);
}

.name-divider {
  width: var(--layout-name-divider-width);
  height: var(--layout-accent-bar-horizontal);
  background: var(--colors-primary);
  border: none;
  margin: var(--layout-spacing-items) auto var(--layout-zero);
}

h2 {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-section-headers);
  font-weight: var(--typography-font-weight-headings);
  color: var(--colors-text-primary);
  text-transform: uppercase;
  letter-spacing: var(--typography-letter-spacing-headings);
  margin: var(--layout-zero) var(--layout-zero) var(--layout-spacing-items);
  line-height: var(--typography-line-height-headings);
}

h3 {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-subheaders);
  font-weight: var(--typography-font-weight-headings);
  color: var(--colors-text-primary);
  margin: var(--layout-zero) var(--layout-zero) var(--layout-spacing-tight);
  line-height: var(--typography-line-height-headings);
}

p {
  font-size: var(--typography-font-size-body);
  margin: var(--layout-zero) var(--layout-zero) var(--layout-spacing-items);
  color: var(--colors-text-body);
}

/* Common Elements */
.date-range {
  font-size: var(--typography-font-size-small);
  color: var(--colors-text-muted);
  margin-bottom: var(--layout-spacing-tight);
}

/* Global spacing improvements for all arrays and sections */
article,
.project-item,
.certification-item,
.award-item,
.publication-item,
.volunteer-item {
  margin-bottom: calc(var(--layout-spacing-items) * 1.5);
}

article:last-child,
.project-item:last-child,
.certification-item:last-child,
.award-item:last-child,
.publication-item:last-child,
.volunteer-item:last-child {
  margin-bottom: var(--layout-zero);
}

/* Responsive Design */
@media (max-width: 768px) {
  .cv-body {
    grid-template-columns: 1fr;
  }
}`;

// NEW ARCHITECTURE: Section-specific CSS
const sectionCss = {
  "skills": "/* Skills Section Styling */\n.skills-summary {\n  font-size: var(--typography-font-size-body);\n  line-height: var(--typography-line-height-body);\n  margin-bottom: var(--layout-spacing-items);\n}\n\n.skill-category {\n  margin-bottom: var(--layout-spacing-items);\n}\n\n.category-name {\n  font-family: var(--typography-font-family-headings);\n  font-size: var(--typography-font-size-subheaders);\n  font-weight: var(--typography-font-weight-headings);\n  color: var(--colors-text-primary);\n  margin-bottom: var(--layout-spacing-tight);\n}\n\n.skill-list {\n  display: flex;\n  flex-wrap: wrap;\n  gap: var(--layout-spacing-tight);\n}\n\n.skill-tag {\n  display: inline-block;\n  padding: var(--layout-spacing-tight) var(--layout-spacing-items);\n  background: var(--colors-background-subtle);\n  border: 1px solid var(--colors-border);\n  border-radius: var(--layout-border-radius);\n  font-size: var(--typography-font-size-small);\n  color: var(--colors-text-body);\n}\n\n/* Add proper bottom spacing between skill categories */\n.skill-category:not(:last-child) {\n  margin-bottom: calc(var(--layout-spacing-items) * 1.5);\n}",
  "about_me": "/* About Me Section Styling */\n.role {\n  color: var(--colors-text-role);\n  font-size: var(--typography-font-size-role);\n  font-weight: var(--typography-font-weight-role);\n  margin-bottom: var(--layout-spacing-items);\n}\n\n.name-divider {\n  border: none;\n  height: var(--layout-accent-bar-horizontal);\n  background-color: var(--colors-primary);\n  width: var(--layout-name-divider-width);\n  margin: var(--layout-spacing-tight) auto var(--layout-spacing-items);\n}\n\n.contact-info {\n  margin-top: var(--layout-spacing-items);\n  display: flex;\n  flex-wrap: wrap;\n  gap: var(--layout-spacing-items);\n  justify-content: center;\n}\n\n.contact-item {\n  color: var(--colors-text-muted);\n  font-size: var(--typography-font-size-small);\n}",
  "education": "/* Education Section Styling */\n.education-item {\n  margin-bottom: calc(var(--layout-spacing-items) * 1.5);\n  padding-bottom: var(--layout-spacing-items);\n  border-bottom: 1px solid var(--colors-border);\n}\n\n.education-item:last-child {\n  border-bottom: none;\n  margin-bottom: var(--layout-zero);\n}\n\n.institution-info {\n  display: flex;\n  gap: var(--layout-spacing-tight);\n  margin-bottom: var(--layout-spacing-tight);\n}\n\n.institution {\n  font-weight: 600;\n  color: var(--colors-text-primary);\n}\n\n.field-of-study {\n  color: var(--colors-text-muted);\n}\n\n.gpa {\n  font-size: var(--typography-font-size-small);\n  color: var(--colors-text-muted);\n}",
  "languages": "/* Languages Section Styling */\n.language-item {\n  display: flex;\n  flex-direction: column;\n  margin-bottom: var(--layout-spacing-items);\n  padding-left: var(--layout-spacing-tight);\n  position: relative;\n}\n\n.language-item::before {\n  content: '';\n  position: absolute;\n  left: var(--layout-zero);\n  top: var(--layout-zero);\n  width: var(--layout-accent-bar-width);\n  height: var(--layout-corner-accent-size);\n  background-color: var(--colors-primary);\n  border-radius: var(--layout-border-radius);\n}\n\n.language-name {\n  color: var(--colors-text-primary);\n  font-weight: 500;\n  margin-bottom: var(--layout-spacing-tight);\n}\n\n.language-proficiency {\n  color: var(--colors-text-muted);\n  font-size: var(--typography-font-size-small);\n}",
  "experience": "/* Experience Section Styling */\n.experience-item {\n  position: relative;\n  padding-left: var(--layout-spacing-items);\n  margin-bottom: var(--layout-spacing-items);\n  border-left: var(--layout-accent-bar-width) solid var(--colors-primary);\n}\n\n.timeline-dot {\n  position: absolute;\n  left: calc(var(--layout-accent-bar-width) / 2 * -1);\n  top: var(--layout-zero);\n  width: var(--layout-circle-diameter);\n  height: var(--layout-circle-diameter);\n  border-radius: 50%;\n  background: var(--colors-primary);\n  border: 2px solid var(--colors-background);\n  transform: translateX(-50%);\n}\n\n.experience-content {\n  margin-left: var(--layout-spacing-items);\n}\n\n.company-info {\n  display: flex;\n  gap: var(--layout-spacing-tight);\n  margin-bottom: var(--layout-spacing-tight);\n}\n\n.company {\n  font-weight: 600;\n  color: var(--colors-text-primary);\n}\n\n.location {\n  color: var(--colors-text-muted);\n}\n\n.job-description {\n  margin-bottom: var(--layout-spacing-tight);\n}\n\n.date-range {\n  color: var(--colors-text-muted);\n  font-size: var(--typography-font-size-body);\n  margin-bottom: var(--layout-spacing-tight);\n}"
};

export const corporate_creative_fusionData = {
  seed_key: 'corporate-creative-fusion',
  name: 'Corporate Creative Fusion',
  description: `A refined hybrid that commands corporate respect while showcasing creative sophistication through subtle, elegant design elements. Perfect balance for professionals who need to be taken seriously but want to express creative thinking.`,
  styleIds: [
  "corporate",
  "creative",
  "elegant"
],
  
  // NEW ARCHITECTURE FIELDS
  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  
  // Style variables (unchanged)
  style_variables: styleVariables,
  is_public: true,
};
