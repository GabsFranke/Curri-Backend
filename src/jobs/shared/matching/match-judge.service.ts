import { Injectable } from '@nestjs/common';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { TokenUsage } from '../../../billing/dto/token-usage.dto';
import { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../logger/logger.service';
import type { JobListing } from '../../types/job.types';
import {
  ExtractionLimiter,
  type ExtractionPriority,
} from '../extraction/requirement-extractor.service';
import { readResponseText } from '../llm/llm-response.util';
import { withThrottleRetry } from '../llm/llm-retry.util';
import { modelCallSignal } from '../llm/llm-timeout.util';
import { readTokenUsage, resolveModelName } from '../llm/llm-usage.util';
import type { ExtractedRequirements } from '../types/job-requirements.types';
import {
  JUDGE_RUBRIC,
  buildJudgeJobBlock,
  buildJudgeUserMessage,
  judgeRequirements,
} from './match-judge.prompt';
import {
  type JudgedScore,
  parseJudgeReply,
  toJudgedScore,
} from './match-judge.reply';

/** Output cap of one judge call; a verdict takes well under 1500 tokens. */
export const JUDGE_MAX_TOKENS = 4000;

/** Judge calls in flight per process when the env is unset. */
export const DEFAULT_JUDGE_MAX_INFLIGHT = 6;
const MAX_JUDGE_MAX_INFLIGHT = 32;

/**
 * The process-wide cap on judge calls in flight, from
 * `JOBS_JUDGE_MAX_INFLIGHT`, clamped to 1..32 (default 6). It bounds the
 * fast-model traffic of every match run of this process together, card
 * runs first; it does not limit across instances.
 */
export function judgeMaxInflight(
  raw: string | undefined = process.env.JOBS_JUDGE_MAX_INFLIGHT,
): number {
  const parsed = Number(raw);
  if (raw === undefined || raw.trim() === '' || !Number.isInteger(parsed)) {
    return DEFAULT_JUDGE_MAX_INFLIGHT;
  }
  return Math.min(MAX_JUDGE_MAX_INFLIGHT, Math.max(1, parsed));
}

/** Calls made for one job: a reply that cannot be read is asked again once. */
const JUDGE_ATTEMPTS = 2;

/** What judging one job produced. */
export interface JudgeOutcome {
  /** Null when no reply could be read (after the retry). */
  score: JudgedScore | null;
  /** The tokens of every call made, one entry each, read or not. */
  usage: TokenUsage[];
}

/**
 * The match judge: one fast-model call (no temperature) reads the whole
 * profile, the job and its requirement list, and returns a verdict for
 * every requirement, the experience and the role, an overall score and a
 * reason ({@link JUDGE_RUBRIC}). Calls wait for a slot of a process-wide
 * limiter ({@link judgeMaxInflight}), card runs first.
 */
@Injectable()
export class MatchJudgeService {
  /** The judge calls of this process (one service instance per app). */
  private readonly limiter = new ExtractionLimiter(judgeMaxInflight());

  constructor(
    private readonly llmProxy: LlmProxyService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Judges `job` for the profile `profileInput` (`buildProfileInput`) with
   * the requirements the posting reading extracted. A reply that cannot be
   * read is asked again once; still unreadable, the score is null (the
   * tokens of both calls are reported). A first call that throws
   * propagates; a retry that throws is logged and the score is null, with
   * the tokens of the call before it, so every spent call is billed.
   *
   * Each call is aborted after `MODEL_CALL_TIMEOUT_MS`, or once `signal`
   * (the match's cancel signal) is aborted ({@link modelCallSignal}); an
   * aborted call throws like any failed one, and reports no tokens.
   */
  async judge(
    profileInput: string,
    job: JobListing,
    requirements: ExtractedRequirements,
    priority: ExtractionPriority = 'normal',
    signal?: AbortSignal,
  ): Promise<JudgeOutcome> {
    const listed = judgeRequirements(requirements);
    const message = buildJudgeUserMessage(
      profileInput,
      buildJudgeJobBlock(job, listed),
      new Date(),
    );
    const usage: TokenUsage[] = [];
    for (let attempt = 1; attempt <= JUDGE_ATTEMPTS; attempt++) {
      let call: Awaited<ReturnType<MatchJudgeService['call']>>;
      try {
        call = await this.limiter.run(priority, () =>
          this.call(message, signal),
        );
      } catch (error) {
        if (usage.length === 0) {
          throw error;
        }
        const failure = `The judge call for job ${job.id} failed (attempt ${attempt} of ${JUDGE_ATTEMPTS}): ${error instanceof Error ? error.message : String(error)}`;
        // A retry the run's signal aborted (a stop, a lost lease) is expected.
        if (signal?.aborted) {
          this.logger.debug(failure);
        } else {
          this.logger.error(
            failure,
            error instanceof Error ? error.stack : undefined,
          );
        }
        return { score: null, usage };
      }
      usage.push(call.usage);
      const reply = parseJudgeReply(call.text);
      if (reply) {
        const { score, leftOut } = toJudgedScore(
          reply,
          listed,
          requirements,
          call.model,
        );
        if (leftOut > 0) {
          this.logger.warn(
            `The judge left out ${leftOut} of ${listed.length} requirement(s) of job ${job.id}; counted as not met`,
          );
        }
        return { score, usage };
      }
      this.logger.warn(
        `The judge's reply for job ${job.id} could not be read (attempt ${attempt} of ${JUDGE_ATTEMPTS})`,
      );
    }
    return { score: null, usage };
  }

  /**
   * One judge call: the reply text, its tokens and the model. Each attempt
   * of the throttle retry gets its own {@link modelCallSignal}.
   */
  private async call(
    message: string,
    signal: AbortSignal | undefined,
  ): Promise<{ text: string; usage: TokenUsage; model: string }> {
    // No temperature: Sonnet 5.5 rejects the parameter, and the judge was
    // validated without one.
    const model = this.llmProxy.getChatModel('fast', undefined, {
      maxTokens: JUDGE_MAX_TOKENS,
    });
    const modelName = resolveModelName(model);
    const response = await withThrottleRetry(
      () =>
        model.invoke(
          [new SystemMessage(JUDGE_RUBRIC), new HumanMessage(message)],
          { signal: modelCallSignal(signal) },
        ),
      {
        onRetry: (attempt, delayMs) =>
          this.logger.warn(
            `A judge call was throttled; retry ${attempt} in ${delayMs}ms`,
          ),
      },
    );
    const text = readResponseText(response.content);
    return {
      text,
      model: modelName,
      usage: readTokenUsage(response, modelName, {
        prompt: `${JUDGE_RUBRIC}\n${message}`,
        completion: text,
      }),
    };
  }
}
