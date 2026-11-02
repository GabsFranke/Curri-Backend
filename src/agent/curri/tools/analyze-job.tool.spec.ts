import { createAnalyzeJobTool } from './analyze-job.tool';

const REQUIREMENTS = {
  mustHaveSkills: ['TypeScript'],
  seniorityLevel: 'senior',
};

function setup(result: Record<string, unknown> = {}) {
  const extractor = {
    extractRequirementsWithUsage: jest.fn().mockResolvedValue({
      requirements: { requirements: REQUIREMENTS },
      usage: { promptTokens: 10, completionTokens: 5 },
      fallback: false,
      fromCache: false,
      ...result,
    }),
  };
  const onUsage = jest.fn();
  const tool = createAnalyzeJobTool({ extractor: extractor, onUsage });
  return { tool, extractor, onUsage };
}

const CONTEXT = {
  jobTitle: 'Engineer',
  companyName: 'Acme',
  jobDescription: 'Build things with TypeScript. '.repeat(10),
  jobPostUrl: 'https://acme.test/jobs/1',
};

describe('analyze_job', () => {
  it('is named analyze_job', () => {
    expect(setup().tool.name).toBe('analyze_job');
  });

  it('falls back to the runtime context for missing arguments', async () => {
    const { tool, extractor } = setup();
    const out = await tool.invoke({}, { context: CONTEXT } as never);

    const [job] = extractor.extractRequirementsWithUsage.mock.calls[0];
    expect(job).toMatchObject({
      title: 'Engineer',
      company: 'Acme',
      description: CONTEXT.jobDescription,
      url: CONTEXT.jobPostUrl,
    });
    expect(JSON.parse(out as string).requirements).toEqual(REQUIREMENTS);
  });

  it('reads the context from configurable.context too', async () => {
    const { tool, extractor } = setup();
    await tool.invoke({}, { configurable: { context: CONTEXT } } as never);

    expect(extractor.extractRequirementsWithUsage.mock.calls[0][0].title).toBe(
      'Engineer',
    );
  });

  it('prefers the arguments over the context', async () => {
    const { tool, extractor } = setup();
    await tool.invoke(
      { job_title: 'Designer', job_description: 'Design a lot. '.repeat(20) },
      { context: CONTEXT } as never,
    );

    const [job] = extractor.extractRequirementsWithUsage.mock.calls[0];
    expect(job.title).toBe('Designer');
    expect(job.company).toBe('Acme');
    expect(job.description).toContain('Design a lot.');
  });

  it('passes the abort signal on', async () => {
    const { tool, extractor } = setup();
    const controller = new AbortController();
    await tool.invoke({}, {
      context: CONTEXT,
      signal: controller.signal,
    } as never);

    expect(extractor.extractRequirementsWithUsage.mock.calls[0][1].signal).toBe(
      controller.signal,
    );
  });

  it('reports usage only when a model call was made', async () => {
    const fresh = setup();
    await fresh.tool.invoke({}, { context: CONTEXT } as never);
    expect(fresh.onUsage).toHaveBeenCalledWith({
      promptTokens: 10,
      completionTokens: 5,
    });

    const cached = setup({ usage: null, fromCache: true });
    await cached.tool.invoke({}, { context: CONTEXT } as never);
    expect(cached.onUsage).not.toHaveBeenCalled();
  });

  it('returns an error string when there is no description', async () => {
    const { tool, extractor } = setup();
    const out = await tool.invoke({ job_title: 'Engineer' }, {
      context: { jobTitle: 'Engineer' },
    } as never);

    expect(out).toContain('No job description');
    expect(extractor.extractRequirementsWithUsage).not.toHaveBeenCalled();
  });

  it('flags a keyword fallback', async () => {
    const { tool } = setup({ fallback: true, usage: null });
    const out = JSON.parse(
      (await tool.invoke({}, { context: CONTEXT } as never)) as string,
    );
    expect(out.note).toContain('Low confidence');
  });

  it('returns an error string and bills an aborted call', async () => {
    const { tool, extractor, onUsage } = setup();
    extractor.extractRequirementsWithUsage.mockRejectedValue(
      Object.assign(new Error('aborted'), { usage: { promptTokens: 7 } }),
    );
    const out = await tool.invoke({}, { context: CONTEXT } as never);

    expect(out).toContain('Error: Could not analyze the job. aborted');
    expect(onUsage).toHaveBeenCalledWith({ promptTokens: 7 });
  });
});
