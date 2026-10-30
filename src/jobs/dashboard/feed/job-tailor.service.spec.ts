import {
  BadRequestException,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { CvService } from '../../../cv/cv.service';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { jobContentHash } from '../../shared/postings/content-hash.util';
import { TAILOR_LOCK_MS } from '../core/jobs-dashboard.constants';
import { TailorCvRequestDto } from './dto/feed.dto';
import { JobTailorService } from './job-tailor.service';

const USER = 'auth0|user-1';
const POSTING = '11111111-1111-4111-8111-111111111111';
const PUBLIC_TEMPLATE = '3f1d2c4b-5a69-4788-9abc-def012345678';
const OWN_TEMPLATE = '4a2e3d5c-6b7a-4899-8bcd-ef0123456789';
const FOREIGN_TEMPLATE = '5b3f4e6d-7c8b-49aa-9cde-f01234567890';
const EXISTING_CV = '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b';
const DESCRIPTION = `${'Own the design system. '.repeat(60)}\u0007Ship it.`;
const CLEAN_DESCRIPTION = DESCRIPTION.replace('\u0007', '');
const POSTING_TITLE = '  Senior   Frontend Engineer ';
const POSTING_HASH = 'posting-content-hash';

interface StateRow {
  tailored_cv_id: string | null;
  tailor_started_at: Date | null;
  custom_description?: string | null;
  posting_source?: string;
  posting_external_id?: string;
}

type UpdateArgs = {
  where: {
    OR?: Array<{ tailor_started_at: null | { lt: Date } }>;
    tailor_started_at?: Date;
  };
  data: Partial<StateRow>;
};

async function expectHttpError(
  promise: Promise<unknown>,
  status: HttpStatus,
  code: string,
  hiddenId?: string,
): Promise<void> {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(HttpException);
  expect((error as HttpException).getStatus()).toBe(status);
  expect((error as HttpException).getResponse()).toMatchObject({ code });
  if (hiddenId) {
    expect(
      JSON.stringify((error as HttpException).getResponse()),
    ).not.toContain(hiddenId);
  }
}

describe('JobTailorService', () => {
  let state: StateRow | null;
  let cvs: Map<string, string>;
  let roles: Map<string, string>;
  let prisma: {
    userJobState: { findUnique: jest.Mock; updateMany: jest.Mock };
    cvMetadata: { findFirst: jest.Mock };
    template: { findFirst: jest.Mock };
    jobRequirementsCache: { findUnique: jest.Mock };
  };
  let cv: { createCvDraft: jest.Mock; patchCvMetadata: jest.Mock };
  let logger: { warn: jest.Mock };
  let service: JobTailorService;

  beforeEach(() => {
    state = { tailored_cv_id: null, tailor_started_at: null };
    cvs = new Map([[EXISTING_CV, 'My CV']]);
    roles = new Map();

    prisma = {
      userJobState: {
        findUnique: jest.fn(() =>
          Promise.resolve(
            state && {
              tailored_cv_id: state.tailored_cv_id,
              custom_description: state.custom_description ?? null,
              posting: {
                title: POSTING_TITLE,
                company: 'Quillberry',
                description: DESCRIPTION,
                url: 'https://jobs.example.com/fx-1',
                content_hash: POSTING_HASH,
                source: state.posting_source ?? 'greenhouse',
                external_id: state.posting_external_id ?? 'fx-1',
              },
            },
          ),
        ),
        // Claim (OR on tailor_started_at), release (tailor_started_at =
        // the claim time) or the tailored_cv_id write, on the one row.
        updateMany: jest.fn(({ where, data }: UpdateArgs) => {
          if (!state) return Promise.resolve({ count: 0 });
          const held = state.tailor_started_at;
          let hit = true;
          if (where.OR) {
            const expiredBefore = where.OR[1].tailor_started_at as { lt: Date };
            hit = held === null || held < expiredBefore.lt;
          } else if (where.tailor_started_at) {
            hit = held?.getTime() === where.tailor_started_at.getTime();
          }
          if (hit) Object.assign(state, data);
          return Promise.resolve({ count: hit ? 1 : 0 });
        }),
      },
      cvMetadata: {
        findFirst: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(
            cvs.has(where.id)
              ? { id: where.id, cv_name: cvs.get(where.id) }
              : null,
          ),
        ),
      },
      template: {
        findFirst: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(
            [PUBLIC_TEMPLATE, OWN_TEMPLATE].includes(where.id)
              ? { id: where.id }
              : null,
          ),
        ),
      },
      jobRequirementsCache: {
        findUnique: jest.fn(({ where }: { where: { job_hash: string } }) =>
          Promise.resolve(
            roles.has(where.job_hash)
              ? { role_category: roles.get(where.job_hash) }
              : null,
          ),
        ),
      },
    };
    cv = {
      createCvDraft: jest.fn(
        (_user: string, _template: string, name: string) => {
          cvs.set('cv-new', name);
          return Promise.resolve({
            success: true,
            data: { id: 'cv-new', cv_name: name },
          });
        },
      ),
      patchCvMetadata: jest.fn((_user: string, cvId: string) =>
        Promise.resolve(
          cvs.has(cvId)
            ? { success: true, data: { id: cvId, cv_name: cvs.get(cvId) } }
            : {
                success: false,
                error: new NotFoundException(`CV with ID ${cvId} not found`),
              },
        ),
      ),
    };
    logger = { warn: jest.fn() };
    service = new JobTailorService(
      prisma as unknown as PrismaService,
      cv as unknown as CvService,
      logger as unknown as LoggerService,
    );
  });

  const tailor = (request: TailorCvRequestDto) =>
    service.tailor(USER, POSTING, request);

  it('creates a CV from the stored posting, stores tailored_cv_id and clears the claim', async () => {
    const response = await tailor({ templateId: PUBLIC_TEMPLATE });

    expect(cv.createCvDraft).toHaveBeenCalledWith(
      USER,
      PUBLIC_TEMPLATE,
      'Senior Frontend Engineer at Quillberry',
      CLEAN_DESCRIPTION,
      'Senior Frontend Engineer',
      'Quillberry',
      'https://jobs.example.com/fx-1',
      undefined,
      undefined,
      undefined,
      undefined,
      null,
    );
    expect(response).toEqual({
      cvId: 'cv-new',
      cvName: 'Senior Frontend Engineer at Quillberry',
      created: true,
      reused: false,
      job: {
        jobTitle: 'Senior Frontend Engineer',
        companyName: 'Quillberry',
        jobDescription: CLEAN_DESCRIPTION,
        jobPostUrl: 'https://jobs.example.com/fx-1',
      },
    });
    expect(state).toEqual({
      tailored_cv_id: 'cv-new',
      tailor_started_at: null,
    });
    expect(cv.patchCvMetadata).not.toHaveBeenCalled();
  });

  it('writes and returns the description the user pasted, when there is one', async () => {
    state = {
      tailored_cv_id: null,
      tailor_started_at: null,
      custom_description: 'Pasted full description.\u0000 With details.',
    };

    const response = await tailor({ templateId: PUBLIC_TEMPLATE });

    expect(cv.createCvDraft).toHaveBeenCalledWith(
      USER,
      PUBLIC_TEMPLATE,
      'Senior Frontend Engineer at Quillberry',
      'Pasted full description. With details.',
      'Senior Frontend Engineer',
      'Quillberry',
      'https://jobs.example.com/fx-1',
      undefined,
      undefined,
      undefined,
      undefined,
      null,
    );
    expect(response.job.jobDescription).toBe(
      'Pasted full description. With details.',
    );
  });

  it('reads the posting through the user state row only', async () => {
    await tailor({ templateId: PUBLIC_TEMPLATE });

    expect(prisma.userJobState.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          auth0_user_id_posting_id: {
            auth0_user_id: USER,
            posting_id: POSTING,
          },
        },
      }),
    );
  });

  it('reads the columns the pasted-posting content hash needs', async () => {
    await tailor({ templateId: PUBLIC_TEMPLATE });

    expect(prisma.userJobState.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          posting: {
            select: expect.objectContaining({
              source: true,
              external_id: true,
            }) as unknown,
          },
        }) as unknown,
      }),
    );
  });

  it('uses the given cvName', async () => {
    await tailor({ templateId: OWN_TEMPLATE, cvName: 'Quillberry CV' });

    expect(cv.createCvDraft.mock.calls[0][1]).toBe(OWN_TEMPLATE);
    expect(cv.createCvDraft.mock.calls[0][2]).toBe('Quillberry CV');
  });

  it('writes the job fields onto an existing CV and stores it as the tailored CV', async () => {
    const response = await tailor({ cvId: EXISTING_CV });

    expect(cv.patchCvMetadata).toHaveBeenCalledWith(USER, EXISTING_CV, {
      job_title: 'Senior Frontend Engineer',
      company_name: 'Quillberry',
      job_description: CLEAN_DESCRIPTION,
      job_post_url: 'https://jobs.example.com/fx-1',
      role_category: null,
    });
    expect(response).toMatchObject({
      cvId: EXISTING_CV,
      cvName: 'My CV',
      created: false,
      reused: false,
    });
    expect(state).toEqual({
      tailored_cv_id: EXISTING_CV,
      tailor_started_at: null,
    });
    expect(cv.createCvDraft).not.toHaveBeenCalled();
  });

  describe('role category', () => {
    it("gives a new CV the posting's cached role, normalized", async () => {
      roles.set(POSTING_HASH, 'Front-end');

      await tailor({ templateId: PUBLIC_TEMPLATE });

      expect(prisma.jobRequirementsCache.findUnique).toHaveBeenCalledWith({
        where: { job_hash: POSTING_HASH },
        select: { role_category: true },
      });
      expect(cv.createCvDraft.mock.calls[0][11]).toBe('frontend');
    });

    it('reads the role of the description the user pasted', async () => {
      const pasted = 'Pasted full description of a mobile role.';
      state = {
        tailored_cv_id: null,
        tailor_started_at: null,
        custom_description: pasted,
      };
      roles.set(POSTING_HASH, 'frontend');
      roles.set(
        jobContentHash({
          title: POSTING_TITLE,
          company: 'Quillberry',
          description: pasted,
        }),
        'mobile',
      );

      await tailor({ cvId: EXISTING_CV });

      expect(cv.patchCvMetadata).toHaveBeenCalledWith(
        USER,
        EXISTING_CV,
        expect.objectContaining({ role_category: 'mobile' }),
      );
    });

    it('reads the role of a pasted posting under the hash the worker records, which holds its external id', async () => {
      const pasted = 'Pasted full description of a mobile role.';
      state = {
        tailored_cv_id: null,
        tailor_started_at: null,
        custom_description: pasted,
        posting_source: 'manual',
        posting_external_id: 'manual-ext-1',
      };
      roles.set(
        jobContentHash({
          title: POSTING_TITLE,
          company: 'Quillberry',
          description: pasted,
          source: 'manual',
          id: 'manual-ext-1',
        }),
        'mobile',
      );

      await tailor({ cvId: EXISTING_CV });

      expect(cv.patchCvMetadata).toHaveBeenCalledWith(
        USER,
        EXISTING_CV,
        expect.objectContaining({ role_category: 'mobile' }),
      );
    });

    it('tailors with no role when the lookup fails, and logs it', async () => {
      prisma.jobRequirementsCache.findUnique.mockRejectedValueOnce(
        new Error('connection lost'),
      );

      const response = await tailor({ templateId: PUBLIC_TEMPLATE });

      expect(response).toMatchObject({ cvId: 'cv-new', created: true });
      expect(cv.createCvDraft.mock.calls[0][11]).toBeNull();
      expect(state?.tailored_cv_id).toBe('cv-new');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('connection lost'),
      );
    });

    it.each([
      ['no extraction', undefined],
      ['an extraction that names no role', 'Engineering'],
    ])('writes no role for %s', async (_label, cached) => {
      if (cached !== undefined) roles.set(POSTING_HASH, cached);

      await tailor({ cvId: EXISTING_CV });

      expect(cv.patchCvMetadata).toHaveBeenCalledWith(
        USER,
        EXISTING_CV,
        expect.objectContaining({ role_category: null }),
      );
    });
  });

  describe('reuse (D8)', () => {
    beforeEach(() => {
      state = { tailored_cv_id: EXISTING_CV, tailor_started_at: null };
    });

    it('returns the earlier tailored CV with no writes', async () => {
      const response = await tailor({ templateId: PUBLIC_TEMPLATE });

      expect(response).toMatchObject({
        cvId: EXISTING_CV,
        cvName: 'My CV',
        created: false,
        reused: true,
        job: { jobTitle: 'Senior Frontend Engineer' },
      });
      expect(prisma.cvMetadata.findFirst).toHaveBeenCalledWith({
        where: { id: EXISTING_CV, auth0_user_id: USER },
        select: { id: true, cv_name: true },
      });
      expect(prisma.userJobState.updateMany).not.toHaveBeenCalled();
      expect(cv.createCvDraft).not.toHaveBeenCalled();
      expect(cv.patchCvMetadata).not.toHaveBeenCalled();
    });

    it('is skipped when the tailored CV was deleted', async () => {
      cvs.delete(EXISTING_CV);

      const response = await tailor({ templateId: PUBLIC_TEMPLATE });

      expect(response).toMatchObject({
        cvId: 'cv-new',
        created: true,
        reused: false,
      });
      expect(state?.tailored_cv_id).toBe('cv-new');
    });

    it('is skipped with forceNew: a new CV replaces the stored one', async () => {
      const response = await tailor({
        templateId: PUBLIC_TEMPLATE,
        forceNew: true,
      });

      expect(response).toMatchObject({ cvId: 'cv-new', created: true });
      expect(prisma.cvMetadata.findFirst).not.toHaveBeenCalled();
      expect(state?.tailored_cv_id).toBe('cv-new');
    });
  });

  describe('claim', () => {
    it('answers 409 TAILOR_IN_PROGRESS while another tailor holds it', async () => {
      const heldSince = new Date(Date.now() - 30_000);
      state = { tailored_cv_id: null, tailor_started_at: heldSince };

      await expectHttpError(
        tailor({ templateId: PUBLIC_TEMPLATE }),
        HttpStatus.CONFLICT,
        'TAILOR_IN_PROGRESS',
      );
      expect(cv.createCvDraft).not.toHaveBeenCalled();
      expect(state.tailor_started_at).toBe(heldSince);
    });

    it('takes over a claim older than the lock', async () => {
      state = {
        tailored_cv_id: null,
        tailor_started_at: new Date(Date.now() - TAILOR_LOCK_MS - 1000),
      };

      await expect(
        tailor({ templateId: PUBLIC_TEMPLATE }),
      ).resolves.toMatchObject({ cvId: 'cv-new' });
      expect(state.tailor_started_at).toBeNull();
    });

    it('is cleared when the CV write fails, which answers 404 TEMPLATE_NOT_FOUND without the id', async () => {
      cv.createCvDraft.mockResolvedValueOnce({
        success: false,
        error: new NotFoundException(
          `Template with ID ${PUBLIC_TEMPLATE} not found.`,
        ),
      });

      await expectHttpError(
        tailor({ templateId: PUBLIC_TEMPLATE }),
        HttpStatus.NOT_FOUND,
        'TEMPLATE_NOT_FOUND',
        PUBLIC_TEMPLATE,
      );
      expect(state).toEqual({ tailored_cv_id: null, tailor_started_at: null });
    });

    it("answers a CV that is not the user's with 404 CV_NOT_FOUND without the id and clears the claim", async () => {
      const cvId = '9c4f5061-7d8e-4f90-a012-c3d4e5f6a7b8';

      await expectHttpError(
        tailor({ cvId }),
        HttpStatus.NOT_FOUND,
        'CV_NOT_FOUND',
        cvId,
      );
      expect(state).toEqual({ tailored_cv_id: null, tailor_started_at: null });
    });

    it('answers a failed CV write with a 500 that names no id', async () => {
      cv.patchCvMetadata.mockResolvedValueOnce({
        success: false,
        error: new InternalServerErrorException(
          `Could not patch CV metadata for CV ID ${EXISTING_CV}.`,
        ),
      });

      const error: unknown = await tailor({ cvId: EXISTING_CV }).catch(
        (caught: unknown) => caught,
      );

      expect(error).toBeInstanceOf(InternalServerErrorException);
      expect((error as HttpException).message).toBe(
        'Could not write the job onto the CV. Please try again.',
      );
      expect(
        JSON.stringify((error as HttpException).getResponse()),
      ).not.toContain(EXISTING_CV);
      expect(state).toEqual({ tailored_cv_id: null, tailor_started_at: null });
    });

    it('passes any other CV service error through unchanged', async () => {
      const failure = new BadRequestException('Invalid template');
      cv.createCvDraft.mockResolvedValueOnce({
        success: false,
        error: failure,
      });

      await expect(tailor({ templateId: PUBLIC_TEMPLATE })).rejects.toBe(
        failure,
      );
    });

    it('does not clear a newer claim taken after this one expired', async () => {
      const newer = new Date(Date.now() + 1000);
      cv.createCvDraft.mockImplementationOnce(() => {
        if (state) state.tailor_started_at = newer;
        return Promise.resolve({
          success: true,
          data: { id: 'cv-new', cv_name: 'x' },
        });
      });

      await tailor({ templateId: PUBLIC_TEMPLATE });

      expect(state?.tailor_started_at).toBe(newer);
    });

    it('logs a failed release instead of hiding the result', async () => {
      prisma.userJobState.updateMany.mockImplementation(
        ({ where }: UpdateArgs) =>
          where.tailor_started_at
            ? Promise.reject(new Error('connection lost'))
            : Promise.resolve({ count: 1 }),
      );

      await expect(
        tailor({ templateId: PUBLIC_TEMPLATE }),
      ).resolves.toMatchObject({ cvId: 'cv-new' });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('not released'),
      );
    });
  });

  it.each([
    ['a private template of another user', FOREIGN_TEMPLATE],
    ['an unknown template', '9c4f5061-7d8e-4f90-a012-c3d4e5f6a7b8'],
  ])(
    'answers 404 TEMPLATE_NOT_FOUND for %s before claiming',
    async (_label, templateId) => {
      await expectHttpError(
        tailor({ templateId }),
        HttpStatus.NOT_FOUND,
        'TEMPLATE_NOT_FOUND',
      );
      expect(prisma.template.findFirst).toHaveBeenCalledWith({
        where: {
          id: templateId,
          OR: [{ is_public: true }, { auth0_user_id: USER }],
        },
        select: { id: true },
      });
      expect(prisma.userJobState.updateMany).not.toHaveBeenCalled();
      expect(cv.createCvDraft).not.toHaveBeenCalled();
    },
  );

  it.each<[TailorCvRequestDto]>([
    [{}],
    [{ templateId: PUBLIC_TEMPLATE, cvId: EXISTING_CV }],
  ])(
    'rejects %p with 400 TAILOR_TARGET_INVALID before any read',
    async (body) => {
      const error: unknown = await tailor(body).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'TAILOR_TARGET_INVALID',
        message: 'Choose either a template or one of your CVs.',
      });
      expect(prisma.userJobState.findUnique).not.toHaveBeenCalled();
    },
  );

  it('answers 404 JOB_NOT_FOUND when the posting is not in the user feed', async () => {
    state = null;

    await expectHttpError(
      tailor({ templateId: PUBLIC_TEMPLATE }),
      HttpStatus.NOT_FOUND,
      'JOB_NOT_FOUND',
    );
    expect(prisma.template.findFirst).not.toHaveBeenCalled();
    expect(cv.createCvDraft).not.toHaveBeenCalled();
  });
});
