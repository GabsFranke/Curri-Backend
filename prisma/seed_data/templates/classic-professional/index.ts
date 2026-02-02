import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);

// NEW ARCHITECTURE: Layout HTML (structure with section placeholders)
const layoutHtml = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>CV Template</title>
</head>
<body>
    <div class="cv-container">
        <header class="cv-header">
            {{#with about_me}}
            <h1 class="cv-name" data-editable data-path="about_me.full_name">{{full_name}}</h1>
            <h2 class="cv-job-title" data-editable data-path="about_me.target_job_title">{{target_job_title}}</h2>
            <div class="contact-info">
                {{#if address}}
                <span class="contact-item" data-editable data-path="about_me.address">{{address}}</span>
                {{/if}}
                {{#if email}}
                <span class="contact-item-separator">|</span>
                <span class="contact-item" data-editable data-path="about_me.email">{{email}}</span>
                {{/if}}
                {{#each links as |link linkIndex|}}
                <span class="contact-item-container" data-deletable-item data-path="about_me.links.{{linkIndex}}">
                    <span class="contact-item-separator">|</span>
                    <span class="contact-item" data-editable data-path="about_me.links.{{linkIndex}}.value">{{link.value}}</span>
                </span>
                {{/each}}
            </div>
            {{/with}}
        </header>

        <main class="cv-main">
            {{#> section "summary"}}{{/section}}

            {{#> section "experience"}}{{/section}}

            {{#> section "projects"}}{{/section}}

            {{#> section "skills"}}{{/section}}

            {{#> section "education"}}{{/section}}

            {{#> section "publications"}}{{/section}}

            {{#> section "volunteer_experience"}}{{/section}}
        </main>
    </div>
</body>
</html>
`;

// NEW ARCHITECTURE: Section content (individual section HTML)
const sections = {
  "summary": "\r\n            <section class=\"cv-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.summary.title\">{{section_metadata.summary.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    <p data-editable data-path=\"summary\">{{summary}}</p>\r\n                </div>\r\n            </section>\r\n            ",
  "experience": "\r\n            <section class=\"cv-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.experience.title\">{{section_metadata.experience.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each experience as |job jobIndex|}}\r\n                    <div class=\"experience-item\" data-deletable-item data-path=\"experience.{{jobIndex}}\">\r\n                        <div class=\"item-header\">\r\n                            <div>\r\n                                <span class=\"item-title\" data-editable data-path=\"experience.{{jobIndex}}.job_title\">{{job.job_title}}</span>{{#if job.job_title}}{{#if job.company_name}}, {{/if}}{{/if}}<span class=\"item-subtitle\" data-editable data-path=\"experience.{{jobIndex}}.company_name\">{{job.company_name}}</span>\r\n                            </div>\r\n                            <span class=\"item-date\">\r\n                                <span data-editable data-path=\"experience.{{jobIndex}}.start_date\">{{formatDate job.start_date}}</span>{{#if job.start_date}}{{#if job.end_date}} - {{/if}}{{/if}}<span data-editable data-path=\"experience.{{jobIndex}}.end_date\">{{formatDate job.end_date}}</span>\r\n                            </span>\r\n                        </div>\r\n                        {{#if job.highlights}}\r\n                        <ul class=\"highlights-list\">\r\n                            {{#each job.highlights as |highlight highlightIndex|}}\r\n                            <li class=\"highlight-item\" data-deletable-item data-path=\"experience.{{jobIndex}}.highlights.{{highlightIndex}}\">\r\n                                <span data-editable data-path=\"experience.{{jobIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</span>\r\n                            </li>\r\n                            {{/each}}\r\n                        </ul>\r\n                        {{/if}}\r\n                    </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n            ",
  "projects": "\r\n            <section class=\"cv-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.projects.title\">{{section_metadata.projects.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each projects as |project projectIndex|}}\r\n                    <div class=\"project-item\" data-deletable-item data-path=\"projects.{{projectIndex}}\">\r\n                        <div class=\"item-header\">\r\n                            <span class=\"item-title\" data-editable data-path=\"projects.{{projectIndex}}.project_name\">{{project.project_name}}</span>\r\n                            {{#if project.start_date}}\r\n                            <span class=\"item-date\">\r\n                                <span data-editable data-path=\"projects.{{projectIndex}}.start_date\">{{formatDate project.start_date}}</span>{{#if project.end_date}} - <span data-editable data-path=\"projects.{{projectIndex}}.end_date\">{{formatDate project.end_date}}</span>{{/if}}\r\n                            </span>\r\n                            {{/if}}\r\n                        </div>\r\n                        {{#if project.role}}\r\n                        <div class=\"item-subheader\">\r\n                            <span data-editable data-path=\"projects.{{projectIndex}}.role\">{{project.role}}</span>\r\n                        </div>\r\n                        {{/if}}\r\n                        {{#if project.project_url}}\r\n                        <div class=\"project-url\">\r\n                            <a href=\"{{project.project_url}}\" target=\"_blank\" data-editable data-path=\"projects.{{projectIndex}}.project_url\">{{project.project_url}}</a>\r\n                        </div>\r\n                        {{/if}}\r\n                        {{#if project.repository_url}}\r\n                        <div class=\"repository-url\">\r\n                            <strong>Repository: </strong>\r\n                            <a href=\"{{project.repository_url}}\" target=\"_blank\" data-editable data-path=\"projects.{{projectIndex}}.repository_url\">{{project.repository_url}}</a>\r\n                        </div>\r\n                        {{/if}}\r\n                        {{#if project.description}}\r\n                        <p class=\"project-description\" data-editable data-path=\"projects.{{projectIndex}}.description\">{{project.description}}</p>\r\n                        {{/if}}\r\n                        {{#if project.highlights}}\r\n                        <ul class=\"highlights-list\">\r\n                            {{#each project.highlights as |highlight highlightIndex|}}\r\n                            <li class=\"highlight-item\" data-deletable-item data-path=\"projects.{{projectIndex}}.highlights.{{highlightIndex}}\">\r\n                                <span data-editable data-path=\"projects.{{projectIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</span>\r\n                            </li>\r\n                            {{/each}}\r\n                        </ul>\r\n                        {{/if}}\r\n                        {{#if project.technologies_used}}\r\n                        <div class=\"technologies-used\">\r\n                            <strong>Technologies: </strong>\r\n                            {{#each project.technologies_used as |tech techIndex|}}\r\n                            <span class=\"tech-tag\" data-deletable-item data-path=\"projects.{{projectIndex}}.technologies_used.{{techIndex}}\">\r\n                                <span data-editable data-path=\"projects.{{projectIndex}}.technologies_used.{{techIndex}}\">{{tech}}</span>{{#unless @last}}, {{/unless}}\r\n                            </span>\r\n                            {{/each}}\r\n                        </div>\r\n                        {{/if}}\r\n                    </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n            ",
  "skills": "\r\n            <section class=\"cv-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.skills.title\">{{section_metadata.skills.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    <div class=\"skills-grid\">\r\n                        {{#each skills.categorized as |category categoryIndex|}}\r\n                            {{#each category.skill_list as |skill skillIndex|}}\r\n                                <span class=\"skill-item\" data-deletable-item data-path=\"skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}\">\r\n                                    <span data-editable data-path=\"skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}\">{{skill}}</span>\r\n                                </span>\r\n                            {{/each}}\r\n                        {{/each}}\r\n                    </div>\r\n                </div>\r\n            </section>\r\n            ",
  "education": "\r\n            <section class=\"cv-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.education.title\">{{section_metadata.education.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each education as |edu eduIndex|}}\r\n                    <div class=\"education-item\" data-deletable-item data-path=\"education.{{eduIndex}}\">\r\n                        <div class=\"item-header\">\r\n                            <div>\r\n                                <span class=\"item-title\" data-editable data-path=\"education.{{eduIndex}}.degree_name\">{{edu.degree_name}}</span>\r\n                                <br>\r\n                                <span class=\"item-subtitle\" data-editable data-path=\"education.{{eduIndex}}.institution_name\">{{edu.institution_name}}</span>\r\n                            </div>\r\n                            <span class=\"item-date\">\r\n                                <span data-editable data-path=\"education.{{eduIndex}}.start_date\">{{formatDate edu.start_date}}</span>{{#if edu.start_date}}{{#if edu.end_date}} - {{/if}}{{/if}}<span data-editable data-path=\"education.{{eduIndex}}.end_date\">{{formatDate edu.end_date}}</span>\r\n                            </span>\r\n                        </div>\r\n                        {{#if edu.description}}\r\n                        <ul class=\"highlights-list\">\r\n                           <li class=\"highlight-item\" data-deletable-item data-path=\"education.{{eduIndex}}.description\">\r\n                                <span data-editable data-path=\"education.{{eduIndex}}.description\">{{edu.description}}</span>\r\n                            </li>\r\n                        </ul>\r\n                        {{/if}}\r\n                    </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n            ",
  "languages": "\r\n                        <li class=\"additional-info-item\">\r\n                            <strong>Languages:</strong>\r\n                            <span class=\"comma-separated-list\">\r\n                            {{#each languages as |lang langIndex|}}\r\n                                <span data-deletable-item data-path=\"languages.{{langIndex}}\">\r\n                                    <span data-editable data-path=\"languages.{{langIndex}}.language_name\">{{lang.language_name}}</span>\r\n                                </span>\r\n                            {{/each}}\r\n                            </span>\r\n                        </li>\r\n                        ",
  "certifications": "\r\n                        <li class=\"additional-info-item\">\r\n                            <strong>Certifications:</strong>\r\n                            <span class=\"comma-separated-list\">\r\n                            {{#each certifications as |cert certIndex|}}\r\n                                <span data-deletable-item data-path=\"certifications.{{certIndex}}\">\r\n                                    <span data-editable data-path=\"certifications.{{certIndex}}.name\">{{cert.name}}</span>\r\n                                </span>\r\n                            {{/each}}\r\n                            </span>\r\n                        </li>\r\n                        ",
  "awards": "\r\n                        <li class=\"additional-info-item\">\r\n                            <strong>Awards/Activities:</strong>\r\n                            <span class=\"comma-separated-list\">\r\n                            {{#each awards as |award awardIndex|}}\r\n                                <span data-deletable-item data-path=\"awards.{{awardIndex}}\">\r\n                                    <span data-editable data-path=\"awards.{{awardIndex}}.name\">{{award.name}}</span> (<span data-editable data-path=\"awards.{{awardIndex}}.date_awarded\">{{formatDate award.date_awarded}}</span>)\r\n                                </span>\r\n                            {{/each}}\r\n                            </span>\r\n                        </li>\r\n                        ",
  "publications": "\r\n            <section class=\"cv-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.publications.title\">{{section_metadata.publications.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each publications as |pub pubIndex|}}\r\n                    <div class=\"publication-item\" data-deletable-item data-path=\"publications.{{pubIndex}}\">\r\n                        <div class=\"item-header\">\r\n                            <div>\r\n                                <span class=\"item-title\" data-editable data-path=\"publications.{{pubIndex}}.title\">{{pub.title}}</span>{{#if pub.title}}{{#if pub.publisher_or_conference}}, {{/if}}{{/if}}<span class=\"item-subtitle\" data-editable data-path=\"publications.{{pubIndex}}.publisher_or_conference\">{{pub.publisher_or_conference}}</span>\r\n                            </div>\r\n                            <span class=\"item-date\" data-editable data-path=\"publications.{{pubIndex}}.publication_date\">{{formatDate pub.publication_date}}</span>\r\n                        </div>\r\n                    </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n            ",
  "volunteer_experience": "\r\n            <section class=\"cv-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.volunteer_experience.title\">{{section_metadata.volunteer_experience.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each volunteer_experience as |vol volIndex|}}\r\n                    <div class=\"volunteer-item\" data-deletable-item data-path=\"volunteer_experience.{{volIndex}}\">\r\n                        <div class=\"item-header\">\r\n                            <div>\r\n                                <span class=\"item-title\" data-editable data-path=\"volunteer_experience.{{volIndex}}.role\">{{vol.role}}</span>{{#if vol.role}}{{#if vol.organization_name}}, {{/if}}{{/if}}<span class=\"item-subtitle\" data-editable data-path=\"volunteer_experience.{{volIndex}}.organization_name\">{{vol.organization_name}}</span>\r\n                            </div>\r\n                            <span class=\"item-date\">\r\n                                <span data-editable data-path=\"volunteer_experience.{{volIndex}}.start_date\">{{formatDate vol.start_date}}</span>{{#if vol.start_date}}{{#if vol.end_date}} - {{/if}}{{/if}}<span data-editable data-path=\"volunteer_experience.{{volIndex}}.end_date\">{{formatDate vol.end_date}}</span>\r\n                            </span>\r\n                        </div>\r\n                        {{#if vol.highlights}}\r\n                        <ul class=\"highlights-list\">\r\n                            {{#each vol.highlights as |highlight highlightIndex|}}\r\n                            <li class=\"highlight-item\" data-deletable-item data-path=\"volunteer_experience.{{volIndex}}.highlights.{{highlightIndex}}\">\r\n                               <span data-editable data-path=\"volunteer_experience.{{volIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</span>\r\n                            </li>\r\n                            {{/each}}\r\n                        </ul>\r\n                        {{/if}}\r\n                    </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n            "
};

// NEW ARCHITECTURE: Global CSS (applies to entire template)
const globalCss = `/* General Body Styles */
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
    margin-bottom: var(--layout-spacing-section-spacing);
    border-bottom: 2px solid var(--colors-theme-divider);
    padding-bottom: var(--layout-margins-below-header);
}



.cv-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-text-headings);
    margin: 0;
}



.cv-job-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-sub-title);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-text-headings);
    margin: var(--layout-margins-below-page-title) 0;
}



.contact-info {
    font-size: var(--typography-font-size-contact-info);
    color: var(--colors-text-subtle);
}



.contact-item-separator {
    margin: 0 var(--layout-spacing-contact-info-separator);
}



/* Main Content */
.cv-main {
    display: flex;
    flex-direction: column;
    gap: var(--layout-spacing-section-spacing);
}



.cv-section {
    width: 100%;
}



.section-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-text-headings);
    border-bottom: 1px solid var(--colors-theme-divider);
    padding-bottom: var(--layout-margins-between-item-parts);
    margin-bottom: var(--layout-margins-below-section-title);
    text-transform: uppercase;
}



.section-content p,
.section-content ul {
    margin: 0;
}



.section-content > *:not(:last-child) {
    margin-bottom: var(--layout-margins-between-items);
}



/* Item Styles */
.item-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    font-weight: var(--typography-font-weight-bold);
    margin-bottom: var(--layout-margins-between-item-parts);
}



.item-title {
    font-size: var(--typography-font-size-item-title);
    color: var(--colors-text-headings);
}



.item-subtitle {
    font-size: var(--typography-font-size-item-subtitle);
    color: var(--colors-text-subtle);
    font-weight: var(--typography-font-weight-body);
}



.item-date {
    font-size: var(--typography-font-size-item-date);
    color: var(--colors-text-headings);
    font-weight: var(--typography-font-weight-bold);
    white-space: nowrap;
    margin-left: var(--layout-spacing-item-date-left);
}



.highlights-list {
    list-style-position: outside;
    padding-left: var(--layout-spacing-highlights-list-indent);
    margin-top: var(--layout-margins-below-list-item);
}



.highlight-item {
    margin-bottom: var(--layout-margins-between-item-parts);
}



.comma-separated-list > span:not(:last-child)::after {
    content: ", ";
}
`;

// NEW ARCHITECTURE: Section-specific CSS
const sectionCss = {
  "skills": "\r\n\r\n/* Skills Section */\r\n.skills-grid {\r\n    display: grid;\r\n    grid-template-columns: repeat(3, 1fr);\r\n    gap: var(--layout-spacing-skills-grid-row-gap) var(--layout-spacing-skills-grid-column-gap);\r\n}\n\n"
};

export const classic_professionalData = {
  seed_key: 'classic-professional',
  name: 'Classic Professional',
  description: `A clean and professional CV template with a classic, single-column layout, with corrected comma logic.`,
  styleIds: ["classic","simple","professional"],
  
  // NEW ARCHITECTURE FIELDS
  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  
  // Style variables (unchanged)
  style_variables: styleVariables,
  is_public: true,
};
