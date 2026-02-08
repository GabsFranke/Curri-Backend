import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileSemanticSearchService } from '../../../profile-data/services/profile-semantic-search.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';

export class SearchProfileTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private readonly searchService: ProfileSemanticSearchService,
    private readonly userId: string,
  ) {
    super({
      name: 'search_profile',
      description: `Search profile items by semantic meaning. Use this when you need to find specific experiences, skills, or projects matching a query.

Examples:
- "Find Python backend experience"
- "Find machine learning projects"
- "Find AWS certifications"

Returns: List of matching profile items with similarity scores.`,
      schema: z.object({
        query: z.string().describe('Natural language search query'),
        limit: z
          .number()
          .optional()
          .default(10)
          .describe('Maximum results (default 10, max 50)'),
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. Example: "Searching for Python backend experience in your profile"',
          ),
      }),
      func: async ({ query, limit = 10 }) => {
        try {
          // Ensure types are correct
          const queryStr = String(query);
          const limitNum = Math.min(Number(limit), 50);

          this.logger.debug(
            `SearchProfileTool: Searching for "${queryStr}" (limit: ${limitNum})`,
          );

          const results = await this.searchService.searchProfile(
            this.userId,
            queryStr,
            limitNum,
          );

          if (results.length === 0) {
            return 'No matching profile items found. Try a different query or use traditional profile reading tools.';
          }

          return this.formatResults(results);
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `SearchProfileTool failed for query: "${String(query)}"`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Search failed: ${getErrorMessage(error)}. Please use traditional profile reading tools instead.`;
        }
      },
    });
    this.logger.setContext(SearchProfileTool.name);
  }

  private formatResults(
    results: Array<{
      similarity: number;
      section_type: string;
      data: Record<string, unknown>;
    }>,
  ): string {
    const formatted = results
      .map((r, i) => {
        const similarity = (r.similarity * 100).toFixed(1);
        const itemSummary = this.formatItemData(r.data, r.section_type);

        return `${i + 1}. [${r.section_type}] (${similarity}% match)
${itemSummary}
---`;
      })
      .join('\n');

    return `Found ${results.length} matching items:\n\n${formatted}`;
  }

  private formatItemData(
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

  private formatExperience(data: Record<string, unknown>): string {
    const title =
      typeof data.jobTitle === 'string' ? data.jobTitle : 'Unknown Position';
    const company =
      typeof data.company === 'string' ? data.company : 'Unknown Company';
    const startDate = typeof data.startDate === 'string' ? data.startDate : '';
    const endDate = typeof data.endDate === 'string' ? data.endDate : 'Present';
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

  private formatEducation(data: Record<string, unknown>): string {
    const degree =
      typeof data.degree === 'string' ? data.degree : 'Unknown Degree';
    const fieldOfStudy =
      typeof data.fieldOfStudy === 'string' ? data.fieldOfStudy : '';
    const institution =
      typeof data.institution === 'string'
        ? data.institution
        : 'Unknown Institution';

    let output = degree;
    if (fieldOfStudy) {
      output += ` in ${fieldOfStudy}`;
    }
    output += ` from ${institution}`;

    return output;
  }

  private formatProject(data: Record<string, unknown>): string {
    const name = typeof data.name === 'string' ? data.name : 'Unknown Project';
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

  private formatSkill(data: Record<string, unknown>): string {
    const name = typeof data.name === 'string' ? data.name : 'Unknown Skill';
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

  private formatCertification(data: Record<string, unknown>): string {
    const name =
      typeof data.name === 'string' ? data.name : 'Unknown Certification';
    const issuer = typeof data.issuer === 'string' ? data.issuer : '';
    const date = typeof data.date === 'string' ? data.date : '';

    let output = name;
    if (issuer) {
      output += ` from ${issuer}`;
    }
    if (date) {
      output += ` (${date})`;
    }

    return output;
  }

  private formatAward(data: Record<string, unknown>): string {
    const name = typeof data.name === 'string' ? data.name : 'Unknown Award';
    const issuer = typeof data.issuer === 'string' ? data.issuer : '';
    const date = typeof data.date === 'string' ? data.date : '';

    let output = name;
    if (issuer) {
      output += ` from ${issuer}`;
    }
    if (date) {
      output += ` (${date})`;
    }

    return output;
  }

  private formatPublication(data: Record<string, unknown>): string {
    const title =
      typeof data.title === 'string' ? data.title : 'Unknown Publication';
    const publisher = typeof data.publisher === 'string' ? data.publisher : '';
    const date = typeof data.date === 'string' ? data.date : '';

    let output = title;
    if (publisher) {
      output += ` - ${publisher}`;
    }
    if (date) {
      output += ` (${date})`;
    }

    return output;
  }

  private formatVolunteer(data: Record<string, unknown>): string {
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

  private formatSingleItem(data: Record<string, unknown>): string {
    if (data.content && typeof data.content === 'string') {
      return data.content;
    }
    return JSON.stringify(data, null, 2);
  }
}
