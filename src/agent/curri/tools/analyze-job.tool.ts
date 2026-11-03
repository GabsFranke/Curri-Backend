import { AsyncLocalStorageProviderSingleton } from '@langchain/core/singletons';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { RequirementExtractorService } from '../../../jobs/shared/extraction/requirement-extractor.service';
import type { JobListing } from '../../../jobs/types/job.types';
import type { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { getErrorMessage } from '../../../common/utils/error.utils';

const AnalyzeJobSchema = z.object({
  job_title: z
    .string()
    .optional()
    .describe('Job title. Omit to use the job in the current context.'),
  company_name: z
    .string()
    .optional()
    .describe('Company name. Omit to use the job in the current context.'),
  job_description: z
    .string()
    .optional()
    .describe(
      'Full job description text. Omit to use the job in the current context.',
    ),
  job_post_url: z
    .string()
    .optional()
    .describe(
      'URL of the job post. Omit to use the job in the current context.',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Example: "Analyzing the job requirements"',
    ),
});

type AnalyzeJobArgs = z.infer<typeof AnalyzeJobSchema>;

/** The job fields of the run context (InvokeAgentContextDto). */
interface JobContext {
  jobTitle?: string;
  companyName?: string;
  jobDescription?: string;
  jobPostUrl?: string;
}

interface AnalyzeJobConfig {
  signal?: AbortSignal;
  context?: JobContext;
  configurable?: { context?: JobContext };
}

export interface AnalyzeJobToolOptions {
  extractor: Pick<RequirementExtractorService, 'extractRequirementsWithUsage'>;
  /**
   * Called with the usage of a new model call; never for a cache hit. It is
   * the only place that usage is billed: the extraction runs without the
   * run's callbacks, so a billing callback on the run does not see it.
   */
  onUsage?: (usage: TokenUsage) => void | Promise<void>;
}

/** analyze_job: a job's requirements, from the extraction Jobs For You uses. */
export function createAnalyzeJobTool({
  extractor,
  onUsage,
}: AnalyzeJobToolOptions): DynamicStructuredTool<typeof AnalyzeJobSchema> {
  return new DynamicStructuredTool({
    name: 'analyze_job',
    description:
      'Extracts the requirements of a job posting: must-have and nice-to-have skills, years of experience, seniority, domain and role category. ' +
      'All arguments are optional: anything omitted is taken from the job in the current context. ' +
      'Results are cached per job content, so repeating a call is cheap.\n\n' +
      'Provide a user_facing_msg parameter to display a clear message to the user.',
    schema: AnalyzeJobSchema,
    func: async (
      args: AnalyzeJobArgs,
      _runManager,
      config?: AnalyzeJobConfig,
    ) => {
      const context = config?.context ?? config?.configurable?.context ?? {};
      const title = args.job_title || context.jobTitle || '';
      const company = args.company_name || context.companyName || '';
      const description = args.job_description || context.jobDescription || '';
      const url = args.job_post_url || context.jobPostUrl || '';

      if (!description.trim()) {
        return 'Error: No job description available. Pass job_description, or ask the user for the job posting text.';
      }

      const job: JobListing = {
        id: url || `${company}:${title}`,
        title,
        company,
        description,
        url,
        location: '',
        postedDate: new Date(),
        source: 'agent',
      };

      try {
        // No callbacks of the run reach the extraction's model: onUsage bills it
        const result = await AsyncLocalStorageProviderSingleton.runWithConfig(
          { callbacks: [] },
          () =>
            extractor.extractRequirementsWithUsage(job, {
              priority: 'high',
              signal: config?.signal,
            }),
          true,
        );
        if (result.usage) await onUsage?.(result.usage);
        return JSON.stringify({
          message: `Analyzed the requirements of "${title || 'the job'}"${company ? ` at ${company}` : ''}.`,
          requirements: result.requirements.requirements,
          ...(result.fallback && {
            note: 'Low confidence: the description is too short or the analysis failed, so these are keyword matches only.',
          }),
        });
      } catch (error) {
        // An aborted extraction still carries the tokens the provider billed.
        const usage = (error as { usage?: TokenUsage })?.usage;
        if (usage) await onUsage?.(usage);
        return `Error: Could not analyze the job. ${getErrorMessage(error)}`;
      }
    },
  });
}
