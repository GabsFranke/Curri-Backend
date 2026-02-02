import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// NEW ARCHITECTURE: Layout HTML (structure with section placeholders)
const layoutHtml = `
<div class="cv-container">
  <header class="cv-header">
    {{#with about_me}}
      <h1 class="applicant-name" data-editable data-path="about_me.full_name">{{full_name}}</h1>
      {{#if target_job_title}}
        <h2 class="job-title" data-editable data-path="about_me.target_job_title">{{target_job_title}}</h2>
      {{/if}}
      <div class="contact-info">
        {{#if email}}
          <span class="contact-item" data-editable data-path="about_me.email">{{email}}</span>
        {{/if}}
        {{#if phone}}
          <span class="contact-separator">•</span>
          <span class="contact-item" data-editable data-path="about_me.phone">{{phone}}</span>
        {{/if}}
        {{#if address}}
          <span class="contact-separator">•</span>
          <span class="contact-item" data-editable data-path="about_me.address">{{address}}</span>
        {{/if}}
        {{#each links}}
          <div class="link-item-container" data-deletable-item data-path="about_me.links.{{@index}}">
            <span class="contact-separator">•</span>
            <a href="{{value}}" target="_blank" rel="noopener noreferrer" class="contact-item" data-editable data-path="about_me.links.{{@index}}.value">{{value}}</a>
          </div>
        {{/each}}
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

// NEW ARCHITECTURE: Section content (individual section HTML)
const sections = {
  "summary": "\r\n      <section class=\"cv-section summary-section\">\r\n        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.summary.title\">{{section_metadata.summary.title}}</h3>\r\n        <div class=\"section-content\" data-editable data-path=\"summary\">{{{summary}}}</div>\r\n      </section>\r\n    ",
  "experience": "\r\n      <section class=\"cv-section experience-section\">\r\n        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.experience.title\">{{section_metadata.experience.title}}</h3>\r\n        <div class=\"section-content\">\r\n          {{#each experience as |job jobIndex|}}\r\n            <div class=\"experience-item\" data-deletable-item data-path=\"experience.{{jobIndex}}\">\r\n              <div class=\"item-header\">\r\n                <span class=\"item-title\" data-editable data-path=\"experience.{{jobIndex}}.job_title\">{{job.job_title}}</span>\r\n                <span class=\"item-date\">\r\n                  <span data-editable data-path=\"experience.{{jobIndex}}.start_date\">{{formatDate job.start_date}}</span>{{#if job.start_date}}{{#if job.end_date}} – {{/if}}{{/if}}<span data-editable data-path=\"experience.{{jobIndex}}.end_date\">{{formatDate job.end_date}}</span>\r\n                </span>\r\n              </div>\r\n              <div class=\"item-subheader\">\r\n                <span data-editable data-path=\"experience.{{jobIndex}}.company_name\">{{job.company_name}}</span>{{#if job.location}} • <span data-editable data-path=\"experience.{{jobIndex}}.location\">{{job.location}}</span>{{/if}}\r\n              </div>\r\n              {{#if job.description}}\r\n                <div class=\"item-description\" data-editable data-path=\"experience.{{jobIndex}}.description\">{{{job.description}}}</div>\r\n              {{/if}}\r\n              {{#if job.highlights}}\r\n                <ul class=\"highlights-list\">\r\n                  {{#each job.highlights as |highlight highlightIndex|}}\r\n                    <li class=\"highlight-item\" data-editable data-path=\"experience.{{jobIndex}}.highlights.{{highlightIndex}}\" data-deletable-item data-path=\"experience.{{jobIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</li>\r\n                  {{/each}}\r\n                </ul>\r\n              {{/if}}\r\n            </div>\r\n          {{/each}}\r\n        </div>\r\n      </section>\r\n    ",
  "education": "\r\n      <section class=\"cv-section education-section\">\r\n        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.education.title\">{{section_metadata.education.title}}</h3>\r\n        <div class=\"section-content\">\r\n          {{#each education as |edu eduIndex|}}\r\n            <div class=\"education-item\" data-deletable-item data-path=\"education.{{eduIndex}}\">\r\n              <div class=\"item-header\">\r\n                <span class=\"item-title\" data-editable data-path=\"education.{{eduIndex}}.institution_name\">{{edu.institution_name}}</span>\r\n                 <span class=\"item-date\">\r\n                  <span data-editable data-path=\"education.{{eduIndex}}.start_date\">{{formatDate edu.start_date}}</span>{{#if edu.start_date}}{{#if edu.end_date}} – {{/if}}{{/if}}<span data-editable data-path=\"education.{{eduIndex}}.end_date\">{{formatDate edu.end_date}}</span>\r\n                </span>\r\n              </div>\r\n               <div class=\"item-subheader\">\r\n                 <span data-editable data-path=\"education.{{eduIndex}}.degree_name\">{{edu.degree_name}}</span>{{#if edu.field_of_study}}, <span data-editable data-path=\"education.{{eduIndex}}.field_of_study\">{{edu.field_of_study}}</span>{{/if}}\r\n              </div>\r\n              {{#if edu.description}}\r\n                <div class=\"item-description\" data-editable data-path=\"education.{{eduIndex}}.description\">{{{edu.description}}}</div>\r\n              {{/if}}\r\n            </div>\r\n          {{/each}}\r\n        </div>\r\n      </section>\r\n    ",
  "projects": "\r\n      <section class=\"cv-section projects-section\">\r\n        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.projects.title\">{{section_metadata.projects.title}}</h3>\r\n        <div class=\"section-content\">\r\n          {{#each projects as |proj projIndex|}}\r\n            <div class=\"project-item\" data-deletable-item data-path=\"projects.{{projIndex}}\">\r\n              <div class=\"item-header\">\r\n                <span class=\"item-title\" data-editable data-path=\"projects.{{projIndex}}.project_name\">{{proj.project_name}}</span>\r\n                {{#if proj.start_date}}\r\n                <span class=\"item-date\">\r\n                  <span data-editable data-path=\"projects.{{projIndex}}.start_date\">{{formatDate proj.start_date}}</span>{{#if proj.end_date}} – <span data-editable data-path=\"projects.{{projIndex}}.end_date\">{{formatDate proj.end_date}}</span>{{/if}}\r\n                </span>\r\n                {{/if}}\r\n              </div>\r\n              <div class=\"item-subheader\">\r\n                {{#if proj.role}}<span data-editable data-path=\"projects.{{projIndex}}.role\">{{proj.role}}</span>{{/if}}\r\n              </div>\r\n              {{#if proj.project_url}}\r\n              <div class=\"project-url\">\r\n                <a href=\"{{proj.project_url}}\" target=\"_blank\" data-editable data-path=\"projects.{{projIndex}}.project_url\">{{proj.project_url}}</a>\r\n              </div>\r\n              {{/if}}\r\n              {{#if proj.repository_url}}\r\n              <div class=\"repository-url\">\r\n                <strong>Repository: </strong>\r\n                <a href=\"{{proj.repository_url}}\" target=\"_blank\" data-editable data-path=\"projects.{{projIndex}}.repository_url\">{{proj.repository_url}}</a>\r\n              </div>\r\n              {{/if}}\r\n              {{#if proj.description}}\r\n              <div class=\"item-description\" data-editable data-path=\"projects.{{projIndex}}.description\">{{{proj.description}}}</div>\r\n              {{/if}}\r\n              {{#if proj.highlights}}\r\n              <ul class=\"highlights-list\">\r\n                {{#each proj.highlights as |highlight highlightIndex|}}\r\n                <li class=\"highlight-item\" data-deletable-item data-path=\"projects.{{projIndex}}.highlights.{{highlightIndex}}\">\r\n                  <span data-editable data-path=\"projects.{{projIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</span>\r\n                </li>\r\n                {{/each}}\r\n              </ul>\r\n              {{/if}}\r\n              {{#if proj.technologies_used}}\r\n              <div class=\"tech-tags\">\r\n                {{#each proj.technologies_used as |tech techIndex|}}\r\n                <span class=\"tech-tag\" data-editable data-path=\"projects.{{projIndex}}.technologies_used.{{techIndex}}\" data-deletable-item data-path=\"projects.{{projIndex}}.technologies_used.{{techIndex}}\">{{tech}}</span>\r\n                {{/each}}\r\n              </div>\r\n              {{/if}}\r\n            </div>\r\n          {{/each}}\r\n        </div>\r\n      </section>\r\n    ",
  "skills": "\r\n      <section class=\"cv-section skills-section\">\r\n        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.skills.title\">{{section_metadata.skills.title}}</h3>\r\n        <div class=\"section-content\">\r\n          {{#if skills.summary_text}}\r\n            <div class=\"skills-summary\" data-editable data-path=\"skills.summary_text\">{{skills.summary_text}}</div>\r\n          {{/if}}\r\n          {{#each skills.categorized as |category catIndex|}}\r\n            <div class=\"skill-category\" data-deletable-item data-path=\"skills.categorized.{{catIndex}}\">\r\n              <span class=\"skill-category-title\" data-editable data-path=\"skills.categorized.{{catIndex}}.category_name\">{{category.category_name}}:</span>\r\n              <div class=\"skill-list\">\r\n                {{#each category.skill_list as |skill skillIndex|}}\r\n                  <span class=\"skill-item\" data-editable data-path=\"skills.categorized.{{catIndex}}.skill_list.{{skillIndex}}\" data-deletable-item data-path=\"skills.categorized.{{catIndex}}.skill_list.{{skillIndex}}\">{{skill}}</span>\r\n                {{/each}}\r\n              </div>\r\n            </div>\r\n          {{/each}}\r\n        </div>\r\n      </section>\r\n    ",
  "languages": "\r\n      <section class=\"cv-section languages-section\">\r\n        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.languages.title\">{{section_metadata.languages.title}}</h3>\r\n        <div class=\"section-content\">\r\n          {{#each languages as |lang langIndex|}}\r\n            <div class=\"language-item\" data-deletable-item data-path=\"languages.{{langIndex}}\">\r\n              <span class=\"language-name\" data-editable data-path=\"languages.{{langIndex}}.language_name\">{{lang.language_name}}</span>: <span class=\"language-proficiency\" data-editable data-path=\"languages.{{langIndex}}.proficiency\">{{lang.proficiency}}</span>\r\n            </div>\r\n          {{/each}}\r\n        </div>\r\n      </section>\r\n    ",
  "certifications": "\r\n      <section class=\"cv-section certifications-section\">\r\n        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.certifications.title\">{{section_metadata.certifications.title}}</h3>\r\n        <div class=\"section-content\">\r\n          {{#each certifications as |cert certIndex|}}\r\n            <div class=\"certification-item\" data-deletable-item data-path=\"certifications.{{certIndex}}\">\r\n               <div class=\"item-header\">\r\n                 <span class=\"item-title\" data-editable data-path=\"certifications.{{certIndex}}.name\">{{cert.name}}</span>\r\n                 <span class=\"item-date\" data-editable data-path=\"certifications.{{certIndex}}.date_obtained\">{{formatDate cert.date_obtained}}</span>\r\n               </div>\r\n               <div class=\"item-subheader\">\r\n                 <span data-editable data-path=\"certifications.{{certIndex}}.issuing_organization\">{{cert.issuing_organization}}</span>\r\n               </div>\r\n            </div>\r\n          {{/each}}\r\n        </div>\r\n      </section>\r\n    ",
  "awards": "\r\n      <section class=\"cv-section awards-section\">\r\n        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.awards.title\">{{section_metadata.awards.title}}</h3>\r\n        <div class=\"section-content\">\r\n          {{#each awards as |award awardIndex|}}\r\n            <div class=\"award-item\" data-deletable-item data-path=\"awards.{{awardIndex}}\">\r\n              <div class=\"item-header\">\r\n                <span class=\"item-title\" data-editable data-path=\"awards.{{awardIndex}}.name\">{{award.name}}</span>\r\n                <span class=\"item-date\" data-editable data-path=\"awards.{{awardIndex}}.date_awarded\">{{formatDate award.date_awarded}}</span>\r\n              </div>\r\n              <div class=\"item-subheader\">\r\n                <span data-editable data-path=\"awards.{{awardIndex}}.awarding_body\">{{award.awarding_body}}</span>\r\n              </div>\r\n            </div>\r\n          {{/each}}\r\n        </div>\r\n      </section>\r\n    ",
  "publications": "\r\n      <section class=\"cv-section publications-section\">\r\n        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.publications.title\">{{section_metadata.publications.title}}</h3>\r\n        <div class=\"section-content\">\r\n          {{#each publications as |pub pubIndex|}}\r\n            <div class=\"publication-item\" data-deletable-item data-path=\"publications.{{pubIndex}}\">\r\n              <div class=\"item-header\">\r\n                <span class=\"item-title\" data-editable data-path=\"publications.{{pubIndex}}.title\">{{pub.title}}</span>\r\n                <span class=\"item-date\" data-editable data-path=\"publications.{{pubIndex}}.publication_date\">{{formatDate pub.publication_date}}</span>\r\n              </div>\r\n              <div class=\"item-subheader\">\r\n                <span data-editable data-path=\"publications.{{pubIndex}}.publisher_or_conference\">{{pub.publisher_or_conference}}</span>\r\n              </div>\r\n            </div>\r\n          {{/each}}\r\n        </div>\r\n      </section>\r\n    ",
  "volunteer_experience": "\r\n      <section class=\"cv-section volunteer-section\">\r\n        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.volunteer_experience.title\">{{section_metadata.volunteer_experience.title}}</h3>\r\n        <div class=\"section-content\">\r\n          {{#each volunteer_experience as |vol volIndex|}}\r\n            <div class=\"volunteer-item\" data-deletable-item data-path=\"volunteer_experience.{{volIndex}}\">\r\n              <div class=\"item-header\">\r\n                <span class=\"item-title\" data-editable data-path=\"volunteer_experience.{{volIndex}}.role\">{{vol.role}}</span>\r\n                <span class=\"item-date\">\r\n                  <span data-editable data-path=\"volunteer_experience.{{volIndex}}.start_date\">{{formatDate vol.start_date}}</span>{{#if vol.start_date}}{{#if vol.end_date}} – {{/if}}{{/if}}<span data-editable data-path=\"volunteer_experience.{{volIndex}}.end_date\">{{formatDate vol.end_date}}</span>\r\n                </span>\r\n              </div>\r\n              <div class=\"item-subheader\">\r\n                <span data-editable data-path=\"volunteer_experience.{{volIndex}}.organization_name\">{{vol.organization_name}}</span>\r\n              </div>\r\n            </div>\r\n          {{/each}}\r\n        </div>\r\n      </section>\r\n    "
};

// NEW ARCHITECTURE: Global CSS (applies to entire template)
const globalCss = `
body {
  font-family: var(--typography-font-family-body);
  font-size: var(--typography-font-size-body-text);
  color: var(--colors-text-body);
  background-color: var(--colors-background-page);
  line-height: var(--typography-line-spacing-paragraph);
}



.cv-container {
}



/* Header */
.cv-header {
  text-align: center;
  margin-bottom: var(--layout-spacing-between-sections);
}



.applicant-name {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-page-title);
  font-weight: var(--typography-font-weight-headings);
  color: var(--colors-theme-primary-accent);
}



.job-title {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-job-title);
  font-weight: var(--typography-font-weight-emphasis);
  color: var(--colors-text-headings);
  margin-bottom: var(--layout-margins-below-heading);
}



.contact-info {
  font-size: var(--typography-font-size-body-text);
  color: var(--colors-text-subtle-text);
}



.contact-separator {
  margin: 0 var(--layout-spacing-around-contact-separator);
}



/* Main Content */
.cv-main {
  display: flex;
  flex-direction: column;
  gap: var(--layout-spacing-between-sections);
}



.cv-section {
  width: 100%;
}



.section-title {
  font-family: var(--typography-font-family-headings);
  font-size: var(--typography-font-size-section-header);
  font-weight: var(--typography-font-weight-headings);
  color: var(--colors-theme-primary-accent);
  border-bottom: 2px solid var(--colors-theme-primary-accent);
  padding-bottom: var(--layout-margins-below-heading);
  margin-bottom: var(--layout-margins-between-items);
  text-transform: uppercase;
  letter-spacing: var(--typography-letter-spacing-section-header);
}



.section-content {
  display: flex;
  flex-direction: column;
  gap: var(--layout-margins-between-items);
}



/* Generic Item Styling */
.item-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: var(--layout-margins-below-heading);
}



.item-title {
  font-size: var(--typography-font-size-item-title);
  font-weight: var(--typography-font-weight-emphasis);
  color: var(--colors-text-headings);
}



.item-date {
  font-size: var(--typography-font-size-body-text);
  color: var(--colors-text-subtle-text);
  font-style: italic;
  flex-shrink: 0;
}



.item-subheader {
  font-size: var(--typography-font-size-item-subheader);
  font-weight: var(--typography-font-weight-body);
  color: var(--colors-text-subtle-text);
  margin-bottom: var(--layout-margins-below-item-header);
}



.item-description {
  margin-bottom: var(--layout-margins-below-item-header);
}



/* Lists */
.highlights-list {
  list-style-position: outside;
  padding-left: var(--layout-spacing-list-indent);
  margin: 0;
}



.highlight-item {
  margin-bottom: var(--layout-margins-between-list-items);
}



/* Skills Section */
.skill-category {
  display: flex;
  gap: var(--layout-spacing-between-tags);
  flex-wrap: wrap;
}



.skill-category-title {
  font-weight: var(--typography-font-weight-emphasis);
  color: var(--colors-text-headings);
}



.skill-list {
  display: inline;
}



.skill-item:not(:last-child)::after {
  content: ', ';
}



.tech-tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--layout-spacing-between-tags);
    margin-top: var(--layout-margins-below-item-header);
}



.tech-tag {
    background-color: var(--colors-background-page);
    color: var(--colors-text-body);
    padding: var(--layout-spacing-tag-padding);
    border-radius: var(--layout-elements-corner-radius);
    border: 1px solid var(--colors-text-subtle-text);
    font-size: var(--typography-font-size-body-text);
}
`;

// NEW ARCHITECTURE: Section-specific CSS
const sectionCss = {};

export const modern_professionalData = {
  seed_key: 'modern-professional',
  name: 'Modern Professional',
  description: `A modern, professional, and ATS-friendly template that uses a subtle navy blue color theme and a clean, single-column layout for excellent readability and parsing.`,
  styleIds: ["clean","modern","ats"],
  
  // NEW ARCHITECTURE FIELDS
  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  
  // Style variables (unchanged)
  style_variables: styleVariables,
  is_public: true,
};
