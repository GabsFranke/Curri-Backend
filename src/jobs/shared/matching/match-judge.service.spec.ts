import type { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import type { LoggerService } from '../../../logger/logger.service';
import type { JobListing } from '../../types/job.types';
import type { ExtractedRequirements } from '../types/job-requirements.types';
import { JUDGE_RUBRIC } from './match-judge.prompt';
import {
  DEFAULT_JUDGE_MAX_INFLIGHT,
  JUDGE_MAX_TOKENS,
  MatchJudgeService,
  judgeMaxInflight,
} from './match-judge.service';

const JOB: JobListing = {
  id: 'job-1',
  title: 'Senior Backend Engineer',
  company: 'Acme',
  description: 'Build the billing platform in TypeScript.',
  url: '',
  location: 'Remote',
  postedDate: new Date('2026-10-01'),
  source: 'fixture',
};

const REQUIREMENTS: ExtractedRequirements = {
  mustHaveSkills: ['TypeScript', 'Go'],
  niceToHaveSkills: [],
  minYearsExperience: 5,
  seniorityLevel: 'senior',
  domain: '',
  roleCategory: 'backend',
  confidence: 0.9,
  extractedAt: new Date('2026-10-01'),
  modelUsed: 'quality-model',
};

const VERDICT = JSON.stringify({
  requirements: [
    { id: 'r1', met: true, evidence: 'Built APIs in TypeScript.' },
    { id: 'r2', met: false, evidence: null },
  ],
  experience: {
    verdict: 'below',
    candidateYears: 3,
    candidateLevel: 'mid',
    note: 'Short of the senior level.',
  },
  role: { verdict: 'match', note: 'Backend work.' },
  overall: 55,
  reason: 'Good skills, but junior for this role.',
});

const reply = (content: string, input = 4000, output = 300) => ({
  content,
  usage_metadata: { input_tokens: input, output_tokens: output },
});

describe('judgeMaxInflight', () => {
  it.each<[string | undefined, number]>([
    [undefined, DEFAULT_JUDGE_MAX_INFLIGHT],
    ['', DEFAULT_JUDGE_MAX_INFLIGHT],
    ['many', DEFAULT_JUDGE_MAX_INFLIGHT],
    ['2.5', DEFAULT_JUDGE_MAX_INFLIGHT],
    ['3', 3],
    ['0', 1],
    ['100', 32],
  ])('reads %p as %p', (raw, expected) => {
    expect(judgeMaxInflight(raw)).toBe(expected);
  });

  it('defaults to 6 judge calls per process', () => {
    expect(DEFAULT_JUDGE_MAX_INFLIGHT).toBe(6);
  });
});

describe('MatchJudgeService', () => {
  let invoke: jest.Mock;
  let llm: { getChatModel: jest.Mock };
  let logger: Record<'log' | 'warn' | 'error' | 'debug', jest.Mock>;
  let previous: string | undefined;

  const build = () =>
    new MatchJudgeService(
      llm as unknown as LlmProxyService,
      logger as unknown as LoggerService,
    );

  beforeEach(() => {
    previous = process.env.JOBS_JUDGE_MAX_INFLIGHT;
    invoke = jest.fn().mockResolvedValue(reply(VERDICT));
    llm = {
      getChatModel: jest.fn(() => ({ invoke, model: 'haiku-model' })),
    };
    logger = {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.JOBS_JUDGE_MAX_INFLIGHT;
    else process.env.JOBS_JUDGE_MAX_INFLIGHT = previous;
  });

  it("asks the fast model, without a temperature, with the rubric, today's date, the whole profile and the job", async () => {
    const before = new Date().toISOString().slice(0, 10);
    const outcome = await build().judge(
      '<profile>\nP\n</profile>',
      JOB,
      REQUIREMENTS,
    );
    const after = new Date().toISOString().slice(0, 10);

    expect(llm.getChatModel).toHaveBeenCalledWith('fast', undefined, {
      maxTokens: JUDGE_MAX_TOKENS,
    });
    expect(JUDGE_MAX_TOKENS).toBe(4000);
    const [[messages]] = invoke.mock.calls as Array<
      [Array<{ content: string }>]
    >;
    expect(messages[0].content).toBe(JUDGE_RUBRIC);
    // The UTC date of the call, on its own line before the profile.
    expect([before, after]).toContain(
      /^Today is (\d{4}-\d{2}-\d{2})\.\n\n/.exec(messages[1].content)?.[1],
    );
    expect(messages[1].content).toMatch(
      /^Today is [^\n]+\n\n<profile>\nP\n<\/profile>\n\n<job>\nTitle: Senior Backend Engineer\n/,
    );
    expect(messages[1].content).toContain(
      'r1 [must have] TypeScript\nr2 [must have] Go',
    );
    expect(outcome).toEqual({
      score: expect.objectContaining({
        version: 3,
        model: 'haiku-model',
        overall: 55,
        summary: 'Good skills, but junior for this role.',
      }),
      usage: [
        { model: 'haiku-model', promptTokens: 4000, completionTokens: 300 },
      ],
    });
  });

  it('asks again once when the reply cannot be read, reporting both calls', async () => {
    invoke
      .mockResolvedValueOnce(reply('Sorry, I am unsure.', 4000, 10))
      .mockResolvedValueOnce(reply(VERDICT, 4000, 280));

    const outcome = await build().judge('<profile/>', JOB, REQUIREMENTS);

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(outcome.score?.overall).toBe(55);
    expect(outcome.usage.map((u) => u.completionTokens)).toEqual([10, 280]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('could not be read (attempt 1 of 2)'),
    );
  });

  it('gives no score after two unreadable replies, still reporting their tokens', async () => {
    invoke.mockResolvedValue(reply('{"overall": "high"}', 4000, 5));

    const outcome = await build().judge('<profile/>', JOB, REQUIREMENTS);

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(outcome).toEqual({
      score: null,
      usage: [
        { model: 'haiku-model', promptTokens: 4000, completionTokens: 5 },
        { model: 'haiku-model', promptTokens: 4000, completionTokens: 5 },
      ],
    });
  });

  it('logs the count of requirements the judge left out', async () => {
    invoke.mockResolvedValue(
      reply(JSON.stringify({ ...JSON.parse(VERDICT), requirements: [] })),
    );

    const outcome = await build().judge('<profile/>', JOB, REQUIREMENTS);

    expect(outcome.score?.requirements.map((r) => r.met)).toEqual([
      false,
      false,
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      'The judge left out 2 of 2 requirement(s) of job job-1; counted as not met',
    );
  });

  it('lets a first call that throws propagate', async () => {
    invoke.mockRejectedValue(new Error('Bedrock down'));

    await expect(
      build().judge('<profile/>', JOB, REQUIREMENTS),
    ).rejects.toThrow('Bedrock down');
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('gives no score when the retry throws, reporting the tokens of the unreadable first reply', async () => {
    invoke
      .mockResolvedValueOnce(reply('Sorry, I am unsure.', 4000, 10))
      .mockRejectedValueOnce(new Error('Bedrock down'));

    const outcome = await build().judge('<profile/>', JOB, REQUIREMENTS);

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(outcome).toEqual({
      score: null,
      usage: [
        { model: 'haiku-model', promptTokens: 4000, completionTokens: 10 },
      ],
    });
    expect(logger.error).toHaveBeenCalledWith(
      'The judge call for job job-1 failed (attempt 2 of 2): Bedrock down',
      expect.any(String),
    );
  });

  it('keeps at most JOBS_JUDGE_MAX_INFLIGHT calls in flight, card runs first', async () => {
    process.env.JOBS_JUDGE_MAX_INFLIGHT = '2';
    const service = build();
    const gates: Array<() => void> = [];
    const started: string[] = [];
    invoke.mockImplementation(
      (messages: Array<{ content: string }>) =>
        new Promise((resolve) => {
          started.push(/Title: (\S+)/.exec(messages[1].content)![1]);
          gates.push(() => resolve(reply(VERDICT)));
        }),
    );
    const tick = () => new Promise((resolve) => setImmediate(resolve));
    const judge = (title: string, priority: 'high' | 'normal') =>
      service.judge('<profile/>', { ...JOB, title }, REQUIREMENTS, priority);

    const all = [
      judge('bulk-1', 'normal'),
      judge('bulk-2', 'normal'),
      judge('bulk-3', 'normal'),
      judge('card', 'high'),
    ];
    await tick();
    expect(started).toEqual(['bulk-1', 'bulk-2']);

    gates.shift()!();
    await tick();
    await tick();
    expect(started).toEqual(['bulk-1', 'bulk-2', 'card']);
    while (gates.length) {
      gates.shift()!();
      await tick();
      await tick();
    }
    await Promise.all(all);
    expect(started).toEqual(['bulk-1', 'bulk-2', 'card', 'bulk-3']);
  });
});
