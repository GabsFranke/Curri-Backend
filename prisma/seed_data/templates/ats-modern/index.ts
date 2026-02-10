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
            <h1 class="cv-name" data-editable data-path="about_me.full_name">{{full_name}}</h1>
            {{#if target_job_title}}
                <h2 class="cv-job-title" data-editable data-path="about_me.target_job_title">{{target_job_title}}</h2>
            {{/if}}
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
                {{#each links}}
                    <div class="contact-item" data-deletable-item data-path="about_me.links.{{@index}}">
                        <span data-editable data-path="about_me.links.{{@index}}.value">{{value}}</span>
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

        {{#> section "certifications"}}{{/section}}
        
        {{#> section "awards"}}{{/section}}

        {{#> section "publications"}}{{/section}}

        {{#> section "volunteer_experience"}}{{/section}}

        {{#> section "languages"}}{{/section}}
    </main>
</div>
`;

// NEW ARCHITECTURE: Section content (individual section HTML)
const sections = {
  "summary": "\r\n            <section class=\"cv-section summary-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.summary.title\">{{section_metadata.summary.title}}</h3>\r\n                <div class=\"section-content\" data-editable data-path=\"summary\">{{{summary}}}</div>\r\n            </section>\r\n        ",
  "experience": "\r\n            <section class=\"cv-section experience-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.experience.title\">{{section_metadata.experience.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each experience as |job jobIndex|}}\r\n                        <div class=\"experience-item\" data-deletable-item data-path=\"experience.{{jobIndex}}\">\r\n                            <h4 class=\"item-title\" data-editable data-path=\"experience.{{jobIndex}}.job_title\">{{job.job_title}}</h4>\r\n                            <div class=\"item-subtitle\">\r\n                                <span data-editable data-path=\"experience.{{jobIndex}}.company_name\">{{job.company_name}}</span>\r\n                                {{#if job.location}}\r\n                                    <span class=\"location-separator\"> • </span>\r\n                                    <span data-editable data-path=\"experience.{{jobIndex}}.location\">{{job.location}}</span>\r\n                                {{/if}}\r\n                            </div>\r\n                            <div class=\"item-date-range\">\r\n                                <span data-editable data-path=\"experience.{{jobIndex}}.start_date\">{{formatDate job.start_date}}</span>\r\n                                <span> – </span>\r\n                                <span data-editable data-path=\"experience.{{jobIndex}}.end_date\">{{formatDate job.end_date}}</span>\r\n                            </div>\r\n                            {{#if job.description}}\r\n                                <div class=\"item-description\" data-editable data-path=\"experience.{{jobIndex}}.description\">{{{job.description}}}</div>\r\n                            {{/if}}\r\n                            {{#if job.highlights}}\r\n                                <ul class=\"highlights-list\">\r\n                                    {{#each job.highlights as |highlight highlightIndex|}}\r\n                                        <li class=\"highlight-item\" data-editable data-deletable-item data-path=\"experience.{{jobIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</li>\r\n                                    {{/each}}\r\n                                </ul>\r\n                            {{/if}}\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n        ",
  "education": "\r\n            <section class=\"cv-section education-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.education.title\">{{section_metadata.education.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each education as |edu eduIndex|}}\r\n                        <div class=\"education-item\" data-deletable-item data-path=\"education.{{eduIndex}}\">\r\n                            <h4 class=\"item-title\" data-editable data-path=\"education.{{eduIndex}}.institution_name\">{{edu.institution_name}}</h4>\r\n                            <div class=\"item-subtitle\">\r\n                                <span data-editable data-path=\"education.{{eduIndex}}.degree_name\">{{edu.degree_name}}</span>\r\n                                {{#if edu.field_of_study}}\r\n                                    <span class=\"separator\">, </span>\r\n                                    <span data-editable data-path=\"education.{{eduIndex}}.field_of_study\">{{edu.field_of_study}}</span>\r\n                                {{/if}}\r\n                            </div>\r\n                            <div class=\"item-date-range\">\r\n                                <span data-editable data-path=\"education.{{eduIndex}}.start_date\">{{formatDate edu.start_date}}</span>\r\n                                <span> – </span>\r\n                                <span data-editable data-path=\"education.{{eduIndex}}.end_date\">{{formatDate edu.end_date}}</span>\r\n                            </div>\r\n                            {{#if edu.description}}\r\n                                <div class=\"item-description\" data-editable data-path=\"education.{{eduIndex}}.description\">{{{edu.description}}}</div>\r\n                            {{/if}}\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n        ",
  "projects": "\r\n            <section class=\"cv-section projects-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.projects.title\">{{section_metadata.projects.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each projects as |proj projIndex|}}\r\n                        <div class=\"project-item\" data-deletable-item data-path=\"projects.{{projIndex}}\">\r\n                            <h4 class=\"item-title\" data-editable data-path=\"projects.{{projIndex}}.project_name\">{{proj.project_name}}</h4>\r\n                            {{#if proj.role}}\r\n                                <div class=\"item-subtitle\" data-editable data-path=\"projects.{{projIndex}}.role\">{{proj.role}}</div>\r\n                            {{/if}}\r\n                            {{#if proj.project_url}}\r\n                                <div class=\"project-url\">\r\n                                    <a href=\"{{proj.project_url}}\" target=\"_blank\" data-editable data-path=\"projects.{{projIndex}}.project_url\">{{proj.project_url}}</a>\r\n                                </div>\r\n                            {{/if}}\r\n                            {{#if proj.repository_url}}\r\n                                <div class=\"repository-url\">\r\n                                    <strong>Repository: </strong>\r\n                                    <a href=\"{{proj.repository_url}}\" target=\"_blank\" data-editable data-path=\"projects.{{projIndex}}.repository_url\">{{proj.repository_url}}</a>\r\n                                </div>\r\n                            {{/if}}\r\n                            {{#if proj.start_date}}\r\n                                <div class=\"item-date-range\">\r\n                                    <span data-editable data-path=\"projects.{{projIndex}}.start_date\">{{formatDate proj.start_date}}</span>{{#if proj.end_date}} – <span data-editable data-path=\"projects.{{projIndex}}.end_date\">{{formatDate proj.end_date}}</span>{{/if}}\r\n                                </div>\r\n                            {{/if}}\r\n                            {{#if proj.description}}\r\n                                <div class=\"item-description\" data-editable data-path=\"projects.{{projIndex}}.description\">{{{proj.description}}}</div>\r\n                            {{/if}}\r\n                            {{#if proj.highlights}}\r\n                                <ul class=\"highlights-list\">\r\n                                    {{#each proj.highlights as |highlight highlightIndex|}}\r\n                                        <li class=\"highlight-item\" data-editable data-deletable-item data-path=\"projects.{{projIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</li>\r\n                                    {{/each}}\r\n                                </ul>\r\n                            {{/if}}\r\n                            {{#if proj.technologies_used}}\r\n                                <div class=\"tech-list\">\r\n                                    <strong>Technologies: </strong>\r\n                                    {{#each proj.technologies_used as |tech techIndex|}}\r\n                                        <span class=\"tech-item\" data-editable data-deletable-item data-path=\"projects.{{projIndex}}.technologies_used.{{techIndex}}\">{{tech}}</span>{{#unless @last}}, {{/unless}}\r\n                                    {{/each}}\r\n                                </div>\r\n                            {{/if}}\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n        ",
  "skills": "\r\n            <section class=\"cv-section skills-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.skills.title\">{{section_metadata.skills.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#if skills.summary_text}}\r\n                        <div class=\"skills-summary\" data-editable data-path=\"skills.summary_text\">{{skills.summary_text}}</div>\r\n                    {{/if}}\r\n                    {{#each skills.categorized as |category catIndex|}}\r\n                        <div class=\"skill-category\" data-deletable-item data-path=\"skills.categorized.{{catIndex}}\">\r\n                            <h4 class=\"category-title\" data-editable data-path=\"skills.categorized.{{catIndex}}.category_name\">{{category.category_name}}</h4>\r\n                            <div class=\"skill-list\">\r\n                                {{#each category.skill_list as |skill skillIndex|}}\r\n                                    <span class=\"skill-item\" data-editable data-deletable-item data-path=\"skills.categorized.{{catIndex}}.skill_list.{{skillIndex}}\">{{skill}}</span>{{#unless @last}}, {{/unless}}\r\n                                {{/each}}\r\n                            </div>\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n        ",
  "certifications": "\r\n            <section class=\"cv-section certifications-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.certifications.title\">{{section_metadata.certifications.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each certifications as |cert certIndex|}}\r\n                        <div class=\"certification-item\" data-deletable-item data-path=\"certifications.{{certIndex}}\">\r\n                            <h4 class=\"item-title\" data-editable data-path=\"certifications.{{certIndex}}.name\">{{cert.name}}</h4>\r\n                            <div class=\"item-subtitle\">\r\n                                <span data-editable data-path=\"certifications.{{certIndex}}.issuing_organization\">{{cert.issuing_organization}}</span>\r\n                                {{#if cert.date_obtained}}\r\n                                    <span class=\"separator\"> | </span>\r\n                                    <span data-editable data-path=\"certifications.{{certIndex}}.date_obtained\">{{formatDate cert.date_obtained}}</span>\r\n                                {{/if}}\r\n                            </div>\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n        ",
  "awards": "\r\n            <section class=\"cv-section awards-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.awards.title\">{{section_metadata.awards.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each awards as |award awardIndex|}}\r\n                        <div class=\"award-item\" data-deletable-item data-path=\"awards.{{awardIndex}}\">\r\n                             <h4 class=\"item-title\" data-editable data-path=\"awards.{{awardIndex}}.name\">{{award.name}}</h4>\r\n                            <div class=\"item-subtitle\">\r\n                                <span data-editable data-path=\"awards.{{awardIndex}}.awarding_body\">{{award.awarding_body}}</span>\r\n                                {{#if award.date_awarded}}\r\n                                    <span class=\"separator\"> | </span>\r\n                                    <span data-editable data-path=\"awards.{{awardIndex}}.date_awarded\">{{formatDate award.date_awarded}}</span>\r\n                                {{/if}}\r\n                            </div>\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n        ",
  "publications": "\r\n            <section class=\"cv-section publications-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.publications.title\">{{section_metadata.publications.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each publications as |pub pubIndex|}}\r\n                        <div class=\"publication-item\" data-deletable-item data-path=\"publications.{{pubIndex}}\">\r\n                            <h4 class=\"item-title\" data-editable data-path=\"publications.{{pubIndex}}.title\">{{pub.title}}</h4>\r\n                            <div class=\"item-subtitle\">\r\n                                <span data-editable data-path=\"publications.{{pubIndex}}.publisher_or_conference\">{{pub.publisher_or_conference}}</span>\r\n                                {{#if pub.publication_date}}\r\n                                    <span class=\"separator\"> | </span>\r\n                                    <span data-editable data-path=\"publications.{{pubIndex}}.publication_date\">{{formatDate pub.publication_date}}</span>\r\n                                {{/if}}\r\n                            </div>\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n        ",
  "volunteer_experience": "\r\n            <section class=\"cv-section volunteer-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.volunteer_experience.title\">{{section_metadata.volunteer_experience.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each volunteer_experience as |vol volIndex|}}\r\n                        <div class=\"volunteer-item\" data-deletable-item data-path=\"volunteer_experience.{{volIndex}}\">\r\n                            <h4 class=\"item-title\" data-editable data-path=\"volunteer_experience.{{volIndex}}.organization_name\">{{vol.organization_name}}</h4>\r\n                            <div class=\"item-subtitle\" data-editable data-path=\"volunteer_experience.{{volIndex}}.role\">{{vol.role}}</div>\r\n                            <div class=\"item-date-range\">\r\n                                <span data-editable data-path=\"volunteer_experience.{{volIndex}}.start_date\">{{formatDate vol.start_date}}</span>\r\n                                <span> – </span>\r\n                                <span data-editable data-path=\"volunteer_experience.{{volIndex}}.end_date\">{{formatDate vol.end_date}}</span>\r\n                            </div>\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n        ",
  "languages": "\r\n            <section class=\"cv-section languages-section\">\r\n                <h3 class=\"section-title\" data-editable data-path=\"section_metadata.languages.title\">{{section_metadata.languages.title}}</h3>\r\n                <div class=\"section-content\">\r\n                    {{#each languages as |lang langIndex|}}\r\n                        <div class=\"language-item\" data-deletable-item data-path=\"languages.{{langIndex}}\">\r\n                            <span class=\"language-name\" data-editable data-path=\"languages.{{langIndex}}.language_name\">{{lang.language_name}}</span>\r\n                            <span class=\"language-proficiency\" data-editable data-path=\"languages.{{langIndex}}.proficiency\"> ({{lang.proficiency}})</span>\r\n                        </div>\r\n                    {{/each}}\r\n                </div>\r\n            </section>\r\n        "
};

// NEW ARCHITECTURE: Global CSS (applies to entire template)
const globalCss = `
body {
    background-color: var(--colors-background-page);
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body);
    font-weight: var(--typography-font-weight-body);
    color: var(--colors-text-body);
    line-height: var(--typography-line-spacing-paragraph);
}



.cv-container {
    background-color: var(--colors-background-page);
}



.cv-header {
    text-align: center;
    margin-bottom: var(--layout-spacing-between-sections);
}



.cv-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-text-headings);
    margin: 0 0 var(--layout-margins-below-heading);
    line-height: var(--typography-line-spacing-headings);
}



.cv-job-title {
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-theme-accent);
    margin: 0 0 var(--layout-margins-below-heading);
    line-height: var(--typography-line-spacing-headings);
}



.contact-info {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--layout-spacing-contact-info-gap);
    font-size: var(--typography-font-size-body);
    color: var(--colors-text-subtle);
}



.cv-section {
    margin-bottom: var(--layout-spacing-between-sections);
}



.section-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-text-headings);
    margin: 0 0 var(--layout-margins-below-section-title);
    padding-bottom: var(--layout-padding-section-title-bottom);
    border-bottom: 1px solid var(--colors-theme-divider);
    line-height: var(--typography-line-spacing-headings);
}



.item-title {
    font-size: var(--typography-font-size-item-title);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin: 0 0 var(--layout-margins-below-item-title);
}



.item-subtitle,
.item-date-range {
    font-size: var(--typography-font-size-item-subtitle);
    color: var(--colors-text-subtle);
    margin-bottom: var(--layout-margins-below-item-title);
}



.item-description {
    margin-top: var(--layout-margins-item-description-top);
}



.highlights-list {
    margin-top: var(--layout-margins-item-description-top);
    padding-left: var(--layout-padding-highlights-list-left);
}



.highlight-item {
    margin-bottom: var(--layout-margins-highlight-item-bottom);
}



.skill-category {
    margin-bottom: var(--layout-margins-skill-category-bottom);
}



.category-title {
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin-bottom: var(--layout-margins-category-title-bottom);
}



.skill-list {
    color: var(--colors-text-body);
}



.language-item {
    display: inline-block;
    margin-right: var(--layout-margins-language-item-right);
}
`;

// NEW ARCHITECTURE: Section-specific CSS
const sectionCss = {
  "experience": "\r\n\r\n.experience-item,\r\n.education-item,\r\n.project-item,\r\n.certification-item,\r\n.award-item,\r\n.publication-item,\r\n.volunteer-item {\r\n    margin-bottom: var(--layout-margins-between-items);\r\n}\n\n"
};

export const ats_modernData = {
  seed_key: 'ats-modern',
  name: 'ATS Modern',
  description: `A clean, modern template optimized for Applicant Tracking Systems (ATS), ensuring readability for both humans and machines.`,
  styleIds: ["modern","ats"],
  
  // NEW ARCHITECTURE FIELDS
  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  
  // Style variables (unchanged)
  style_variables: styleVariables,
  is_public: true,
};
