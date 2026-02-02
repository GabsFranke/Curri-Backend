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
    <title>The Executive</title>
</head>
<body>
    <div class="cv-container">
        <aside class="sidebar">
            <div class="sidebar-content">
                {{#with about_me}}
                <header class="cv-header">
                    <h1 class="cv-name" data-editable data-path="about_me.full_name">{{full_name}}</h1>
                    {{#if target_job_title}}
                    <h2 class="cv-job-title" data-editable data-path="about_me.target_job_title">{{target_job_title}}</h2>
                    {{/if}}
                </header>
                
                <section class="contact-info">
                    <h3 class="sidebar-title">Contact</h3>
                    <ul class="contact-list">
                        {{#if email}}
                        <li data-editable data-path="about_me.email">{{email}}</li>
                        {{/if}}
                        {{#if phone}}
                        <li data-editable data-path="about_me.phone">{{phone}}</li>
                        {{/if}}
                        {{#if address}}
                        <li data-editable data-path="about_me.address">{{address}}</li>
                        {{/if}}
                        {{#each links as |link linkIndex|}}
                        <li data-deletable-item data-path="about_me.links.{{linkIndex}}">
                            <span data-editable data-path="about_me.links.{{linkIndex}}.value">{{link.value}}</span>
                        </li>
                        {{/each}}
                    </ul>
                </section>
                {{/with}}

                {{#> section "skills"}}{{/section}}

                {{#> section "languages"}}{{/section}}
            </div>
        </aside>

        <main class="main-content">
            {{#> section "summary"}}{{/section}}

            {{#> section "experience"}}{{/section}}

            {{#> section "education"}}{{/section}}
            
            {{#> section "projects"}}{{/section}}

            {{#> section "certifications"}}{{/section}}

            {{#> section "awards"}}{{/section}}

            {{#> section "publications"}}{{/section}}

            {{#> section "volunteer_experience"}}{{/section}}
        </main>
    </div>
</body>
</html>
`;

// NEW ARCHITECTURE: Section content (individual section HTML)
const sections = {
  "skills": "\r\n                <section class=\"cv-section skills-section\">\r\n                    <h3 class=\"sidebar-title\" data-editable data-path=\"section_metadata.skills.title\">{{section_metadata.skills.title}}</h3>\r\n                    {{#if skills.summary_text}}\r\n                    <p class=\"skills-summary\" data-editable data-path=\"skills.summary_text\">{{{skills.summary_text}}}</p>\r\n                    {{/if}}\r\n                    {{#each skills.categorized as |category categoryIndex|}}\r\n                    <div class=\"skill-category\" data-deletable-item data-path=\"skills.categorized.{{categoryIndex}}\">\r\n                        <h4 class=\"skill-category-title\" data-editable data-path=\"skills.categorized.{{categoryIndex}}.category_name\">{{category.category_name}}</h4>\r\n                        <ul class=\"skill-list\">\r\n                            {{#each category.skill_list as |skill skillIndex|}}\r\n                            <li class=\"skill-item\" data-deletable-item data-path=\"skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}\">\r\n                                <span data-editable data-path=\"skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}\">{{skill}}</span>\r\n                            </li>\r\n                            {{/each}}\r\n                        </ul>\r\n                    </div>\r\n                    {{/each}}\r\n                </section>\r\n                ",
  "languages": "\r\n                <section class=\"cv-section languages-section\">\r\n                    <h3 class=\"sidebar-title\" data-editable data-path=\"section_metadata.languages.title\">{{section_metadata.languages.title}}</h3>\r\n                    <ul class=\"languages-list\">\r\n                        {{#each languages as |language languageIndex|}}\r\n                        <li class=\"language-item\" data-deletable-item data-path=\"languages.{{languageIndex}}\">\r\n                            <span class=\"language-name\" data-editable data-path=\"languages.{{languageIndex}}.language_name\">{{language.language_name}}</span> - <span class=\"language-proficiency\" data-editable data-path=\"languages.{{languageIndex}}.proficiency\">{{language.proficiency}}</span>\r\n                        </li>\r\n                        {{/each}}\r\n                    </ul>\r\n                </section>\r\n                ",
  "summary": "\r\n            <section class=\"cv-section summary-section\">\r\n                <h2 class=\"section-title\" data-editable data-path=\"section_metadata.summary.title\">{{section_metadata.summary.title}}</h2>\r\n                <div class=\"summary-text\" data-editable data-path=\"summary\">{{{summary}}}</div>\r\n            </section>\r\n            ",
  "experience": "\r\n            <section class=\"cv-section\">\r\n                <h2 class=\"section-title\" data-editable data-path=\"section_metadata.experience.title\">{{section_metadata.experience.title}}</h2>\r\n                {{#each experience as |job experienceIndex|}}\r\n                <div class=\"experience-item\" data-deletable-item data-path=\"experience.{{experienceIndex}}\">\r\n                    <div class=\"item-header\">\r\n                        <h3 class=\"job-title\" data-editable data-path=\"experience.{{experienceIndex}}.job_title\">{{job.job_title}}</h3>\r\n                        <div class=\"date-range\">\r\n                            <span data-editable data-path=\"experience.{{experienceIndex}}.start_date\">{{formatDate job.start_date}}</span>{{#if job.start_date}}{{#if job.end_date}} – {{/if}}{{/if}}<span data-editable data-path=\"experience.{{experienceIndex}}.end_date\">{{formatDate job.end_date}}</span>\r\n                        </div>\r\n                    </div>\r\n                    <div class=\"company-info\">\r\n                        <span class=\"company-name\" data-editable data-path=\"experience.{{experienceIndex}}.company_name\">{{job.company_name}}</span>{{#if job.location}} • <span class=\"location\" data-editable data-path=\"experience.{{experienceIndex}}.location\">{{job.location}}</span>{{/if}}\r\n                    </div>\r\n                    {{#if job.description}}\r\n                    <div class=\"job-description\" data-editable data-path=\"experience.{{experienceIndex}}.description\">{{{job.description}}}</div>\r\n                    {{/if}}\r\n                    {{#if job.highlights}}\r\n                    <ul class=\"highlights-list\">\r\n                        {{#each job.highlights as |highlight highlightIndex|}}\r\n                        <li class=\"highlight-item\" data-deletable-item data-path=\"experience.{{experienceIndex}}.highlights.{{highlightIndex}}\">\r\n                            <span data-editable data-path=\"experience.{{experienceIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</span>\r\n                        </li>\r\n                        {{/each}}\r\n                    </ul>\r\n                    {{/if}}\r\n                </div>\r\n                {{/each}}\r\n            </section>\r\n            ",
  "education": "\r\n            <section class=\"cv-section\">\r\n                <h2 class=\"section-title\" data-editable data-path=\"section_metadata.education.title\">{{section_metadata.education.title}}</h2>\r\n                {{#each education as |edu educationIndex|}}\r\n                <div class=\"education-item\" data-deletable-item data-path=\"education.{{educationIndex}}\">\r\n                    <div class=\"item-header\">\r\n                        <h3 class=\"degree-name\" data-editable data-path=\"education.{{educationIndex}}.degree_name\">{{edu.degree_name}}</h3>\r\n                        <div class=\"date-range\">\r\n                            <span data-editable data-path=\"education.{{educationIndex}}.start_date\">{{formatDate edu.start_date}}</span>{{#if edu.start_date}}{{#if edu.end_date}} – {{/if}}{{/if}}<span data-editable data-path=\"education.{{educationIndex}}.end_date\">{{formatDate edu.end_date}}</span>\r\n                        </div>\r\n                    </div>\r\n                    <div class=\"institution-info\">\r\n                        <span class=\"institution-name\" data-editable data-path=\"education.{{educationIndex}}.institution_name\">{{edu.institution_name}}</span>{{#if edu.field_of_study}}, <span class=\"field-of-study\" data-editable data-path=\"education.{{educationIndex}}.field_of_study\">{{edu.field_of_study}}</span>{{/if}}\r\n                    </div>\r\n                     {{#if edu.description}}\r\n                    <div class=\"education-description\" data-editable data-path=\"education.{{educationIndex}}.description\">{{{edu.description}}}</div>\r\n                    {{/if}}\r\n                </div>\r\n                {{/each}}\r\n            </section>\r\n            ",
  "projects": "\r\n            <section class=\"cv-section\">\r\n                <h2 class=\"section-title\" data-editable data-path=\"section_metadata.projects.title\">{{section_metadata.projects.title}}</h2>\r\n                {{#each projects as |proj projectIndex|}}\r\n                <div class=\"project-item\" data-deletable-item data-path=\"projects.{{projectIndex}}\">\r\n                    <div class=\"item-header\">\r\n                        <h3 class=\"project-name\" data-editable data-path=\"projects.{{projectIndex}}.project_name\">{{proj.project_name}}</h3>\r\n                        {{#if proj.start_date}}\r\n                        <div class=\"date-range\">\r\n                            <span data-editable data-path=\"projects.{{projectIndex}}.start_date\">{{formatDate proj.start_date}}</span>{{#if proj.end_date}} – <span data-editable data-path=\"projects.{{projectIndex}}.end_date\">{{formatDate proj.end_date}}</span>{{/if}}\r\n                        </div>\r\n                        {{/if}}\r\n                    </div>\r\n                    {{#if proj.role}}\r\n                    <div class=\"project-role\" data-editable data-path=\"projects.{{projectIndex}}.role\">{{proj.role}}</div>\r\n                    {{/if}}\r\n                    {{#if proj.project_url}}\r\n                    <div class=\"project-url\">\r\n                        <a href=\"{{proj.project_url}}\" target=\"_blank\" data-editable data-path=\"projects.{{projectIndex}}.project_url\">{{proj.project_url}}</a>\r\n                    </div>\r\n                    {{/if}}\r\n                    {{#if proj.repository_url}}\r\n                    <div class=\"repository-url\">\r\n                        <strong>Repository: </strong>\r\n                        <a href=\"{{proj.repository_url}}\" target=\"_blank\" data-editable data-path=\"projects.{{projectIndex}}.repository_url\">{{proj.repository_url}}</a>\r\n                    </div>\r\n                    {{/if}}\r\n                    {{#if proj.description}}\r\n                    <div class=\"project-description\" data-editable data-path=\"projects.{{projectIndex}}.description\">{{{proj.description}}}</div>\r\n                    {{/if}}\r\n                    {{#if proj.highlights}}\r\n                    <ul class=\"highlights-list\">\r\n                        {{#each proj.highlights as |highlight highlightIndex|}}\r\n                        <li class=\"highlight-item\" data-deletable-item data-path=\"projects.{{projectIndex}}.highlights.{{highlightIndex}}\">\r\n                            <span data-editable data-path=\"projects.{{projectIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</span>\r\n                        </li>\r\n                        {{/each}}\r\n                    </ul>\r\n                    {{/if}}\r\n                    {{#if proj.technologies_used}}\r\n                    <div class=\"technologies-used\">\r\n                        <strong>Technologies: </strong>\r\n                        {{#each proj.technologies_used as |tech techIndex|}}\r\n                        <span class=\"tech-tag\" data-deletable-item data-path=\"projects.{{projectIndex}}.technologies_used.{{techIndex}}\">\r\n                            <span data-editable data-path=\"projects.{{projectIndex}}.technologies_used.{{techIndex}}\">{{tech}}</span>{{#unless @last}}, {{/unless}}\r\n                        </span>\r\n                        {{/each}}\r\n                    </div>\r\n                    {{/if}}\r\n                </div>\r\n                {{/each}}\r\n            </section>\r\n            ",
  "certifications": "\r\n            <section class=\"cv-section\">\r\n                <h2 class=\"section-title\" data-editable data-path=\"section_metadata.certifications.title\">{{section_metadata.certifications.title}}</h2>\r\n                {{#each certifications as |cert certIndex|}}\r\n                <div class=\"certification-item\" data-deletable-item data-path=\"certifications.{{certIndex}}\">\r\n                    <h3 class=\"cert-name\" data-editable data-path=\"certifications.{{certIndex}}.name\">{{cert.name}}</h3>\r\n                    <div class=\"cert-issuer\" data-editable data-path=\"certifications.{{certIndex}}.issuing_organization\">{{cert.issuing_organization}}</div>\r\n                    {{#if cert.date_obtained}}\r\n                    <div class=\"cert-date\" data-editable data-path=\"certifications.{{certIndex}}.date_obtained\">{{formatDate cert.date_obtained}}</div>\r\n                    {{/if}}\r\n                </div>\r\n                {{/each}}\r\n            </section>\r\n            ",
  "awards": "\r\n            <section class=\"cv-section\">\r\n                <h2 class=\"section-title\" data-editable data-path=\"section_metadata.awards.title\">{{section_metadata.awards.title}}</h2>\r\n                {{#each awards as |award awardIndex|}}\r\n                <div class=\"award-item\" data-deletable-item data-path=\"awards.{{awardIndex}}\">\r\n                    <h3 class=\"award-name\" data-editable data-path=\"awards.{{awardIndex}}.name\">{{award.name}}</h3>\r\n                    <div class=\"award-body\" data-editable data-path=\"awards.{{awardIndex}}.awarding_body\">{{award.awarding_body}}</div>\r\n                    {{#if award.date_awarded}}\r\n                    <div class=\"award-date\" data-editable data-path=\"awards.{{awardIndex}}.date_awarded\">{{formatDate award.date_awarded}}</div>\r\n                    {{/if}}\r\n                </div>\r\n                {{/each}}\r\n            </section>\r\n            ",
  "publications": "\r\n            <section class=\"cv-section\">\r\n                <h2 class=\"section-title\" data-editable data-path=\"section_metadata.publications.title\">{{section_metadata.publications.title}}</h2>\r\n                {{#each publications as |pub pubIndex|}}\r\n                <div class=\"publication-item\" data-deletable-item data-path=\"publications.{{pubIndex}}\">\r\n                    <h3 class=\"pub-title\" data-editable data-path=\"publications.{{pubIndex}}.title\">{{pub.title}}</h3>\r\n                    <div class=\"publisher\" data-editable data-path=\"publications.{{pubIndex}}.publisher_or_conference\">{{pub.publisher_or_conference}}</div>\r\n                    {{#if pub.publication_date}}\r\n                    <div class=\"pub-date\" data-editable data-path=\"publications.{{pubIndex}}.publication_date\">{{formatDate pub.publication_date}}</div>\r\n                    {{/if}}\r\n                </div>\r\n                {{/each}}\r\n            </section>\r\n            ",
  "volunteer_experience": "\r\n            <section class=\"cv-section\">\r\n                <h2 class=\"section-title\" data-editable data-path=\"section_metadata.volunteer_experience.title\">{{section_metadata.volunteer_experience.title}}</h2>\r\n                {{#each volunteer_experience as |vol volIndex|}}\r\n                <div class=\"volunteer-item\" data-deletable-item data-path=\"volunteer_experience.{{volIndex}}\">\r\n                    <h3 class=\"vol-role\" data-editable data-path=\"volunteer_experience.{{volIndex}}.role\">{{vol.role}}</h3>\r\n                    <div class=\"vol-org\" data-editable data-path=\"volunteer_experience.{{volIndex}}.organization_name\">{{vol.organization_name}}</div>\r\n                     {{#if vol.description}}\r\n                    <div class=\"volunteer-description\" data-editable data-path=\"volunteer_experience.{{volIndex}}.description\">{{{vol.description}}}</div>\r\n                    {{/if}}\r\n                </div>\r\n                {{/each}}\r\n            </section>\r\n            "
};

// NEW ARCHITECTURE: Global CSS (applies to entire template)
const globalCss = `@import url('https://fonts.googleapis.com/css2?family=Raleway:wght@600;700&family=Roboto:wght@400&display=swap');

body {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body);
    line-height: var(--typography-line-height-body);
    color: var(--colors-text-body);
    background-color: var(--colors-background-main);
    margin: 0;
    padding: 0;
}



.cv-container {
    display: flex;
    background-color: var(--colors-background-main);
}



.sidebar {
    width: 35%;
    background-color: var(--colors-background-sidebar);
    color: var(--colors-text-sidebar);
    padding: var(--layout-padding-sidebar);
}



.main-content {
    width: 65%;
    padding: var(--layout-padding-container);
}



.cv-header {
    text-align: left;
    margin-bottom: var(--layout-margins-section-bottom);
}



.cv-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-h1);
    font-weight: var(--typography-font-weight-bold);
    color: var(--colors-theme-primary);
    margin: 0;
    line-height: var(--typography-line-height-headings);
}



.cv-job-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-h3);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-theme-accent);
    margin-top: var(--layout-margins-below-page-title);
}



.sidebar-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-h3);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-theme-primary);
    border-bottom: 2px solid var(--colors-theme-accent);
    padding-bottom: var(--layout-margins-small-gap);
    margin-bottom: var(--layout-margins-below-sidebar-title);
}



.section-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-h2);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-text-headings);
    margin-bottom: var(--layout-margins-below-section-title);
    border-bottom: 2px solid var(--colors-theme-accent);
    padding-bottom: var(--layout-padding-section-title-bottom);
}



.contact-info li, .language-item {
    margin-bottom: var(--layout-margins-list-item);
}



.skill-category-title {
    font-weight: var(--typography-font-weight-bold);
    color: var(--colors-text-headings);
    margin-bottom: var(--layout-margins-list-item);
}



.skill-list {
    list-style: none;
    padding: 0;
    margin: 0;
}



.skill-item {
    margin-bottom: var(--layout-margins-small-gap);
}



.item-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: var(--layout-margins-small-gap);
}



.job-title, .degree-name, .project-name, .cert-name, .award-name, .pub-title, .vol-role {
    font-size: var(--typography-font-size-h3);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-text-headings);
    margin: 0;
}



.date-range {
    font-size: var(--typography-font-size-small);
    color: var(--colors-text-subtle);
    font-weight: var(--typography-font-weight-normal);
}



.company-info, .institution-info {
    font-weight: var(--typography-font-weight-bold);
    color: var(--colors-text-body);
}



.highlights-list {
    list-style-type: disc;
    padding-left: var(--layout-padding-highlights-list);
    margin-top: var(--layout-margins-above-details);
}



.highlight-item {
    margin-bottom: var(--layout-margins-small-gap);
}



.cv-section {
    margin-bottom: var(--layout-margins-section-bottom);
}
`;

// NEW ARCHITECTURE: Section-specific CSS
const sectionCss = {
  "languages": "\r\n\r\n.contact-info ul, .languages-list {\r\n    list-style: none;\r\n    padding: 0;\r\n    margin: 0;\r\n}\n\n",
  "skills": "\r\n\r\n.skills-section .skill-category {\r\n    margin-bottom: var(--layout-margins-below-sidebar-title);\r\n}\n\n",
  "summary": "\r\n\r\n.summary-text, .job-description, .education-description, .project-description, .volunteer-description {\r\n    margin-top: var(--layout-margins-above-details);\r\n}\n\n",
  "experience": "\r\n\r\n.experience-item, .education-item, .project-item, .certification-item, .award-item, .publication-item, .volunteer-item {\r\n    margin-bottom: var(--layout-margins-item-vertical);\r\n}\n\n"
};

export const the_executiveData = {
  seed_key: 'the-executive',
  name: 'The Executive',
  description: `A sophisticated template that balances corporate professionalism with creative flair.`,
  styleIds: ["creative","corporate"],
  
  // NEW ARCHITECTURE FIELDS
  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  
  // Style variables (unchanged)
  style_variables: styleVariables,
  is_public: true,
};
