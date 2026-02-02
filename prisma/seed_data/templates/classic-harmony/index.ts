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
            <h1 class="applicant-name" data-editable data-path="about_me.full_name">{{full_name}}</h1>
            {{#if target_job_title}}
            <p class="applicant-title" data-editable data-path="about_me.target_job_title">{{target_job_title}}</p>
            {{/if}}
            {{/with}}
        </header>

        <div class="divider"></div>

        <!-- Main Content -->
        <div class="cv-main">
            <!-- Left Column -->
            <aside class="left-column">
                {{#> section "education"}}{{/section}}

                {{#> section "skills"}}{{/section}}
                
                {{#> section "languages"}}{{/section}}
            </aside>

            <!-- Right Column -->
            <main class="right-column">
                {{#> section "summary"}}{{/section}}

                {{#> section "experience"}}{{/section}}

                {{#> section "projects"}}{{/section}}
                
                {{#> section "certifications"}}{{/section}}
                
                {{#> section "awards"}}{{/section}}

                {{#> section "publications"}}{{/section}}
                
                {{#> section "volunteer_experience"}}{{/section}}
            </main>
        </div>
    </div>
</body>
</html>
`;

// NEW ARCHITECTURE: Section content (individual section HTML)
const sections = {
  "summary": "\r\n                <section class=\"cv-section\">\r\n                    <h2 class=\"section-title\" data-editable data-path=\"section_metadata.summary.title\">{{section_metadata.summary.title}}</h2>\r\n                    <div class=\"summary-content\" data-editable data-path=\"summary\">{{{summary}}}</div>\r\n                </section>\r\n                ",
  "education": "\r\n                <section class=\"cv-section\">\r\n                    <h2 class=\"section-title\" data-editable data-path=\"section_metadata.education.title\">{{section_metadata.education.title}}</h2>\r\n                    {{#each education as |edu eduIndex|}}\r\n                    <div class=\"education-item\" data-deletable-item data-path=\"education.{{eduIndex}}\">\r\n                        <div class=\"education-date\">\r\n                            <span data-editable data-path=\"education.{{eduIndex}}.start_date\">{{formatDate edu.start_date}}</span>{{#if edu.start_date}}{{#if edu.end_date}} – {{/if}}{{/if}}<span data-editable data-path=\"education.{{eduIndex}}.end_date\">{{formatDate edu.end_date}}</span>\r\n                        </div>\r\n                        <h3 class=\"institution\" data-editable data-path=\"education.{{eduIndex}}.institution_name\">{{edu.institution_name}}</h3>\r\n                        <p class=\"degree\" data-editable data-path=\"education.{{eduIndex}}.degree_name\">{{edu.degree_name}}</p>\r\n                        {{#if edu.gpa}}\r\n                        <p class=\"gpa\" data-editable data-path=\"education.{{eduIndex}}.gpa\">GPA: {{edu.gpa}}</p>\r\n                        {{/if}}\r\n                    </div>\r\n                    {{/each}}\r\n                </section>\r\n                ",
  "skills": "\r\n                <section class=\"cv-section\">\r\n                    <h2 class=\"section-title\" data-editable data-path=\"section_metadata.skills.title\">{{section_metadata.skills.title}}</h2>\r\n                    {{#each skills.categorized as |category catIndex|}}\r\n                    <div class=\"skills-category\" data-deletable-item data-path=\"skills.categorized.{{catIndex}}\">\r\n                        <h3 class=\"category-title\" data-editable data-path=\"skills.categorized.{{catIndex}}.category_name\">{{category.category_name}}</h3>\r\n                        <ul class=\"skills-list\">\r\n                            {{#each category.skill_list as |skill skillIndex|}}\r\n                            <li data-deletable-item data-path=\"skills.categorized.{{catIndex}}.skill_list.{{skillIndex}}\">\r\n                                <span data-editable data-path=\"skills.categorized.{{catIndex}}.skill_list.{{skillIndex}}\">{{skill}}</span>\r\n                            </li>\r\n                            {{/each}}\r\n                        </ul>\r\n                    </div>\r\n                    {{/each}}\r\n                </section>\r\n                ",
  "languages": "\r\n                <section class=\"cv-section\">\r\n                    <h2 class=\"section-title\" data-editable data-path=\"section_metadata.languages.title\">{{section_metadata.languages.title}}</h2>\r\n                    {{#each languages as |lang langIndex|}}\r\n                    <div class=\"language-item\" data-deletable-item data-path=\"languages.{{langIndex}}\">\r\n                        <span class=\"language-name\" data-editable data-path=\"languages.{{langIndex}}.language_name\">{{lang.language_name}}</span>: <span class=\"proficiency\" data-editable data-path=\"languages.{{langIndex}}.proficiency\">{{lang.proficiency}}</span>\r\n                    </div>\r\n                    {{/each}}\r\n                </section>\r\n                ",
  "experience": "\r\n                <section class=\"cv-section\">\r\n                    <h2 class=\"section-title\" data-editable data-path=\"section_metadata.experience.title\">{{section_metadata.experience.title}}</h2>\r\n                    {{#each experience as |job jobIndex|}}\r\n                    <div class=\"experience-item\" data-deletable-item data-path=\"experience.{{jobIndex}}\">\r\n                        <div class=\"experience-header\">\r\n                            <div class=\"company-details\">\r\n                                <h3 class=\"job-title\" data-editable data-path=\"experience.{{jobIndex}}.job_title\">{{job.job_title}}</h3>\r\n                                <p class=\"company-name\" data-editable data-path=\"experience.{{jobIndex}}.company_name\">{{job.company_name}}</p>\r\n                            </div>\r\n                            <div class=\"experience-date\">\r\n                                <span data-editable data-path=\"experience.{{jobIndex}}.start_date\">{{formatDate job.start_date}}</span>{{#if job.start_date}}{{#if job.end_date}} – {{/if}}{{/if}}<span data-editable data-path=\"experience.{{jobIndex}}.end_date\">{{formatDate job.end_date}}</span>\r\n                            </div>\r\n                        </div>\r\n                        {{#if job.description}}\r\n                        <div class=\"job-description\" data-editable data-path=\"experience.{{jobIndex}}.description\">{{{job.description}}}</div>\r\n                        {{/if}}\r\n                        {{#if job.highlights}}\r\n                        <ul class=\"highlights-list\">\r\n                            {{#each job.highlights as |highlight highlightIndex|}}\r\n                            <li data-deletable-item data-path=\"experience.{{jobIndex}}.highlights.{{highlightIndex}}\">\r\n                                <span data-editable data-path=\"experience.{{jobIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</span>\r\n                            </li>\r\n                            {{/each}}\r\n                        </ul>\r\n                        {{/if}}\r\n                    </div>\r\n                    {{/each}}\r\n                </section>\r\n                ",
  "projects": "\r\n                <section class=\"cv-section\">\r\n                    <h2 class=\"section-title\" data-editable data-path=\"section_metadata.projects.title\">{{section_metadata.projects.title}}</h2>\r\n                    {{#each projects as |proj projIndex|}}\r\n                    <div class=\"project-item\" data-deletable-item data-path=\"projects.{{projIndex}}\">\r\n                        <h3 class=\"project-name\" data-editable data-path=\"projects.{{projIndex}}.project_name\">{{proj.project_name}}</h3>\r\n                        {{#if proj.role}}\r\n                        <p class=\"project-role\" data-editable data-path=\"projects.{{projIndex}}.role\">{{proj.role}}</p>\r\n                        {{/if}}\r\n                        {{#if proj.project_url}}\r\n                        <div class=\"project-url\">\r\n                            <a href=\"{{proj.project_url}}\" target=\"_blank\" data-editable data-path=\"projects.{{projIndex}}.project_url\">{{proj.project_url}}</a>\r\n                        </div>\r\n                        {{/if}}\r\n                        {{#if proj.repository_url}}\r\n                        <div class=\"repository-url\">\r\n                            <strong>Repository: </strong>\r\n                            <a href=\"{{proj.repository_url}}\" target=\"_blank\" data-editable data-path=\"projects.{{projIndex}}.repository_url\">{{proj.repository_url}}</a>\r\n                        </div>\r\n                        {{/if}}\r\n                        {{#if proj.description}}\r\n                        <div class=\"project-description\" data-editable data-path=\"projects.{{projIndex}}.description\">{{{proj.description}}}</div>\r\n                        {{/if}}\r\n                        {{#if proj.highlights}}\r\n                        <ul class=\"highlights-list\">\r\n                            {{#each proj.highlights as |highlight highlightIndex|}}\r\n                            <li data-deletable-item data-path=\"projects.{{projIndex}}.highlights.{{highlightIndex}}\">\r\n                                <span data-editable data-path=\"projects.{{projIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</span>\r\n                            </li>\r\n                            {{/each}}\r\n                        </ul>\r\n                        {{/if}}\r\n                        {{#if proj.technologies_used}}\r\n                        <div class=\"technologies-used\">\r\n                            <strong>Technologies: </strong>\r\n                            {{#each proj.technologies_used as |tech techIndex|}}\r\n                            <span class=\"tech-tag\" data-deletable-item data-path=\"projects.{{projIndex}}.technologies_used.{{techIndex}}\">\r\n                                <span data-editable data-path=\"projects.{{projIndex}}.technologies_used.{{techIndex}}\">{{tech}}</span>{{#unless @last}}, {{/unless}}\r\n                            </span>\r\n                            {{/each}}\r\n                        </div>\r\n                        {{/if}}\r\n                    </div>\r\n                    {{/each}}\r\n                </section>\r\n                ",
  "certifications": "\r\n                <section class=\"cv-section\">\r\n                    <h2 class=\"section-title\" data-editable data-path=\"section_metadata.certifications.title\">{{section_metadata.certifications.title}}</h2>\r\n                    {{#each certifications as |cert certIndex|}}\r\n                    <div class=\"certification-item\" data-deletable-item data-path=\"certifications.{{certIndex}}\">\r\n                        <h3 class=\"certification-name\" data-editable data-path=\"certifications.{{certIndex}}.name\">{{cert.name}}</h3>\r\n                        <p class=\"issuing-org\" data-editable data-path=\"certifications.{{certIndex}}.issuing_organization\">{{cert.issuing_organization}}</p>\r\n                    </div>\r\n                    {{/each}}\r\n                </section>\r\n                ",
  "awards": "\r\n                <section class=\"cv-section\">\r\n                    <h2 class=\"section-title\" data-editable data-path=\"section_metadata.awards.title\">{{section_metadata.awards.title}}</h2>\r\n                    {{#each awards as |award awardIndex|}}\r\n                    <div class=\"award-item\" data-deletable-item data-path=\"awards.{{awardIndex}}\">\r\n                        <h3 class=\"award-name\" data-editable data-path=\"awards.{{awardIndex}}.name\">{{award.name}}</h3>\r\n                        <p class=\"awarding-body\" data-editable data-path=\"awards.{{awardIndex}}.awarding_body\">{{award.awarding_body}}</p>\r\n                    </div>\r\n                    {{/each}}\r\n                </section>\r\n                ",
  "publications": "\r\n                <section class=\"cv-section\">\r\n                    <h2 class=\"section-title\" data-editable data-path=\"section_metadata.publications.title\">{{section_metadata.publications.title}}</h2>\r\n                    {{#each publications as |pub pubIndex|}}\r\n                    <div class=\"publication-item\" data-deletable-item data-path=\"publications.{{pubIndex}}\">\r\n                        <h3 class=\"publication-title\" data-editable data-path=\"publications.{{pubIndex}}.title\">{{pub.title}}</h3>\r\n                        <p class=\"publisher\" data-editable data-path=\"publications.{{pubIndex}}.publisher_or_conference\">{{pub.publisher_or_conference}}</p>\r\n                    </div>\r\n                    {{/each}}\r\n                </section>\r\n                ",
  "volunteer_experience": "\r\n                <section class=\"cv-section\">\r\n                    <h2 class=\"section-title\" data-editable data-path=\"section_metadata.volunteer_experience.title\">{{section_metadata.volunteer_experience.title}}</h2>\r\n                    {{#each volunteer_experience as |vol volIndex|}}\r\n                    <div class=\"volunteer-item\" data-deletable-item data-path=\"volunteer_experience.{{volIndex}}\">\r\n                        <h3 class=\"organization-name\" data-editable data-path=\"volunteer_experience.{{volIndex}}.organization_name\">{{vol.organization_name}}</h3>\r\n                        <p class=\"volunteer-role\" data-editable data-path=\"volunteer_experience.{{volIndex}}.role\">{{vol.role}}</p>\r\n                    </div>\r\n                    {{/each}}\r\n                </section>\r\n                "
};

// NEW ARCHITECTURE: Global CSS (applies to entire template)
const globalCss = `/* General Body Styles */
body {
    background-color: var(--colors-background-page);
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body-text);
    font-weight: var(--typography-font-weight-body);
    line-height: var(--typography-line-spacing-paragraph);
    color: var(--colors-text-body);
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
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-text-headings);
    margin: 0;
}



.applicant-title {
    font-size: var(--typography-font-size-sub-header);
    color: var(--colors-text-subtle-text);
    text-transform: uppercase;
    letter-spacing: var(--typography-letter-spacing-title);
    margin-top: var(--layout-spacing-small);
}



.divider {
    border-bottom: 1px solid var(--colors-theme-primary-accent);
    margin-bottom: var(--layout-spacing-between-sections);
}



/* Main Layout */
.cv-main {
    display: flex;
    gap: var(--layout-columns-gap);
}



.left-column {
    width: var(--layout-columns-left-width);
    padding-right: var(--layout-columns-gap);
    border-right: 1px solid var(--colors-theme-secondary-accent);
}



.right-column {
    flex: 1;
}



/* Section Styles */
.cv-section {
    margin-bottom: var(--layout-spacing-between-sections);
}



.section-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-text-headings);
    margin-bottom: var(--layout-margins-below-heading);
    padding-bottom: var(--layout-spacing-small);
    border-bottom: 1px solid var(--colors-theme-secondary-accent);
}



.institution, .job-title, .project-name, .certification-name, .award-name, .publication-title, .organization-name {
    font-size: var(--typography-font-size-item-title);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
}



.degree, .company-name, .volunteer-role, .publisher, .awarding-body, .issuing-org {
    font-size: var(--typography-font-size-item-subtitle);
    color: var(--colors-text-body);
}`;

// NEW ARCHITECTURE: Section-specific CSS
const sectionCss = {
  "experience": "\r\n\r\n/* Specific Section Items */\r\n.contact-item, .education-item, .skills-category, .language-item, .experience-item, .project-item, .certification-item, .award-item, .publication-item, .volunteer-item {\r\n    margin-bottom: var(--layout-margins-between-items);\r\n}\n\n\r\n\r\n.education-date, .experience-date {\r\n    font-size: var(--typography-font-size-small-text);\r\n    color: var(--colors-text-subtle-text);\r\n}\n\n\r\n\r\n.experience-header {\r\n    display: flex;\r\n    justify-content: space-between;\r\n    align-items: flex-start;\r\n    margin-bottom: var(--layout-spacing-small);\r\n}\n\n",
  "skills": "\r\n\r\n.skills-list, .highlights-list {\r\n    list-style-type: disc;\r\n    padding-left: var(--layout-spacing-list-indent);\r\n}\r\n\n\n"
};

export const classic_harmonyData = {
  seed_key: 'classic-harmony',
  name: 'Classic Harmony',
  description: `A two-column CV template with a classic and elegant design, featuring a prominent header and distinct sections for professional and personal details. Inspired by the provided image.`,
  styleIds: ["classic","elegant"],
  
  // NEW ARCHITECTURE FIELDS
  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  
  // Style variables (unchanged)
  style_variables: styleVariables,
  is_public: true,
};
