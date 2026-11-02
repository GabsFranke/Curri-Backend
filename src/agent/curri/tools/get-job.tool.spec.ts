import { createGetJobTool } from './get-job.tool';

describe('get_job', () => {
  const prisma = {
    jobPosting: { findUnique: jest.fn() },
    userJobState: { findUnique: jest.fn() },
    cvApplication: { findFirst: jest.fn() },
  };
  const posting = {
    title: 'Backend Engineer',
    company: 'ClanX',
    location: 'Remote',
    url: 'https://jobs.example/1',
    description: 'Build APIs in Node.js.',
    description_complete: true,
  };
  const tool = () =>
    createGetJobTool({ prisma: prisma as never, userId: 'user-1' });
  const call = async (args: Record<string, unknown>) =>
    (await tool().invoke(args)) as string;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.jobPosting.findUnique.mockResolvedValue(posting);
    prisma.userJobState.findUnique.mockResolvedValue(null);
  });

  it('returns a posting with its description', async () => {
    const result = JSON.parse(await call({ posting_id: 'p1' })) as Record<
      string,
      unknown
    >;

    expect(result).toMatchObject({
      posting_id: 'p1',
      job_title: 'Backend Engineer',
      company: 'ClanX',
      description: 'Build APIs in Node.js.',
    });
    expect(prisma.userJobState.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          auth0_user_id_posting_id: {
            auth0_user_id: 'user-1',
            posting_id: 'p1',
          },
        },
      }),
    );
  });

  it('prefers the description the user pasted for the job', async () => {
    prisma.userJobState.findUnique.mockResolvedValue({
      custom_description: 'The full posting the user pasted.',
    });

    const result = JSON.parse(await call({ posting_id: 'p1' })) as {
      description: string;
    };

    expect(result.description).toBe('The full posting the user pasted.');
  });

  describe('the match of the user', () => {
    const judged = {
      version: 3,
      model: 'judge-model',
      overall: 82,
      requirements: [
        { text: 'Node.js', kind: 'must', met: true, evidence: 'Built APIs' },
        { text: 'Kubernetes', kind: 'must', met: false, evidence: null },
        { text: 'GraphQL', kind: 'nice', met: false, evidence: null },
      ],
      experience: {
        verdict: 'close',
        note: '4 years against 5',
        candidateYears: 4,
        candidateLevel: 'mid',
        requiredYears: 5,
        requiredLevel: 'senior',
      },
      role: { verdict: 'match', note: '', category: 'backend' },
      summary: 'Strong backend fit, no Kubernetes.',
    };
    const matchOf = async () =>
      (
        JSON.parse(await call({ posting_id: 'p1' })) as {
          match?: Record<string, unknown>;
        }
      ).match;

    it('returns a compact summary of a judged score', async () => {
      prisma.userJobState.findUnique.mockResolvedValue({
        custom_description: null,
        match_overall: 82,
        match_tier: 'strong',
        match_score: judged,
      });

      expect(await matchOf()).toEqual({
        overall: 82,
        tier: 'strong',
        summary: 'Strong backend fit, no Kubernetes.',
        requirements_met: ['Node.js'],
        requirements_missing: ['Kubernetes', 'GraphQL (nice to have)'],
        experience: 'close: 4 years against 5',
        role: 'match',
      });
    });

    it('returns only the overall and tier for the score of an earlier scorer', async () => {
      prisma.userJobState.findUnique.mockResolvedValue({
        custom_description: null,
        match_overall: 70,
        match_tier: 'moderate',
        match_score: { overall: 70, fitInsight: 'An old sentence.' },
      });

      expect(await matchOf()).toEqual({ overall: 70, tier: 'moderate' });
    });

    it('leaves the match out when the job was never scored', async () => {
      prisma.userJobState.findUnique.mockResolvedValue({
        custom_description: 'Pasted.',
        match_overall: null,
        match_tier: null,
        match_score: null,
      });

      expect(await matchOf()).toBeUndefined();
      expect(await call({ posting_id: 'p1' })).not.toContain('match');
    });

    it('selects the match fields of the user state', async () => {
      await call({ posting_id: 'p1' });

      expect(prisma.userJobState.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          select: {
            custom_description: true,
            match_overall: true,
            match_tier: true,
            match_score: true,
          },
        }),
      );
    });
  });

  it('notes an excerpt-only description', async () => {
    prisma.jobPosting.findUnique.mockResolvedValue({
      ...posting,
      description_complete: false,
    });

    const result = JSON.parse(await call({ posting_id: 'p1' })) as {
      note?: string;
    };

    expect(result.note).toContain('excerpt');
  });

  it("reads an application's posting, scoped to the user", async () => {
    prisma.cvApplication.findFirst.mockResolvedValue({
      posting_id: 'p1',
      company_name: 'ClanX',
      job_title: 'Backend Engineer',
      application_url: null,
      status: 'APPLIED',
    });

    const result = JSON.parse(await call({ application_id: 'a1' })) as Record<
      string,
      unknown
    >;

    expect(prisma.cvApplication.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'a1', auth0_user_id: 'user-1' },
      }),
    );
    expect(result).toMatchObject({
      posting_id: 'p1',
      status: 'APPLIED',
      description: 'Build APIs in Node.js.',
    });
  });

  it('says when a hand-added application has no posting', async () => {
    prisma.cvApplication.findFirst.mockResolvedValue({
      posting_id: null,
      company_name: 'Acme',
      job_title: null,
      application_url: null,
      status: 'APPLIED',
    });

    const result = JSON.parse(await call({ application_id: 'a1' })) as {
      description: null;
      note: string;
    };

    expect(result.description).toBeNull();
    expect(result.note).toContain('no job posting');
    expect(prisma.jobPosting.findUnique).not.toHaveBeenCalled();
  });

  it('returns errors as text, never throws', async () => {
    prisma.cvApplication.findFirst.mockResolvedValue(null);
    expect(await call({ application_id: 'other-users' })).toBe(
      'Error: No application with that id.',
    );

    prisma.jobPosting.findUnique.mockResolvedValue(null);
    expect(await call({ posting_id: 'gone' })).toBe(
      'Error: No job posting with that id.',
    );

    expect(await call({})).toBe(
      'Error: Pass a posting_id or an application_id.',
    );

    prisma.jobPosting.findUnique.mockRejectedValue(new Error('db down'));
    expect(await call({ posting_id: 'p1' })).toBe(
      'Error: Could not read the job. db down',
    );
  });
});
