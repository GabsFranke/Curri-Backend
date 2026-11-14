import { CreateCvMetadataTool, hasCvContent } from './create-cv-metadata.tool';

const CONTEXT_CV = '11111111-1111-4111-8111-111111111111';
const LAST_MADE_CV = '22222222-2222-4222-8222-222222222222';

const emptyContent = {
  about_me: { full_name: '', target_job_title: '', email: '', phone: '' },
  summary: '',
  experience: [],
  skills: { categorized: [] },
};

describe('CreateCvMetadataTool', () => {
  const cvService = {
    getCvMetadataById: jest.fn(),
    patchCvMetadata: jest.fn(),
    patchCvContent: jest.fn(),
    createCvDraft: jest.fn(),
    jobFieldsForPosting: jest.fn(),
  };
  const tool = () =>
    new CreateCvMetadataTool(cvService as never, 'user-1', 'session-1');
  const run = (
    args: Record<string, unknown>,
    context: Record<string, unknown> = {},
    shared: Record<string, unknown> = {},
  ) =>
    tool().invoke(
      { template_id: 'tpl-1', cv_name: 'Backend CV', language: 'en', ...args },
      {
        context,
        state: { messages: [], shared_artifacts: shared },
      } as never,
    ) as Promise<string>;

  beforeEach(() => {
    jest.clearAllMocks();
    cvService.patchCvMetadata.mockResolvedValue({ success: true });
    cvService.createCvDraft.mockResolvedValue({
      success: true,
      data: { id: 'new-cv', cv_name: 'Backend CV' },
    });
  });

  it('fills the empty CV the New CV page made for this chat', async () => {
    cvService.getCvMetadataById.mockResolvedValue({
      success: true,
      data: { preview_content: emptyContent },
    });

    const result = JSON.parse(await run({}, { cvId: CONTEXT_CV })) as {
      shared_artifacts: { cvId: string };
    };

    expect(cvService.patchCvMetadata).toHaveBeenCalledWith(
      'user-1',
      CONTEXT_CV,
      expect.objectContaining({ cv_name: 'Backend CV' }),
    );
    expect(cvService.createCvDraft).not.toHaveBeenCalled();
    expect(result.shared_artifacts.cvId).toBe(CONTEXT_CV);
  });

  it('creates a new CV when the context CV already has content', async () => {
    cvService.getCvMetadataById.mockResolvedValue({
      success: true,
      data: { preview_content: { ...emptyContent, summary: 'Engineer.' } },
    });

    await run({}, { cvId: CONTEXT_CV });

    expect(cvService.patchCvMetadata).not.toHaveBeenCalled();
    expect(cvService.createCvDraft).toHaveBeenCalled();
  });

  it('creates a second CV in the same chat instead of reusing the last one made', async () => {
    const result = JSON.parse(await run({}, {}, { cvId: LAST_MADE_CV })) as {
      shared_artifacts: { cvId: string };
    };

    expect(cvService.getCvMetadataById).not.toHaveBeenCalled();
    expect(cvService.patchCvMetadata).not.toHaveBeenCalled();
    expect(result.shared_artifacts.cvId).toBe('new-cv');
  });

  it("uses the job passed in the arguments over the context's", async () => {
    await run(
      {
        job_title: 'Data Engineer',
        company_name: 'Marvik',
        job_description: 'Pipelines.',
      },
      { jobTitle: 'Backend Engineer', companyName: 'ClanX' },
    );

    expect(cvService.createCvDraft).toHaveBeenCalledWith(
      'user-1',
      'tpl-1',
      'Backend CV',
      'Pipelines.',
      'Data Engineer',
      'Marvik',
      undefined,
      undefined,
      'session-1',
      undefined,
      undefined,
      undefined,
      'en',
    );
  });

  it('renames the CV named by cv_id, even one with content, and creates nothing', async () => {
    const result = JSON.parse(
      await run(
        { cv_id: LAST_MADE_CV, cv_name: 'AI Engineer at AirTM' },
        { cvId: CONTEXT_CV },
      ),
    ) as { shared_artifacts: { cvId: string } };

    expect(cvService.getCvMetadataById).not.toHaveBeenCalled();
    expect(cvService.patchCvMetadata).toHaveBeenCalledWith(
      'user-1',
      LAST_MADE_CV,
      expect.objectContaining({ cv_name: 'AI Engineer at AirTM' }),
    );
    expect(cvService.createCvDraft).not.toHaveBeenCalled();
    expect(result.shared_artifacts.cvId).toBe(LAST_MADE_CV);
  });

  it('writes the job fields when it updates a CV', async () => {
    await run({
      cv_id: LAST_MADE_CV,
      job_title: 'Data Engineer',
      company_name: 'Marvik',
      job_description: 'Pipelines.',
      job_post_url: 'https://jobs.example/marvik',
    });

    expect(cvService.patchCvMetadata).toHaveBeenCalledWith(
      'user-1',
      LAST_MADE_CV,
      {
        cv_name: 'Backend CV',
        template_id: 'tpl-1',
        job_title: 'Data Engineer',
        company_name: 'Marvik',
        job_description: 'Pipelines.',
        job_post_url: 'https://jobs.example/marvik',
        language: 'en',
      },
    );
  });

  it('creates the CV in the language Curri names', async () => {
    await run({ language: 'es' });

    expect(cvService.createCvDraft).toHaveBeenCalledWith(
      'user-1',
      'tpl-1',
      'Backend CV',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'session-1',
      undefined,
      undefined,
      undefined,
      'es',
    );
  });

  it('switches the CV named by cv_id to another language', async () => {
    await run({ cv_id: LAST_MADE_CV, language: 'de' });

    expect(cvService.patchCvMetadata).toHaveBeenCalledWith(
      'user-1',
      LAST_MADE_CV,
      expect.objectContaining({ language: 'de' }),
    );
  });

  it('refuses a language that is not a two-letter code', async () => {
    await expect(run({ language: 'Spanish' })).rejects.toThrow();
    expect(cvService.createCvDraft).not.toHaveBeenCalled();
  });

  it("attaches a posting's own job fields, not text the model copied", async () => {
    cvService.jobFieldsForPosting.mockResolvedValue({
      job_title: 'AI Software Engineer',
      company_name: 'Marvik',
      job_description: 'The full posting, 3,584 characters long.',
      job_post_url: 'https://jobs.example/marvik',
    });

    await run(
      { posting_id: 'posting-2', job_description: 'A shortened copy.' },
      { jobTitle: 'AI Engineer', companyName: 'ClanX' },
    );

    expect(cvService.jobFieldsForPosting).toHaveBeenCalledWith(
      'user-1',
      'posting-2',
    );
    expect(cvService.createCvDraft).toHaveBeenCalledWith(
      'user-1',
      'tpl-1',
      'Backend CV',
      'The full posting, 3,584 characters long.',
      'AI Software Engineer',
      'Marvik',
      'https://jobs.example/marvik',
      undefined,
      'session-1',
      undefined,
      undefined,
      undefined,
      'en',
    );
  });

  it('returns an error for an unknown posting_id and creates nothing', async () => {
    cvService.jobFieldsForPosting.mockResolvedValue(null);

    expect(await run({ posting_id: 'gone' })).toBe(
      'Error: No job posting with id "gone".',
    );
    expect(cvService.createCvDraft).not.toHaveBeenCalled();
  });

  it('returns an error for a cv_id that is not an id', async () => {
    expect(await run({ cv_id: 'my cv' })).toBe(
      'Error: "my cv" is not a CV id.',
    );
    expect(cvService.patchCvMetadata).not.toHaveBeenCalled();
    expect(cvService.createCvDraft).not.toHaveBeenCalled();
  });
});

describe('hasCvContent', () => {
  it('is false for the default content of a new CV', () => {
    expect(hasCvContent(emptyContent)).toBe(false);
    expect(hasCvContent(null)).toBe(false);
  });

  it('is true once any section holds text', () => {
    expect(
      hasCvContent({ ...emptyContent, experience: [{ job_title: 'Dev' }] }),
    ).toBe(true);
  });
});
