import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import type { PrismaService } from '../../../database/prisma.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import type { Prisma } from '@prisma/client';
import { readStoredScore } from '../../../jobs/dto/job.mappers';
import { toMatchTier } from '../../../jobs/types/job-search.types';

const GetJobSchema = z.object({
  posting_id: z
    .string()
    .optional()
    .describe(
      'The job posting id of a saved or Jobs For You job (postingId in the context).',
    ),
  application_id: z
    .string()
    .optional()
    .describe(
      'The id of an application from the Applications board (applicationId in the context).',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Example: "Reading the job posting"',
    ),
});

type GetJobArgs = z.infer<typeof GetJobSchema>;

/**
 * The user's stored match for a job, small enough to read: the overall
 * score and tier, the judge's reason and the requirements the profile meets
 * and misses. A score of an earlier scorer holds only the overall and tier.
 * Undefined when the job was never scored.
 */
function toMatchSummary(state: {
  match_overall: number | null;
  match_tier: string | null;
  match_score: Prisma.JsonValue | null;
}) {
  const stored = readStoredScore(state.match_score);
  const overall = state.match_overall ?? stored?.overall;
  if (overall == null) return undefined;
  const requirement = (r: { text: string; kind: string }) =>
    r.kind === 'nice' ? `${r.text} (nice to have)` : r.text;
  const verdict = (block: { verdict: string; note: string } | null) =>
    block && (block.note ? `${block.verdict}: ${block.note}` : block.verdict);
  return {
    overall,
    tier: state.match_tier ?? toMatchTier(overall),
    ...(stored && {
      summary: stored.summary || undefined,
      requirements_met: stored.requirements
        .filter((r) => r.met)
        .map(requirement),
      requirements_missing: stored.requirements
        .filter((r) => !r.met)
        .map(requirement),
      experience: verdict(stored.experience) || undefined,
      role: verdict(stored.role) || undefined,
    }),
  };
}

export interface GetJobToolOptions {
  prisma: Pick<PrismaService, 'jobPosting' | 'userJobState' | 'cvApplication'>;
  userId: string;
}

/**
 * get_job: a saved, applied or Jobs For You job with its full description,
 * the one the user pasted for it first, as tailoring uses it.
 */
export function createGetJobTool({
  prisma,
  userId,
}: GetJobToolOptions): DynamicStructuredTool<typeof GetJobSchema> {
  return new DynamicStructuredTool({
    name: 'get_job',
    description:
      'Returns a job the user saved, applied to or found in Jobs For You: title, company, location, URL and the full description. ' +
      'Pass the posting_id or the application_id that a job in the context carries. Use it whenever a job in the context has no description.\n\n' +
      'Provide a user_facing_msg parameter to display a clear message to the user.',
    schema: GetJobSchema,
    func: async (args: GetJobArgs) => {
      try {
        let postingId = args.posting_id;
        let application: {
          posting_id: string | null;
          company_name: string;
          job_title: string | null;
          application_url: string | null;
          status: string;
        } | null = null;
        if (args.application_id) {
          application = await prisma.cvApplication.findFirst({
            where: { id: args.application_id, auth0_user_id: userId },
            select: {
              posting_id: true,
              company_name: true,
              job_title: true,
              application_url: true,
              status: true,
            },
          });
          if (!application) {
            return 'Error: No application with that id.';
          }
          postingId ??= application.posting_id ?? undefined;
        }

        if (!postingId) {
          if (!application) {
            return 'Error: Pass a posting_id or an application_id.';
          }
          return JSON.stringify({
            job_title: application.job_title,
            company: application.company_name,
            url: application.application_url,
            status: application.status,
            description: null,
            note: 'This application was added by hand and has no job posting, so there is no description. If the task needs it, ask the user to paste it.',
          });
        }

        const posting = await prisma.jobPosting.findUnique({
          where: { id: postingId },
          select: {
            title: true,
            company: true,
            location: true,
            url: true,
            description: true,
            description_complete: true,
          },
        });
        if (!posting) {
          return 'Error: No job posting with that id.';
        }
        const state = await prisma.userJobState.findUnique({
          where: {
            auth0_user_id_posting_id: {
              auth0_user_id: userId,
              posting_id: postingId,
            },
          },
          select: {
            custom_description: true,
            match_overall: true,
            match_tier: true,
            match_score: true,
          },
        });
        const custom = state?.custom_description?.trim();
        const match = state && toMatchSummary(state);

        return JSON.stringify({
          posting_id: postingId,
          job_title: posting.title,
          company: posting.company,
          location: posting.location || undefined,
          url: posting.url || undefined,
          ...(application && { status: application.status }),
          ...(match && { match }),
          description: custom || posting.description,
          ...(!custom &&
            !posting.description_complete && {
              note: 'The source gives only an excerpt of the description. Use it, and say so if it limits the result.',
            }),
        });
      } catch (error) {
        return `Error: Could not read the job. ${getErrorMessage(error)}`;
      }
    },
  });
}
