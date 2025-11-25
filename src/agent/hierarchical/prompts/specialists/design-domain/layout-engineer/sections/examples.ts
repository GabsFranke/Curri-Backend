/**
 * LayoutEngineer Specialist - Examples Section
 *
 * Provides concrete examples of the LayoutEngineer Specialist's work.
 *
 * Requirements: 4.1, 4.3, 10.1
 */

/**
 * LayoutEngineer Specialist examples
 */
export const LAYOUT_ENGINEER_EXAMPLES = `
**Example 1: Proper Experience Section Structure**

\`\`\`html
{{#render_section "experience"}}
<section class="experience-section">
  <h2 class="section-title"
      data-editable
      data-path="section_metadata.experience.title">
    {{section_metadata.experience.title}}
  </h2>
  
  {{#each experience as |job experienceIndex|}}
  <div class="experience-item" 
       data-deletable-item 
       data-path="experience.{{experienceIndex}}">
    <h3 class="job-title"
        data-editable
        data-path="experience.{{experienceIndex}}.job_title">
      {{job.job_title}}
    </h3>
    <div class="company-info">
      <span data-editable 
            data-path="experience.{{experienceIndex}}.company_name">
        {{job.company_name}}
      </span>
      {{#if job.location}}
      • <span data-editable 
              data-path="experience.{{experienceIndex}}.location">
        {{job.location}}
      </span>
      {{/if}}
    </div>
    <div class="date-range">
      <span data-editable 
            data-path="experience.{{experienceIndex}}.start_date">
        {{formatDate job.start_date}}
      </span>
       – 
      <span data-editable 
            data-path="experience.{{experienceIndex}}.end_date">
        {{formatDate job.end_date}}
      </span>
    </div>
  </div>
  {{/each}}
</section>
{{/render_section}}
\`\`\`

**Example 2: Proper Skills Section with Deletable Items**

\`\`\`html
{{#render_section "skills"}}
<section class="skills-section">
  <h2 class="section-title"
      data-editable
      data-path="section_metadata.skills.title">
    {{section_metadata.skills.title}}
  </h2>
  
  {{#each categorized_skills as |category categoryIndex|}}
  <div class="skill-category"
       data-deletable-item
       data-path="categorized_skills.{{categoryIndex}}">
    <h3 class="category-name"
        data-editable
        data-path="categorized_skills.{{categoryIndex}}.category_name">
      {{category.category_name}}
    </h3>
    <div class="skill-list">
      {{#each category.skill_list as |skill skillIndex|}}
      <span class="skill-tag"
            data-editable
            data-path="categorized_skills.{{categoryIndex}}.skill_list.{{skillIndex}}">
        {{skill}}
      </span>
      {{/each}}
    </div>
  </div>
  {{/each}}
</section>
{{/render_section}}
\`\`\`

**Example 3: Proper About Me Section**

\`\`\`html
{{#with about_me}}
<header class="cv-header">
  <h1 class="cv-name"
      data-editable
      data-path="about_me.full_name">
    {{full_name}}
  </h1>
  
  {{#if target_job_title}}
  <h2 class="job-title"
      data-editable
      data-path="about_me.target_job_title">
    {{target_job_title}}
  </h2>
  {{/if}}
  
  <div class="contact-info">
    {{#if email}}
    <span class="contact-item"
          data-editable
          data-path="about_me.email">
      {{email}}
    </span>
    {{/if}}
    
    {{#if phone}}
    <span class="contact-item"
          data-editable
          data-path="about_me.phone">
      {{phone}}
    </span>
    {{/if}}
  </div>
</header>
{{/with}}
\`\`\`

**Key Patterns Demonstrated:**
- All sections wrapped in \`render_section\` blocks
- Section titles use \`section_metadata\` object
- List items have deletable containers with \`data-deletable-item\`
- All editable elements have \`data-path\` with proper indices
- Rule of One: Each editable element has exactly one Handlebars expression
- Date ranges use separate spans for start and end dates
`;
