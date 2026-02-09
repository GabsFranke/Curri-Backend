/**
 * Shared utility for formatting profile items for agent tool responses
 * Uses snake_case field names matching the schema definitions
 */

export class ProfileItemFormatter {
  static formatItemData(
    data: Record<string, unknown>,
    sectionType: string,
  ): string {
    if (!data || typeof data !== 'object') {
      return JSON.stringify(data, null, 2);
    }

    switch (sectionType) {
      case 'EXPERIENCE':
        return this.formatExperience(data);
      case 'EDUCATION':
        return this.formatEducation(data);
      case 'PROJECTS':
        return this.formatProject(data);
      case 'SKILLS':
        return this.formatSkill(data);
      case 'CERTIFICATIONS':
        return this.formatCertification(data);
      case 'AWARDS':
        return this.formatAward(data);
      case 'PUBLICATIONS':
        return this.formatPublication(data);
      case 'VOLUNTEER_EXPERIENCE':
        return this.formatVolunteer(data);
      case 'ABOUT_ME':
      case 'SKILLS_SUMMARY':
        return this.formatSingleItem(data);
      default:
        return JSON.stringify(data, null, 2);
    }
  }

  static formatExperience(data: Record<string, unknown>): string {
    const title =
      typeof data.job_title === 'string' ? data.job_title : 'Unknown Position';
    const company =
      typeof data.company_name === 'string'
        ? data.company_name
        : 'Unknown Company';
    const startDate =
      typeof data.start_date === 'string' ? data.start_date : '';
    const endDate =
      typeof data.end_date === 'string' ? data.end_date : 'Present';
    const description =
      typeof data.description === 'string' ? data.description : '';

    let output = `${title} at ${company}`;
    if (startDate) {
      output += ` (${startDate} - ${endDate})`;
    }
    if (description) {
      output += `\n${description}`;
    }

    return output;
  }

  static formatEducation(data: Record<string, unknown>): string {
    const degree =
      typeof data.degree_name === 'string'
        ? data.degree_name
        : 'Unknown Degree';
    const fieldOfStudy =
      typeof data.field_of_study === 'string' ? data.field_of_study : '';
    const institution =
      typeof data.institution_name === 'string'
        ? data.institution_name
        : 'Unknown Institution';

    let output = degree;
    if (fieldOfStudy) {
      output += ` in ${fieldOfStudy}`;
    }
    output += ` from ${institution}`;

    return output;
  }

  static formatProject(data: Record<string, unknown>): string {
    const name =
      typeof data.project_name === 'string'
        ? data.project_name
        : 'Unknown Project';
    const role = typeof data.role === 'string' ? data.role : '';
    const description =
      typeof data.description === 'string' ? data.description : '';

    let output = name;
    if (role) {
      output += ` - ${role}`;
    }
    if (description) {
      output += `\n${description}`;
    }

    return output;
  }

  static formatSkill(data: Record<string, unknown>): string {
    const name =
      typeof data.skill_name === 'string' ? data.skill_name : 'Unknown Skill';
    const category = typeof data.category === 'string' ? data.category : '';
    const proficiency =
      typeof data.proficiency === 'string' ? data.proficiency : '';

    let output = name;
    if (category) {
      output += ` (${category})`;
    }
    if (proficiency) {
      output += ` - ${proficiency}`;
    }

    return output;
  }

  static formatCertification(data: Record<string, unknown>): string {
    const name =
      typeof data.name === 'string' ? data.name : 'Unknown Certification';
    const issuer =
      typeof data.issuing_organization === 'string'
        ? data.issuing_organization
        : '';
    const date = typeof data.issue_date === 'string' ? data.issue_date : '';

    let output = name;
    if (issuer) {
      output += ` from ${issuer}`;
    }
    if (date) {
      output += ` (${date})`;
    }

    return output;
  }

  static formatAward(data: Record<string, unknown>): string {
    const title = typeof data.title === 'string' ? data.title : 'Unknown Award';
    const awarder = typeof data.awarder === 'string' ? data.awarder : '';
    const date = typeof data.date === 'string' ? data.date : '';

    let output = title;
    if (awarder) {
      output += ` from ${awarder}`;
    }
    if (date) {
      output += ` (${date})`;
    }

    return output;
  }

  static formatPublication(data: Record<string, unknown>): string {
    const title =
      typeof data.title === 'string' ? data.title : 'Unknown Publication';
    const publisher =
      typeof data.publisher === 'string' ? data.publisher : '';
    const date =
      typeof data.publication_date === 'string' ? data.publication_date : '';

    let output = title;
    if (publisher) {
      output += ` - ${publisher}`;
    }
    if (date) {
      output += ` (${date})`;
    }

    return output;
  }

  static formatVolunteer(data: Record<string, unknown>): string {
    const organization =
      typeof data.organization === 'string'
        ? data.organization
        : 'Unknown Organization';
    const role = typeof data.role === 'string' ? data.role : '';
    const description =
      typeof data.description === 'string' ? data.description : '';

    let output = organization;
    if (role) {
      output += ` - ${role}`;
    }
    if (description) {
      output += `\n${description}`;
    }

    return output;
  }

  static formatSingleItem(data: Record<string, unknown>): string {
    // Try common field names for single-item sections
    const textFields = ['content', 'text', 'description', 'summary'];
    for (const field of textFields) {
      if (data[field] && typeof data[field] === 'string') {
        return String(data[field]);
      }
    }
    return JSON.stringify(data, null, 2);
  }
}
