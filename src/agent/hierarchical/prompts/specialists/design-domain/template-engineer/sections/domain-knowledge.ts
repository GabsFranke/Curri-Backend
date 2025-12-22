/**
 * TemplateEngineer Specialist - Domain Knowledge Section
 *
 * Imports shared design domain knowledge, specialist CV fundamentals, and adds validation-specific knowledge.
 */

import { DESIGN_DOMAIN_KNOWLEDGE } from '../../../../coordinators/shared/design-domain';
import { CV_DESIGN_FUNDAMENTALS } from '../../../../coordinators/shared/design-domain-specialist';

/**
 * TemplateEngineer domain knowledge
 * Combines technical system knowledge, CV design fundamentals, and data schema reference
 */
export const TEMPLATE_ENGINEER_CONTEXT = `${DESIGN_DOMAIN_KNOWLEDGE}

---

${CV_DESIGN_FUNDAMENTALS}

# Data Schema Reference

**CRITICAL**: The validation service will reject any \`data-path\` not listed here. Do not invent paths.

## Singletons (No \`{{@index}}\`)
- \`about_me.full_name\`
- \`about_me.target_job_title\`
- \`about_me.email\`
- \`about_me.phone\`
- \`about_me.address\`
- \`about_me.links\` (array of {key, value})
- \`summary\`
- \`skills.summary_text\`

## Arrays (MUST use \`{{@index}}\`)

| Section | Path Prefix | Available Fields |
| :--- | :--- | :--- |
| **Experience** | \`experience.{{@index}}\` | \`job_title\`, \`company_name\`, \`location\`, \`start_date\`, \`end_date\`, \`description\`, \`highlights\` |
| **Education** | \`education.{{@index}}\` | \`institution_name\`, \`degree_name\`, \`field_of_study\`, \`start_date\`, \`end_date\`, \`gpa\`, \`description\` |
| **Projects** | \`projects.{{@index}}\` | \`project_name\`, \`role\`, \`project_url\`, \`repository_url\`, \`start_date\`, \`end_date\`, \`description\`, \`technologies_used\`, \`highlights\` |
| **Skills (Categorized)** | \`skills.categorized.{{@index}}\` | \`category_name\`, \`skill_list\` (array of strings) |
| **Certifications** | \`certifications.{{@index}}\` | \`name\`, \`issuing_organization\`, \`credential_id\`, \`credential_url\`, \`date_obtained\`, \`expiration_date\` |
| **Awards** | \`awards.{{@index}}\` | \`name\`, \`awarding_body\`, \`date_awarded\`, \`description\` |
| **Publications** | \`publications.{{@index}}\` | \`title\`, \`publisher_or_conference\`, \`publication_date\`, \`url\`, \`description\` |
| **Languages** | \`languages.{{@index}}\` | \`language_name\`, \`proficiency\` |
| **Volunteer** | \`volunteer_experience.{{@index}}\` | \`organization_name\`, \`role\`, \`cause\`, \`start_date\`, \`end_date\`, \`description\`, \`highlights\` |

## Section Metadata
- Access titles via: \`section_metadata.{section_name}.title\`
`;
