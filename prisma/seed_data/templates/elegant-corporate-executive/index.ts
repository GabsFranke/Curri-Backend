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
    <title>{{about_me.full_name}} - Executive Resume</title>
</head>
<body>
    <div class="cv-container">
        <!-- Header Section -->
        <header class="cv-header">
            <div class="header-content">
                <div class="name-section">
                    <h1 class="full-name" data-editable data-path="about_me.full_name">{{about_me.full_name}}</h1>
                    {{#if about_me.target_job_title}}
                    <h2 class="job-title" data-editable data-path="about_me.target_job_title">{{about_me.target_job_title}}</h2>
                    {{/if}}
                </div>
                <div class="contact-section">
                    {{#if about_me.email}}
                    <div class="contact-item" data-editable data-path="about_me.email">{{about_me.email}}</div>
                    {{/if}}
                    {{#if about_me.phone}}
                    <div class="contact-item" data-editable data-path="about_me.phone">{{about_me.phone}}</div>
                    {{/if}}
                    {{#if about_me.address}}
                    <div class="contact-item" data-editable data-path="about_me.address">{{about_me.address}}</div>
                    {{/if}}
                    {{#each about_me.links as |link linkIndex|}}
                    <div class="contact-item" data-deletable-item data-path="about_me.links.{{linkIndex}}">
                        <span data-editable data-path="about_me.links.{{linkIndex}}.value">{{link.value}}</span>
                    </div>
                    {{/each}}
                </div>
            </div>
        </header>

        <!-- Summary Section -->
        {{#> section "summary"}}{{/section}}

        <!-- Experience Section -->
        {{#> section "experience"}}{{/section}}

        <!-- Education Section -->
        {{#> section "education"}}{{/section}}

        <!-- Projects Section -->
        {{#> section "projects"}}{{/section}}

        <!-- Skills Section -->
        {{#> section "skills"}}{{/section}}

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

    </div>
</body>
</html>`;

// NEW ARCHITECTURE: Section content (individual section HTML)
const sections = {
  "summary": "\r\n        <section class=\"cv-section summary-section\">\r\n            <h2 class=\"section-title\" data-editable data-path=\"section_metadata.summary.title\">{{section_metadata.summary.title}}</h2>\r\n            <div class=\"summary-content\" data-editable data-path=\"summary\">{{{summary}}}</div>\r\n        </section>\r\n        ",
  "experience": "\r\n        <section class=\"cv-section experience-section\">\r\n            <h2 class=\"section-title\" data-editable data-path=\"section_metadata.experience.title\">{{section_metadata.experience.title}}</h2>\r\n            {{#each experience as |job experienceIndex|}}\r\n            <div class=\"experience-item\" data-deletable-item data-path=\"experience.{{experienceIndex}}\">\r\n                <div class=\"experience-header\">\r\n                    <div class=\"position-info\">\r\n                        <h3 class=\"job-title\" data-editable data-path=\"experience.{{experienceIndex}}.job_title\">{{job.job_title}}</h3>\r\n                        <div class=\"company-details\">\r\n                            <span class=\"company-name\" data-editable data-path=\"experience.{{experienceIndex}}.company_name\">{{job.company_name}}</span>\r\n                            {{#if job.location}}\r\n                            <span class=\"location\" data-editable data-path=\"experience.{{experienceIndex}}.location\">{{job.location}}</span>\r\n                            {{/if}}\r\n                        </div>\r\n                    </div>\r\n                    <div class=\"date-range\">\r\n                        <span data-editable data-path=\"experience.{{experienceIndex}}.start_date\">{{formatDate job.start_date}}</span> – <span data-editable data-path=\"experience.{{experienceIndex}}.end_date\">{{formatDate job.end_date}}</span>\r\n                    </div>\r\n                </div>\r\n                {{#if job.description}}\r\n                <div class=\"job-description\" data-editable data-path=\"experience.{{experienceIndex}}.description\">{{{job.description}}}</div>\r\n                {{/if}}\r\n                {{#if job.highlights}}\r\n                <ul class=\"highlights-list\">\r\n                    {{#each job.highlights as |highlight highlightIndex|}}\r\n                    <li class=\"highlight-item\" data-editable data-path=\"experience.{{experienceIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</li>\r\n                    {{/each}}\r\n                </ul>\r\n                {{/if}}\r\n            </div>\r\n            {{/each}}\r\n        </section>\r\n        ",
  "education": "\r\n        <section class=\"cv-section education-section\">\r\n            <h2 class=\"section-title\" data-editable data-path=\"section_metadata.education.title\">{{section_metadata.education.title}}</h2>\r\n            {{#each education as |edu educationIndex|}}\r\n            <div class=\"education-item\" data-deletable-item data-path=\"education.{{educationIndex}}\">\r\n                <div class=\"education-header\">\r\n                    <div class=\"degree-info\">\r\n                        <h3 class=\"degree-name\" data-editable data-path=\"education.{{educationIndex}}.degree_name\">{{edu.degree_name}}</h3>\r\n                        <div class=\"institution-details\">\r\n                            <span class=\"institution-name\" data-editable data-path=\"education.{{educationIndex}}.institution_name\">{{edu.institution_name}}</span>\r\n                            {{#if edu.field_of_study}}\r\n                            <span class=\"field-of-study\" data-editable data-path=\"education.{{educationIndex}}.field_of_study\">{{edu.field_of_study}}</span>\r\n                            {{/if}}\r\n                        </div>\r\n                    </div>\r\n                    <div class=\"education-dates\">\r\n                        {{#if edu.start_date}}\r\n                        <span data-editable data-path=\"education.{{educationIndex}}.start_date\">{{formatDate edu.start_date}}</span> – <span data-editable data-path=\"education.{{educationIndex}}.end_date\">{{formatDate edu.end_date}}</span>\r\n                        {{else}}\r\n                        <span data-editable data-path=\"education.{{educationIndex}}.end_date\">{{formatDate edu.end_date}}</span>\r\n                        {{/if}}\r\n                    </div>\r\n                </div>\r\n                {{#if edu.gpa}}\r\n                <div class=\"gpa\" data-editable data-path=\"education.{{educationIndex}}.gpa\">GPA: {{edu.gpa}}</div>\r\n                {{/if}}\r\n                {{#if edu.description}}\r\n                <div class=\"education-description\" data-editable data-path=\"education.{{educationIndex}}.description\">{{{edu.description}}}</div>\r\n                {{/if}}\r\n            </div>\r\n            {{/each}}\r\n        </section>\r\n        ",
  "projects": "\r\n        <section class=\"cv-section projects-section\">\r\n            <h2 class=\"section-title\" data-editable data-path=\"section_metadata.projects.title\">{{section_metadata.projects.title}}</h2>\r\n            {{#each projects as |project projectIndex|}}\r\n            <div class=\"project-item\" data-deletable-item data-path=\"projects.{{projectIndex}}\">\r\n                <div class=\"project-header\">\r\n                    <div class=\"project-info\">\r\n                        <h3 class=\"project-name\" data-editable data-path=\"projects.{{projectIndex}}.project_name\">{{project.project_name}}</h3>\r\n                        {{#if project.role}}\r\n                        <div class=\"project-role\" data-editable data-path=\"projects.{{projectIndex}}.role\">{{project.role}}</div>\r\n                        {{/if}}\r\n                    </div>\r\n                    <div class=\"project-dates\">\r\n                        <span data-editable data-path=\"projects.{{projectIndex}}.start_date\">{{formatDate project.start_date}}</span> – <span data-editable data-path=\"projects.{{projectIndex}}.end_date\">{{formatDate project.end_date}}</span>\r\n                    </div>\r\n                </div>\r\n                {{#if project.project_url}}\r\n                <div class=\"project-links\">\r\n                    <a href=\"{{project.project_url}}\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"project-link\" data-editable data-path=\"projects.{{projectIndex}}.project_url\">{{project.project_url}}</a>\r\n                </div>\r\n                {{/if}}\r\n                {{#if project.repository_url}}\r\n                <div class=\"project-links\">\r\n                    <a href=\"{{project.repository_url}}\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"project-link\" data-editable data-path=\"projects.{{projectIndex}}.repository_url\">{{project.repository_url}}</a>\r\n                </div>\r\n                {{/if}}\r\n                <div class=\"project-description\" data-editable data-path=\"projects.{{projectIndex}}.description\">{{{project.description}}}</div>\r\n                {{#if project.technologies_used}}\r\n                <div class=\"technologies\">\r\n                    {{#each project.technologies_used as |tech techIndex|}}\r\n                    <span class=\"tech-tag\" data-editable data-path=\"projects.{{projectIndex}}.technologies_used.{{techIndex}}\">{{tech}}</span>\r\n                    {{/each}}\r\n                </div>\r\n                {{/if}}\r\n                {{#if project.highlights}}\r\n                <ul class=\"highlights-list\">\r\n                    {{#each project.highlights as |highlight highlightIndex|}}\r\n                    <li class=\"highlight-item\" data-editable data-path=\"projects.{{projectIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</li>\r\n                    {{/each}}\r\n                </ul>\r\n                {{/if}}\r\n            </div>\r\n            {{/each}}\r\n        </section>\r\n        ",
  "skills": "\r\n        <section class=\"cv-section skills-section\">\r\n            <h2 class=\"section-title\" data-editable data-path=\"section_metadata.skills.title\">{{section_metadata.skills.title}}</h2>\r\n            {{#if skills.summary_text}}\r\n            <div class=\"skills-summary\" data-editable data-path=\"skills.summary_text\">{{skills.summary_text}}</div>\r\n            {{/if}}\r\n            {{#if skills.categorized}}\r\n            <div class=\"skills-categories\">\r\n                {{#each skills.categorized as |category categoryIndex|}}\r\n                <div class=\"skill-category\" data-deletable-item data-path=\"skills.categorized.{{categoryIndex}}\">\r\n                    <h3 class=\"category-name\" data-editable data-path=\"skills.categorized.{{categoryIndex}}.category_name\">{{category.category_name}}</h3>\r\n                    <div class=\"skill-list\">\r\n                        {{#each category.skill_list as |skill skillIndex|}}\r\n                        <span class=\"skill-tag\" data-editable data-path=\"skills.categorized.{{categoryIndex}}.skill_list.{{skillIndex}}\">{{skill}}</span>\r\n                        {{/each}}\r\n                    </div>\r\n                </div>\r\n                {{/each}}\r\n            </div>\r\n            {{/if}}\r\n        </section>\r\n        ",
  "certifications": "\r\n        <section class=\"cv-section certifications-section\">\r\n            <h2 class=\"section-title\" data-editable data-path=\"section_metadata.certifications.title\">{{section_metadata.certifications.title}}</h2>\r\n            {{#each certifications as |cert certIndex|}}\r\n            <div class=\"certification-item\" data-deletable-item data-path=\"certifications.{{certIndex}}\">\r\n                <div class=\"certification-header\">\r\n                    <div class=\"cert-info\">\r\n                        <h3 class=\"cert-name\" data-editable data-path=\"certifications.{{certIndex}}.name\">{{cert.name}}</h3>\r\n                        <div class=\"issuing-org\" data-editable data-path=\"certifications.{{certIndex}}.issuing_organization\">{{cert.issuing_organization}}</div>\r\n                    </div>\r\n                    <div class=\"cert-date\" data-editable data-path=\"certifications.{{certIndex}}.date_obtained\">{{formatDate cert.date_obtained}}</div>\r\n                </div>\r\n                {{#if cert.credential_id}}\r\n                <div class=\"credential-id\" data-editable data-path=\"certifications.{{certIndex}}.credential_id\">ID: {{cert.credential_id}}</div>\r\n                {{/if}}\r\n                {{#if cert.credential_url}}\r\n                <a href=\"{{cert.credential_url}}\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"credential-url\" data-editable data-path=\"certifications.{{certIndex}}.credential_url\">{{cert.credential_url}}</a>\r\n                {{/if}}\r\n                {{#if cert.expiration_date}}\r\n                <div class=\"expiration-date\">Expires: <span data-editable data-path=\"certifications.{{certIndex}}.expiration_date\">{{formatDate cert.expiration_date}}</span></div>\r\n                {{/if}}\r\n            </div>\r\n            {{/each}}\r\n        </section>\r\n        ",
  "awards": "\r\n        <section class=\"cv-section awards-section\">\r\n            <h2 class=\"section-title\" data-editable data-path=\"section_metadata.awards.title\">{{section_metadata.awards.title}}</h2>\r\n            {{#each awards as |award awardIndex|}}\r\n            <div class=\"award-item\" data-deletable-item data-path=\"awards.{{awardIndex}}\">\r\n                <div class=\"award-header\">\r\n                    <div class=\"award-info\">\r\n                        <h3 class=\"award-name\" data-editable data-path=\"awards.{{awardIndex}}.name\">{{award.name}}</h3>\r\n                        <div class=\"awarding-body\" data-editable data-path=\"awards.{{awardIndex}}.awarding_body\">{{award.awarding_body}}</div>\r\n                    </div>\r\n                    <div class=\"award-date\" data-editable data-path=\"awards.{{awardIndex}}.date_awarded\">{{formatDate award.date_awarded}}</div>\r\n                </div>\r\n                {{#if award.description}}\r\n                <div class=\"award-description\" data-editable data-path=\"awards.{{awardIndex}}.description\">{{{award.description}}}</div>\r\n                {{/if}}\r\n            </div>\r\n            {{/each}}\r\n        </section>\r\n        ",
  "publications": "\r\n        <section class=\"cv-section publications-section\">\r\n            <h2 class=\"section-title\" data-editable data-path=\"section_metadata.publications.title\">{{section_metadata.publications.title}}</h2>\r\n            {{#each publications as |pub pubIndex|}}\r\n            <div class=\"publication-item\" data-deletable-item data-path=\"publications.{{pubIndex}}\">\r\n                <div class=\"publication-header\">\r\n                    <div class=\"publication-info\">\r\n                        <h3 class=\"publication-title\" data-editable data-path=\"publications.{{pubIndex}}.title\">{{pub.title}}</h3>\r\n                        <div class=\"publisher-info\" data-editable data-path=\"publications.{{pubIndex}}.publisher_or_conference\">{{pub.publisher_or_conference}}</div>\r\n                    </div>\r\n                    <div class=\"publication-date\" data-editable data-path=\"publications.{{pubIndex}}.publication_date\">{{formatDate pub.publication_date}}</div>\r\n                </div>\r\n                {{#if pub.url}}\r\n                <a href=\"{{pub.url}}\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"publication-url\" data-editable data-path=\"publications.{{pubIndex}}.url\">{{pub.url}}</a>\r\n                {{/if}}\r\n                {{#if pub.description}}\r\n                <div class=\"publication-description\" data-editable data-path=\"publications.{{pubIndex}}.description\">{{{pub.description}}}</div>\r\n                {{/if}}\r\n            </div>\r\n            {{/each}}\r\n        </section>\r\n        ",
  "volunteer_experience": "\r\n        <section class=\"cv-section volunteer-section\">\r\n            <h2 class=\"section-title\" data-editable data-path=\"section_metadata.volunteer_experience.title\">{{section_metadata.volunteer_experience.title}}</h2>\r\n            {{#each volunteer_experience as |volunteer volunteerIndex|}}\r\n            <div class=\"volunteer-item\" data-deletable-item data-path=\"volunteer_experience.{{volunteerIndex}}\">\r\n                <div class=\"volunteer-header\">\r\n                    <div class=\"volunteer-info\">\r\n                        <h3 class=\"volunteer-role\" data-editable data-path=\"volunteer_experience.{{volunteerIndex}}.role\">{{volunteer.role}}</h3>\r\n                        <div class=\"organization-details\">\r\n                            <span class=\"organization-name\" data-editable data-path=\"volunteer_experience.{{volunteerIndex}}.organization_name\">{{volunteer.organization_name}}</span>\r\n                            {{#if volunteer.cause}}\r\n                            <span class=\"cause\" data-editable data-path=\"volunteer_experience.{{volunteerIndex}}.cause\">{{volunteer.cause}}</span>\r\n                            {{/if}}\r\n                        </div>\r\n                    </div>\r\n                    <div class=\"volunteer-dates\">\r\n                        <span data-editable data-path=\"volunteer_experience.{{volunteerIndex}}.start_date\">{{formatDate volunteer.start_date}}</span> – <span data-editable data-path=\"volunteer_experience.{{volunteerIndex}}.end_date\">{{formatDate volunteer.end_date}}</span>\r\n                    </div>\r\n                </div>\r\n                <div class=\"volunteer-description\" data-editable data-path=\"volunteer_experience.{{volunteerIndex}}.description\">{{{volunteer.description}}}</div>\r\n                {{#if volunteer.highlights}}\r\n                <ul class=\"highlights-list\">\r\n                    {{#each volunteer.highlights as |highlight highlightIndex|}}\r\n                    <li class=\"highlight-item\" data-editable data-path=\"volunteer_experience.{{volunteerIndex}}.highlights.{{highlightIndex}}\">{{highlight}}</li>\r\n                    {{/each}}\r\n                </ul>\r\n                {{/if}}\r\n            </div>\r\n            {{/each}}\r\n        </section>\r\n        ",
  "languages": "\r\n        <section class=\"cv-section languages-section\">\r\n            <h2 class=\"section-title\" data-editable data-path=\"section_metadata.languages.title\">{{section_metadata.languages.title}}</h2>\r\n            {{#each languages as |lang langIndex|}}\r\n            <div class=\"language-item\" data-deletable-item data-path=\"languages.{{langIndex}}\">\r\n                <span class=\"language-name\" data-editable data-path=\"languages.{{langIndex}}.language_name\">{{lang.language_name}}</span>\r\n                <span class=\"proficiency\" data-editable data-path=\"languages.{{langIndex}}.proficiency\">{{lang.proficiency}}</span>\r\n            </div>\r\n            {{/each}}\r\n        </section>\r\n        "
};

// NEW ARCHITECTURE: Global CSS (applies to entire template)
const globalCss = `/* Base Styles */
* {
    box-sizing: border-box;
}



body {
    margin: 0;
    padding: 0;
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-body-text);
    line-height: var(--typography-line-spacing-paragraph);
    color: var(--colors-text-body);
    background-color: var(--colors-background-page);
    font-weight: var(--typography-font-weight-body);
}



.cv-container {
    max-width: var(--layout-dimensions-max-width);
    margin: 0 auto;
    padding: var(--layout-spacing-page-margins);
    background-color: var(--colors-background-header);
}



/* Header Styles */
.cv-header {
    border-bottom: var(--layout-dimensions-border-width) solid var(--colors-theme-primary-accent);
    padding-bottom: var(--layout-spacing-section-internal);
    margin-bottom: var(--layout-spacing-between-sections);
}



.full-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-page-title);
    font-weight: var(--typography-font-weight-headings);
    line-height: var(--typography-line-spacing-headings);
    color: var(--colors-text-headings);
    margin: 0 0 var(--layout-margins-below-heading) 0;
}



.job-title {
    font-family: var(--typography-font-family-body);
    font-size: var(--typography-font-size-subsection-header);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-theme-secondary-accent);
    margin: 0;
}



.contact-section {
    text-align: right;
}



.contact-item {
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle);
    margin-bottom: var(--layout-margins-compact-spacing);
    line-height: var(--typography-line-spacing-compact);
}



/* Section Styles */
.cv-section {
    margin-bottom: var(--layout-spacing-between-sections);
}



.section-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-section-header);
    font-weight: var(--typography-font-weight-headings);
    color: var(--colors-text-headings);
    border-bottom: var(--layout-dimensions-border-width) solid var(--colors-theme-highlight);
    padding-bottom: var(--layout-margins-below-heading);
    margin: 0 0 var(--layout-spacing-section-internal) 0;
    letter-spacing: var(--typography-letter-spacing-section-titles);
}



.job-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-subsection-header);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin: 0 0 var(--layout-margins-compact-spacing) 0;
}



.company-details {
    display: flex;
    align-items: center;
    gap: var(--layout-margins-compact-spacing);
}



.company-name {
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-theme-secondary-accent);
}



.location {
    color: var(--colors-text-subtle);
    font-size: var(--typography-font-size-small-text);
}



.date-range {
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle);
    white-space: nowrap;
}



.job-description {
    margin-bottom: var(--layout-margins-between-items);
    line-height: var(--typography-line-spacing-paragraph);
}



.degree-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-subsection-header);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin: 0 0 var(--layout-margins-compact-spacing) 0;
}



.institution-details {
    display: flex;
    align-items: center;
    gap: var(--layout-margins-compact-spacing);
}



.institution-name {
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-theme-secondary-accent);
}



.field-of-study {
    color: var(--colors-text-subtle);
    font-size: var(--typography-font-size-small-text);
}



.gpa {
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-accent);
    margin-bottom: var(--layout-margins-compact-spacing);
}



/* Projects Section */
.project-item {
    margin-bottom: var(--layout-spacing-item-spacing);
    padding-bottom: var(--layout-spacing-section-internal);
}



.project-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-bottom: var(--layout-margins-below-heading);
}



.project-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-subsection-header);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin: 0 0 var(--layout-margins-compact-spacing) 0;
}



.project-role {
    color: var(--colors-theme-secondary-accent);
    font-weight: var(--typography-font-weight-emphasis);
}



.project-dates {
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle);
    white-space: nowrap;
}



.project-links {
    margin-bottom: var(--layout-margins-between-items);
}



.project-link {
    color: var(--colors-theme-primary-accent);
    text-decoration: none;
    font-size: var(--typography-font-size-small-text);
}



.project-link:hover {
    text-decoration: underline;
}



.project-description {
    margin-bottom: var(--layout-margins-between-items);
    line-height: var(--typography-line-spacing-paragraph);
}



.technologies {
    margin-bottom: var(--layout-margins-between-items);
}



.tech-tag {
    display: inline-block;
    background-color: var(--colors-theme-highlight);
    color: var(--colors-text-accent);
    padding: var(--layout-spacing-highlight-padding);
    margin-right: var(--layout-spacing-tag-gap);
    margin-bottom: var(--layout-spacing-tag-gap);
    border-radius: var(--layout-dimensions-border-radius);
    font-size: var(--typography-font-size-small-text);
    font-weight: var(--typography-font-weight-emphasis);
}



.skill-category {
    background-color: var(--colors-background-section-divider);
    padding: var(--layout-spacing-section-internal);
    border-radius: var(--layout-dimensions-border-radius);
}



.category-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-subsection-header);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin: 0 0 var(--layout-margins-below-heading) 0;
}



.skill-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--layout-spacing-tag-gap);
}



.skill-tag {
    background-color: var(--colors-theme-primary-accent);
    color: var(--colors-background-page);
    padding: var(--layout-spacing-highlight-padding);
    border-radius: var(--layout-dimensions-border-radius);
    font-size: var(--typography-font-size-small-text);
    font-weight: var(--typography-font-weight-emphasis);
}



/* Certifications Section */
.certification-item {
    margin-bottom: var(--layout-spacing-item-spacing);
}



.certification-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-bottom: var(--layout-margins-below-heading);
}



.cert-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-subsection-header);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin: 0 0 var(--layout-margins-compact-spacing) 0;
}



.issuing-org {
    color: var(--colors-theme-secondary-accent);
    font-weight: var(--typography-font-weight-emphasis);
}



.cert-date {
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle);
    white-space: nowrap;
}



.credential-id {
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-accent);
    margin-bottom: var(--layout-margins-compact-spacing);
}



.credential-url {
    color: var(--colors-theme-primary-accent);
    text-decoration: none;
    font-size: var(--typography-font-size-small-text);
}



.credential-url:hover {
    text-decoration: underline;
}



.expiration-date {
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle);
}



/* Awards Section */
.award-item {
    margin-bottom: var(--layout-spacing-item-spacing);
}



.award-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-bottom: var(--layout-margins-below-heading);
}



.award-name {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-subsection-header);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin: 0 0 var(--layout-margins-compact-spacing) 0;
}



.awarding-body {
    color: var(--colors-theme-secondary-accent);
    font-weight: var(--typography-font-weight-emphasis);
}



.award-date {
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle);
    white-space: nowrap;
}



.award-description {
    line-height: var(--typography-line-spacing-paragraph);
}



/* Publications Section */
.publication-item {
    margin-bottom: var(--layout-spacing-item-spacing);
}



.publication-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-bottom: var(--layout-margins-below-heading);
}



.publication-title {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-subsection-header);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin: 0 0 var(--layout-margins-compact-spacing) 0;
}



.publisher-info {
    color: var(--colors-theme-secondary-accent);
    font-weight: var(--typography-font-weight-emphasis);
}



.publication-date {
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle);
    white-space: nowrap;
}



.publication-url {
    color: var(--colors-theme-primary-accent);
    text-decoration: none;
    font-size: var(--typography-font-size-small-text);
}



.publication-url:hover {
    text-decoration: underline;
}



.publication-description {
    line-height: var(--typography-line-spacing-paragraph);
}



/* Volunteer Section */
.volunteer-item {
    margin-bottom: var(--layout-spacing-item-spacing);
}



.volunteer-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-bottom: var(--layout-margins-below-heading);
}



.volunteer-role {
    font-family: var(--typography-font-family-headings);
    font-size: var(--typography-font-size-subsection-header);
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
    margin: 0 0 var(--layout-margins-compact-spacing) 0;
}



.organization-details {
    display: flex;
    align-items: center;
    gap: var(--layout-margins-compact-spacing);
}



.organization-name {
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-theme-secondary-accent);
}



.cause {
    color: var(--colors-text-subtle);
    font-size: var(--typography-font-size-small-text);
}



.volunteer-dates {
    font-size: var(--typography-font-size-small-text);
    color: var(--colors-text-subtle);
    white-space: nowrap;
}



.volunteer-description {
    margin-bottom: var(--layout-margins-between-items);
    line-height: var(--typography-line-spacing-paragraph);
}



/* Languages Section */
.language-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: var(--layout-margins-between-items);
    padding-bottom: var(--layout-margins-compact-spacing);
    border-bottom: var(--layout-dimensions-border-width) solid var(--colors-background-section-divider);
}



.language-item:last-child {
    border-bottom: none;
    margin-bottom: 0;
    padding-bottom: 0;
}



.language-name {
    font-weight: var(--typography-font-weight-emphasis);
    color: var(--colors-text-headings);
}



.proficiency {
    color: var(--colors-text-subtle);
    font-size: var(--typography-font-size-small-text);
}



/* Common Elements */
.highlights-list {
    margin: 0;
    padding-left: var(--layout-spacing-list-padding);
}



.highlight-item {
    margin-bottom: var(--layout-margins-compact-spacing);
    line-height: var(--typography-line-spacing-paragraph);
}



.highlight-item:last-child {
    margin-bottom: 0;
}



/* Responsive Design */
@media (max-width: 768px) {
    .cv-container {
        padding: var(--layout-spacing-section-internal);
    }


    
    .contact-section {
        text-align: left;
    }



@media print {
    .cv-container {
        max-width: 100%;
        padding: 0;
    }


    
    .cv-section {
        page-break-inside: avoid;
    }`;

// NEW ARCHITECTURE: Section-specific CSS
const sectionCss = {
  "header": "\r\n\r\n.header-content {\r\n    display: flex;\r\n    justify-content: space-between;\r\n    align-items: flex-start;\r\n}\n\n\r\n    \r\n    .header-content {\r\n        flex-direction: column;\r\n        gap: var(--layout-spacing-section-internal);\r\n    }\n\n",
  "summary": "\r\n\r\n/* Summary Section */\r\n.summary-content {\r\n    font-size: var(--typography-font-size-body-text);\r\n    line-height: var(--typography-line-spacing-paragraph);\r\n    color: var(--colors-text-body);\r\n}\n\n",
  "experience": "\r\n\r\n/* Experience Section */\r\n.experience-item {\r\n    margin-bottom: var(--layout-spacing-item-spacing);\r\n    padding-bottom: var(--layout-spacing-section-internal);\r\n}\n\n\r\n\r\n.experience-header {\r\n    display: flex;\r\n    justify-content: space-between;\r\n    align-items: flex-start;\r\n    margin-bottom: var(--layout-margins-below-heading);\r\n}\n\n\r\n    \r\n    .experience-header,\r\n    .education-header,\r\n    .project-header,\r\n    .certification-header,\r\n    .award-header,\r\n    .publication-header,\r\n    .volunteer-header {\r\n        flex-direction: column;\r\n        gap: var(--layout-margins-compact-spacing);\r\n    }\n\n\r\n    \r\n    .experience-item,\r\n    .education-item,\r\n    .project-item {\r\n        page-break-inside: avoid;\r\n    }\r\n}\n\n",
  "education": "\r\n\r\n/* Education Section */\r\n.education-item {\r\n    margin-bottom: var(--layout-spacing-item-spacing);\r\n}\n\n\r\n\r\n.education-header {\r\n    display: flex;\r\n    justify-content: space-between;\r\n    align-items: flex-start;\r\n    margin-bottom: var(--layout-margins-below-heading);\r\n}\n\n\r\n\r\n.education-dates {\r\n    font-size: var(--typography-font-size-small-text);\r\n    color: var(--colors-text-subtle);\r\n    white-space: nowrap;\r\n}\n\n\r\n\r\n.education-description {\r\n    line-height: var(--typography-line-spacing-paragraph);\r\n}\n\n\r\n    \r\n    .date-range,\r\n    .education-dates,\r\n    .project-dates,\r\n    .cert-date,\r\n    .award-date,\r\n    .publication-date,\r\n    .volunteer-dates {\r\n        white-space: normal;\r\n    }\n\n",
  "skills": "\r\n\r\n/* Skills Section */\r\n.skills-summary {\r\n    margin-bottom: var(--layout-spacing-section-internal);\r\n    line-height: var(--typography-line-spacing-paragraph);\r\n}\n\n\r\n\r\n.skills-categories {\r\n    display: grid;\r\n    grid-template-columns: var(--layout-dimensions-grid-columns);\r\n    gap: var(--layout-spacing-item-spacing);\r\n}\n\n\r\n    \r\n    .skills-categories {\r\n        grid-template-columns: 1fr;\r\n    }\r\n\n\n"
};

export const elegant_corporate_executiveData = {
  seed_key: 'elegant-corporate-executive',
  name: 'Elegant Corporate Executive',
  description: `A sophisticated template that combines elegant design principles with corporate professionalism. Features premium typography, refined spacing, and strategic use of color to project leadership qualities and refined taste. Perfect for executives, senior professionals, and those seeking positions in prestigious corporate environments.`,
  styleIds: ["elegant","corporate"],
  
  // NEW ARCHITECTURE FIELDS
  layout_html: layoutHtml,
  sections: sections,
  global_css: globalCss,
  section_css: sectionCss,
  
  // Style variables (unchanged)
  style_variables: styleVariables,
  is_public: true,
  
  // DEPRECATED: Kept for backward compatibility during migration
  html_template: layoutHtml, // Will be removed after full migration
  base_css: globalCss, // Will be removed after full migration
};
