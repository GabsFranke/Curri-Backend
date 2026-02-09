import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileSemanticSearchService } from '../../../profile-data/services/profile-semantic-search.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';
import { ProfileItemFormatter } from './profile-item-formatter.util';

export class SearchProfileForJobTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private readonly searchService: ProfileSemanticSearchService,
    private readonly userId: string,
  ) {
    super({
      name: 'search_profile_for_job',
      description: `Search profile items that match job requirements. Finds user's experiences and projects that are relevant to a target job.

CRITICAL: Pass only the REQUIREMENTS and SKILLS from the job, NOT the job title or company name.

Use this when:
- Creating a tailored CV for a specific job
- Finding experiences matching job requirements
- Identifying relevant projects for a role

Returns: Top 20 most relevant experiences and projects, prioritized by relevance.`,
      schema: z.object({
        jobDescription: z
          .string()
          .describe(
            'Key requirements, skills, and technologies from the job posting. Extract: required skills, technologies, frameworks, responsibilities, and role type. DO NOT include: job title, company name, salary, benefits, or application instructions. Example: "Backend development with Node.js, Express, PostgreSQL. API design and authentication. React frontend. Testing with Jest."',
          ),
        limit: z
          .number()
          .optional()
          .default(20)
          .describe('Maximum results (default 20)'),
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. Example: "Finding relevant experiences for this job posting"',
          ),
      }),
      func: async ({ jobDescription, limit = 20 }) => {
        try {
          // Ensure types are correct
          const jobDescStr = String(jobDescription);
          const limitNum = Number(limit);

          this.logger.debug(
            `SearchProfileForJobTool: Searching for job match (limit: ${limitNum})`,
          );

          const results = await this.searchService.searchForJob(
            this.userId,
            jobDescStr,
            limitNum,
          );

          if (results.length === 0) {
            return 'No matching profile items found for this job. Consider using traditional profile reading tools to review all experiences.';
          }

          return this.formatJobResults(results);
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            'SearchProfileForJobTool failed',
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Job search failed: ${getErrorMessage(error)}. Please use traditional profile reading tools instead.`;
        }
      },
    });
    this.logger.setContext(SearchProfileForJobTool.name);
  }

  private formatJobResults(
    results: Array<{
      similarity: number;
      section_type: string;
      data: Record<string, unknown>;
    }>,
  ): string {
    // Group results by section type
    const experiences = results.filter((r) => r.section_type === 'EXPERIENCE');
    const projects = results.filter((r) => r.section_type === 'PROJECTS');
    const other = results.filter(
      (r) => !['EXPERIENCE', 'PROJECTS'].includes(r.section_type),
    );

    let output = `Found ${results.length} relevant items for this job:\n\n`;

    // Format experiences section
    if (experiences.length > 0) {
      output += `## Relevant Experiences (${experiences.length})\n`;
      experiences.forEach((r, i) => {
        const similarity = (r.similarity * 100).toFixed(1);
        const data = r.data;
        const title =
          typeof data.job_title === 'string'
            ? data.job_title
            : 'Unknown Position';
        const company =
          typeof data.company_name === 'string'
            ? data.company_name
            : 'Unknown Company';
        output += `${i + 1}. ${title} at ${company} (${similarity}% match)\n`;
      });
      output += '\n';
    }

    // Format projects section
    if (projects.length > 0) {
      output += `## Relevant Projects (${projects.length})\n`;
      projects.forEach((r, i) => {
        const similarity = (r.similarity * 100).toFixed(1);
        const data = r.data;
        const name =
          typeof data.project_name === 'string'
            ? data.project_name
            : 'Unknown Project';
        output += `${i + 1}. ${name} (${similarity}% match)\n`;
      });
      output += '\n';
    }

    // Format other items section
    if (other.length > 0) {
      output += `## Other Relevant Items (${other.length})\n`;
      other.forEach((r, i) => {
        const similarity = (r.similarity * 100).toFixed(1);
        output += `${i + 1}. [${r.section_type}] (${similarity}% match)\n`;
      });
    }

    return output;
  }
}
