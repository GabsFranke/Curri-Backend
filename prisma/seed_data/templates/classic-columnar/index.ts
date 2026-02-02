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
        <!-- Header Section -->
        <header class="cv-header">
            {{#with about_me}}
                <h1 class="cv-name" data-editable data-path="about_me.full_name">{{full_name}}</h1>
                {{#if target_job_title}}
                    <h2 class="cv-job-title" data-editable data-path="about_me.target_job_title">{{target_job_title}}</h2>
                {{/if}}
                <div class="contact-info">
                    {{#if email}}
                        <span class="contact-item" data-editable data-path="about_me.email">{{email}}</span>
                    {{/if}}
                    {{#if phone}}
                        <span class="contact-separator">|</span>
                        <span class="contact-item" data-editable data-path="about_me.phone">{{phone}}</span>
                    {{/if}}
                    {{#if address}}
                        <span class="contact-separator">|</span>
                        <span class="contact-item" data-editable data-path="about_me.address">{{address}}</span>
                    {{/if}}
                    {{#each links as |link linkIndex|}}
                        <span class="contact-separator">|</span>
                        <span class="contact-item" data-deletable-item data-path="about_me.links.{{linkIndex}}">
                            <a href="{{link.value}}" target="_blank" rel="noopener noreferrer" data-editable data-path="about_me.links.{{linkIndex}}.value">{{link.value}}</a>
                        </span>
                    {{/each}}
                </div>
            {{/with}}
        </header>

        <!-- Main Body -->
        <main class="cv-body">
            <!-- Summary Section -->
            {{#> section "summary"}}{{/section}}

            <!-- Work Experience Section -->
            {{#> section "experience"}}{{/section}}
            
            <!-- Education Section -->
            {{#> section "education"}}{{/section}}

            <!-- Skills Section -->
            {{#> section "skills"}}{{/section}}

            <!-- Projects Section -->
            {{#> section "projects"}}{{/section}}

            <!-- Certifications Section -->
            {{#> section "certifications"}}{{/section}}

            <!-- Awards Section -->
            {{#> section "awards"}}{{/section}}

             <!-- Publications Section -->
            {{#> section "publications"}}{{/section}}

            <!-- Volunteer Experience Section -->
            {{#> section "volunteer_experience"}}{{/section}}

            <!-- Languages Section -->
            {{#> section "languages"}}{{/section}}

        </main>
    </div>
</body>
</html>
`;

// NEW ARCHITECTURE: Section content (individual section HTML)
const sections = {
  "summary": "\r\n                <div class=\"section-container\">\r\n                    <div class=\"section-title-container\">\r\n                        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.summary.title\">{{section_metadata.summary.title}}</h3>\r\n                    </div>\r\n                    <div class=\"section-content\">\r\n                        <p data-editable data-path=\"summary\">{{summary}}</p>\r\n                    </div>\r\n                </div>\r\n            ",
  "experience": "\r\n                <div class=\"section-container\">\r\n                    <div class=\"section-title-container\">\r\n                        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.experience.title\">{{section_metadata.experience.title}}</h3>\r\n                    </div>\r\n                    <div class=\"section-content\">\r\n                        {{#each experience as |job jobIndex|}}\r\n                            <div class=\"item-container\" data-deletable-item data-path=\"experience.{{jobIndex}}\">\r\n                                <div class=\"item-header\">\r\n                                    <h4 class=\"item-title\">\r\n                                        <span data-editable data-path=\"experience.{{jobIndex}}.job_title\">{{job.job_title}}</span>, \r\n                                        <span data-editable data-path=\"experience.{{jobIndex}}.company_name\">{{job.company_name}}</span>\r\n                                    </h4>\r\n                                    <div class=\"item-date\">\r\n                                        <span data-editable data-path=\"experience.{{jobIndex}}.start_date\">{{formatDate job.start_date}}</span>{{#if job.start_date}}{{#if job.end_date}} – {{/if}}{{/if}}<span data-editable data-path=\"experience.{{jobIndex}}.end_date\">{{formatDate job.end_date}}</span>\r\n                                    </div>\r\n                                </div>\r\n                                {{#if job.description}}\r\n                                    <div class=\"item-description\" data-editable data-path=\"experience.{{jobIndex}}.description\">{{{job.description}}}</div>\r\n                                {{/if}}\r\n                                {{#if job.highlights}}\r\n                                    <ul class=\"item-highlights\">\r\n                                        {{#each job.highlights as |highlight highlightIndex|}}\r\n                                            <li data-editable data-deletable-item data-path=\"experience.{{jobIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</li>\r\n                                        {{/each}}\r\n                                    </ul>\r\n                                {{/if}}\r\n                            </div>\r\n                        {{/each}}\r\n                    </div>\r\n                </div>\r\n            ",
  "education": "\r\n                <div class=\"section-container\">\r\n                    <div class=\"section-title-container\">\r\n                        <h3 class=\"section-title\" data-editable data-path=\"section_metadata.education.title\">{{section_metadata.education.title}}</h3>\r\n                    </div>\r\n                    <div class=\"section-content\">\r\n                        {{#each education as |edu eduIndex|}}\r\n                            <div class=\"item-container\" data-deletable-item data-path=\"education.{{eduIndex}}\">\r\n                                <div class=\"item-header\">\r\n                                    <h4 class=\"item-title\">\r\n                                        <span data-editable data-path=\"education.{{eduIndex}}.degree_name\">{{edu.degree_name}}</span>\r\n                                    </h4>\r\n                                     <div class=\"item-date\">\r\n                                        <span data-editable data-path=\"education.{{eduIndex}}.start_date\">{{formatDate edu.start_date}}</span>{{#if edu.start_date}}{{#if edu.end_date}} – {{/if}}{{/if}}<span data-editable data-path=\"education.{{eduIndex}}.end_date\">{{formatDate edu.end_date}}</span>\r\n                                    </div>\r\n                                </div>\r\n                                <div class=\"item-subtitle\" data-editable data-path=\"education.{{eduIndex}}.institution_name\">{{edu.institution_name}}</div>\r\n                                {{#if edu.description}}\r\n                                    <ul class=\"item-highlights\">\r\n                                        <li data-editable data-path=\"education.{{eduIndex}}.description\">{{edu.description}}</li>\r\n                                    </ul>\r\n                                {{/if}}\r\n                            </div>\r\n                        {{/each}}\r\n                    </div>\r\n                </div>\r\n            ",
  "skills": "\r\n            <div class=\"section-container\">\r\n                <div class=\"section-title-container\">\r\n                    <h3 class=\"section-title\" data-editable data-path=\"section_metadata.skills.title\">{{section_metadata.skills.title}}</h3>\r\n                </div>\r\n                <div class=\"section-content\">\r\n                    {{#each skills.categorized as |category categoryIndex|}}\r\n                        <div class=\"skills-category\" data-deletable-item data-path=\"skills.categorized.{{categoryIndex}}\">\r\n                            <ul class=\"skills-list\">\r\n                                {{#each category.skill_list as |skill skillIndex|}}\r\n                                    <li data-editable data-deletable-item data-path=\"skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}\">{{skill}}</li>\r\n                                {{/each}}\r\n                            </ul>\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </div>\r\n            ",
  "projects": "\r\n            <div class=\"section-container\">\r\n                <div class=\"section-title-container\">\r\n                    <h3 class=\"section-title\" data-editable data-path=\"section_metadata.projects.title\">{{section_metadata.projects.title}}</h3>\r\n                </div>\r\n                <div class=\"section-content\">\r\n                    {{#each projects as |proj projIndex|}}\r\n                        <div class=\"item-container\" data-deletable-item data-path=\"projects.{{projIndex}}\">\r\n                            <div class=\"item-header\">\r\n                                <h4 class=\"item-title\">\r\n                                    <span data-editable data-path=\"projects.{{projIndex}}.project_name\">{{proj.project_name}}</span>\r\n                                </h4>\r\n                                {{#if proj.start_date}}\r\n                                  <div class=\"item-date\">\r\n                                      <span data-editable data-path=\"projects.{{projIndex}}.start_date\">{{formatDate proj.start_date}}</span>{{#if proj.end_date}} – <span data-editable data-path=\"projects.{{projIndex}}.end_date\">{{formatDate proj.end_date}}</span>{{/if}}\r\n                                  </div>\r\n                                {{/if}}\r\n                            </div>\r\n                            {{#if proj.role}}\r\n                                <div class=\"item-subtitle\" data-editable data-path=\"projects.{{projIndex}}.role\">{{proj.role}}</div>\r\n                            {{/if}}\r\n                            {{#if proj.project_url}}\r\n                                <div class=\"project-url\">\r\n                                    <a href=\"{{proj.project_url}}\" target=\"_blank\" data-editable data-path=\"projects.{{projIndex}}.project_url\">{{proj.project_url}}</a>\r\n                                </div>\r\n                            {{/if}}\r\n                            {{#if proj.repository_url}}\r\n                                <div class=\"repository-url\">\r\n                                    <strong>Repository: </strong>\r\n                                    <a href=\"{{proj.repository_url}}\" target=\"_blank\" data-editable data-path=\"projects.{{projIndex}}.repository_url\">{{proj.repository_url}}</a>\r\n                                </div>\r\n                            {{/if}}\r\n                            {{#if proj.description}}\r\n                                <div class=\"item-description\" data-editable data-path=\"projects.{{projIndex}}.description\">{{{proj.description}}}</div>\r\n                            {{/if}}\r\n                             {{#if proj.highlights}}\r\n                                <ul class=\"item-highlights\">\r\n                                    {{#each proj.highlights as |highlight highlightIndex|}}\r\n                                        <li data-editable data-deletable-item data-path=\"projects.{{projIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</li>\r\n                                    {{/each}}\r\n                                </ul>\r\n                            {{/if}}\r\n                            {{#if proj.technologies_used}}\r\n                                <div class=\"tech-list\">\r\n                                    <strong>Technologies: </strong>\r\n                                    {{#each proj.technologies_used as |tech techIndex|}}\r\n                                        <span class=\"tech-item\" data-editable data-deletable-item data-path=\"projects.{{projIndex}}.technologies_used.{{techIndex}}\">{{tech}}</span>{{#unless @last}}, {{/unless}}\r\n                                    {{/each}}\r\n                                </div>\r\n                            {{/if}}\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </div>\r\n            ",
  "certifications": "\r\n            <div class=\"section-container\">\r\n                <div class=\"section-title-container\">\r\n                    <h3 class=\"section-title\" data-editable data-path=\"section_metadata.certifications.title\">{{section_metadata.certifications.title}}</h3>\r\n                </div>\r\n                <div class=\"section-content\">\r\n                    {{#each certifications as |cert certIndex|}}\r\n                        <div class=\"item-container\" data-deletable-item data-path=\"certifications.{{certIndex}}\">\r\n                            <h4 class=\"item-title\"><span data-editable data-path=\"certifications.{{certIndex}}.name\">{{cert.name}}</span>, <span data-editable data-path=\"certifications.{{certIndex}}.issuing_organization\">{{cert.issuing_organization}}</span></h4>\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </div>\r\n            ",
  "awards": "\r\n            <div class=\"section-container\">\r\n                <div class=\"section-title-container\">\r\n                    <h3 class=\"section-title\" data-editable data-path=\"section_metadata.awards.title\">{{section_metadata.awards.title}}</h3>\r\n                </div>\r\n                <div class=\"section-content\">\r\n                    {{#each awards as |award awardIndex|}}\r\n                        <div class=\"item-container\" data-deletable-item data-path=\"awards.{{awardIndex}}\">\r\n                            <h4 class=\"item-title\"><span data-editable data-path=\"awards.{{awardIndex}}.name\">{{award.name}}</span>, <span data-editable data-path=\"awards.{{awardIndex}}.awarding_body\">{{award.awarding_body}}</span></h4>\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </div>\r\n            ",
  "publications": "\r\n            <div class=\"section-container\">\r\n                <div class=\"section-title-container\">\r\n                    <h3 class=\"section-title\" data-editable data-path=\"section_metadata.publications.title\">{{section_metadata.publications.title}}</h3>\r\n                </div>\r\n                <div class=\"section-content\">\r\n                    {{#each publications as |pub pubIndex|}}\r\n                        <div class=\"item-container\" data-deletable-item data-path=\"publications.{{pubIndex}}\">\r\n                             <div class=\"item-header\">\r\n                                <h4 class=\"item-title\">\r\n                                    <span data-editable data-path=\"publications.{{pubIndex}}.title\">{{pub.title}}</span>\r\n                                </h4>\r\n                                <div class=\"item-date\">\r\n                                    <span data-editable data-path=\"publications.{{pubIndex}}.publication_date\">{{formatDate pub.publication_date}}</span>\r\n                                </div>\r\n                            </div>\r\n                            <div class=\"item-subtitle\" data-editable data-path=\"publications.{{pubIndex}}.publisher_or_conference\">{{pub.publisher_or_conference}}</div>\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </div>\r\n            ",
  "volunteer_experience": "\r\n            <div class=\"section-container\">\r\n                <div class=\"section-title-container\">\r\n                    <h3 class=\"section-title\" data-editable data-path=\"section_metadata.volunteer_experience.title\">{{section_metadata.volunteer_experience.title}}</h3>\r\n                </div>\r\n                <div class=\"section-content\">\r\n                    {{#each volunteer_experience as |vol volIndex|}}\r\n                        <div class=\"item-container\" data-deletable-item data-path=\"volunteer_experience.{{volIndex}}\">\r\n                            <div class=\"item-header\">\r\n                                <h4 class=\"item-title\">\r\n                                    <span data-editable data-path=\"volunteer_experience.{{volIndex}}.role\">{{vol.role}}</span>, \r\n                                    <span data-editable data-path=\"volunteer_experience.{{volIndex}}.organization_name\">{{vol.organization_name}}</span>\r\n                                </h4>\r\n                                <div class=\"item-date\">\r\n                                    <span data-editable data-path=\"volunteer_experience.{{volIndex}}.start_date\">{{formatDate vol.start_date}}</span>{{#if vol.start_date}}{{#if vol.end_date}} – {{/if}}{{/if}}<span data-editable data-path=\"volunteer_experience.{{volIndex}}.end_date\">{{formatDate vol.end_date}}</span>\r\n                                </div>\r\n                            </div>\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </div>\r\n            ",
  "languages": "\r\n            <div class=\"section-container\">\r\n                <div class=\"section-title-container\">\r\n                    <h3 class=\"section-title\" data-editable data-path=\"section_metadata.languages.title\">{{section_metadata.languages.title}}</h3>\r\n                </div>\r\n                <div class=\"section-content\">\r\n                    {{#each languages as |lang langIndex|}}\r\n                        <div class=\"item-container\" data-deletable-item data-path=\"languages.{{langIndex}}\">\r\n                            <p><span data-editable data-path=\"languages.{{langIndex}}.language_name\">{{lang.language_name}}</span>: <span data-editable data-path=\"languages.{{langIndex}}.proficiency\">{{lang.proficiency}}</span></p>\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </div>\r\n            "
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
    margin-bottom: var(--layout-margins-below-section-header);
    border-bottom: 1px solid var(--colors-border-separator);
    padding-bottom: var(--layout-margins-below-section-header);
}



.cv-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-text-headings);
    margin: 0;
}



.cv-job-title {
    font-size: var(--typography-font-size-page-subtitle);
    font-weight: var(--typography-font-weight-body);
    color: var(--colors-text-headings);
    margin: var(--layout-margins-below-item-title) 0;
}



.contact-info {
    font-size: var(--typography-font-size-body-text);
    color: var(--colors-text-subtle);
}



.contact-separator {
    margin: 0 var(--layout-spacing-inline-separator);
}



/* Section Layout */
.section-container {
    display: flex;
    gap: var(--layout-columns-gap);
    margin-bottom: var(--layout-margins-below-section-header);
}



.section-title-container {
    width: var(--layout-columns-title-width);
    padding-right: var(--layout-columns-gap);
    border-right: 1px solid var(--colors-border-separator);
    flex-shrink: 0;
}



.section-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    text-transform: uppercase;
}



.section-content {
    width: var(--layout-columns-content-width);
}



/* Item Styling */
.item-container {
    margin-bottom: var(--layout-margins-between-items);
}



.item-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
}



.item-title {
    font-size: var(--typography-font-size-item-title);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin: 0;
}



.item-subtitle {
    font-size: var(--typography-font-size-item-subtitle);
    font-weight: var(--typography-font-weight-body);
    color: var(--colors-text-body);
    margin: var(--layout-margins-below-item-title) 0;
}



.item-date {
    font-size: var(--typography-font-size-body-text);
    color: var(--colors-text-subtle);
    font-weight: var(--typography-font-weight-body);
    flex-shrink: 0;
}



.item-description {
    margin-top: var(--layout-margins-below-item-title);
}



.item-highlights {
    padding-left: var(--layout-spacing-list-indent);
    margin-top: var(--layout-margins-below-item-title);
}



.item-highlights li {
    margin-bottom: var(--layout-margins-between-list-items);
}



/* Utility */
a {
    color: inherit;
    text-decoration: none;
}
`;

// NEW ARCHITECTURE: Section-specific CSS
const sectionCss = {
  "skills": "\r\n\r\n/* Skills Section */\r\n.skills-list {\r\n    padding-left: 0;\r\n    list-style-type: none;\r\n    columns: 2;\r\n    column-gap: var(--layout-columns-gap);\r\n}\n\n\r\n\r\n.skills-list li {\r\n   padding-left: var(--layout-spacing-bullet-indent);\r\n   position: relative;\r\n   margin-bottom: var(--layout-margins-between-list-items);\r\n}\n\n\r\n\r\n.skills-list li::before {\r\n    content: \"•\";\r\n    position: absolute;\r\n    left: 0;\r\n    color: var(--colors-text-headings);\r\n}\n\n"
};

export const classic_columnarData = {
  seed_key: 'classic-columnar',
  name: 'Classic Columnar',
  description: `A professional CV template with a classic two-column layout, featuring a prominent header for the name and title, and a clear vertical separation between section titles and content. Inspired by the user's provided image.`,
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
