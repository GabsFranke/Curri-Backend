import { Test, TestingModule } from '@nestjs/testing';
import {
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  CvApplication,
  CvApplicationStage,
  CvApplicationStatus,
  Prisma,
} from '@prisma/client';
import { ApplicationsService } from './applications.service';
import type { UpdateApplicationDto } from './dto/applications.dto';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';

const USER = 'auth0|user-1';
const APP_ID = 'a1b2c3d4-e5f6-4890-9234-567890abcdef';
const CV_A = 'cv-a';
const CV_B = 'cv-b';

/** A row as Prisma returns it with `include: { cv_metadata }`. */
const row = (
  overrides: Partial<CvApplication> & {
    cv_metadata?: { id: string; cv_name: string | null } | null;
  } = {},
) => ({
  id: APP_ID,
  auth0_user_id: USER,
  cv_metadata_id: null,
  posting_id: null,
  company_name: 'Acme',
  job_title: 'Backend Engineer',
  application_date: new Date('2026-10-01T00:00:00Z'),
  status: CvApplicationStatus.APPLIED,
  stage: CvApplicationStage.APPLIED,
  notes: null,
  application_url: null,
  contact_person: null,
  follow_up_date: null,
  priority: null,
  source: null,
  created_at: new Date('2026-10-01T10:00:00Z'),
  updated_at: new Date('2026-10-01T10:00:00Z'),
  cv_metadata: null,
  ...overrides,
});

describe('ApplicationsService', () => {
  let service: ApplicationsService;

  const tx = {
    $queryRaw: jest.fn(),
    cvApplication: {
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    cvMetadata: {
      updateMany: jest.fn(),
    },
    cvApplicationEvent: {
      findFirst: jest.fn(),
    },
    userJobState: {
      updateMany: jest.fn(),
    },
    $executeRaw: jest.fn(),
  };

  const mockPrismaService = {
    cvMetadata: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    cvApplication: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    userJobState: {
      findMany: jest.fn(),
    },
    $transaction: jest.fn(),
    $executeRaw: jest.fn(),
  };

  const mockLoggerService = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
  };

  /** The application the update and delete lock and read. */
  const locked = (
    current: Pick<CvApplication, 'status' | 'stage' | 'cv_metadata_id'> &
      Partial<Pick<CvApplication, 'posting_id'>>,
  ) => tx.$queryRaw.mockResolvedValue([{ posting_id: null, ...current }]);

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApplicationsService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: LoggerService, useValue: mockLoggerService },
      ],
    }).compile();

    service = module.get<ApplicationsService>(ApplicationsService);

    jest.resetAllMocks();
    mockPrismaService.$transaction.mockImplementation(
      (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    );
    tx.cvMetadata.updateMany.mockResolvedValue({ count: 1 });
  });

  describe('listApplications', () => {
    it("returns the caller's applications, newest application date first, each with its CV", async () => {
      mockPrismaService.cvApplication.findMany.mockResolvedValue([
        row({
          cv_metadata_id: CV_A,
          cv_metadata: { id: CV_A, cv_name: 'Backend CV' },
        }),
        row({ id: 'app-2' }),
      ]);

      const result = await service.listApplications(USER);

      expect(mockPrismaService.cvApplication.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, cv_metadata_id: undefined },
        orderBy: [{ application_date: 'desc' }, { created_at: 'desc' }],
        include: { cv_metadata: { select: { id: true, cv_name: true } } },
      });
      expect(mockPrismaService.cvMetadata.findUnique).not.toHaveBeenCalled();
      expect(result[0].cv).toEqual({ id: CV_A, cv_name: 'Backend CV' });
      expect(result[0]).not.toHaveProperty('cv_metadata');
      expect(result[1].cv).toBeNull();
    });

    it("lists one of the caller's CVs only after checking it is theirs", async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue({ id: CV_A });
      mockPrismaService.cvApplication.findMany.mockResolvedValue([]);

      await service.listApplications(USER, CV_A);

      expect(mockPrismaService.cvMetadata.findUnique).toHaveBeenCalledWith({
        where: { id: CV_A, auth0_user_id: USER },
        select: { id: true },
      });
      expect(mockPrismaService.cvApplication.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { auth0_user_id: USER, cv_metadata_id: CV_A },
        }),
      );
    });

    it("answers 404 for another user's CV", async () => {
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(null);

      await expect(service.listApplications(USER, CV_B)).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrismaService.cvApplication.findMany).not.toHaveBeenCalled();
    });
  });

  describe('listSavedJobs', () => {
    const savedAt = new Date('2026-10-12T00:00:00Z');
    const state = (postingId: string, overrides: object = {}) => ({
      posting_id: postingId,
      saved_at: savedAt,
      match_tier: null,
      match_overall: null,
      tailored_cv_id: null,
      posting: {
        title: 'Platform Engineer',
        company: 'Globex',
        location: 'Berlin, DE',
        is_remote: false,
        url: 'https://example.test/jobs/1',
      },
      ...overrides,
    });

    it('reads saved jobs not applied, hidden or tracked, newest saved first, at most 200', async () => {
      mockPrismaService.userJobState.findMany.mockResolvedValue([]);

      await expect(service.listSavedJobs(USER)).resolves.toEqual([]);

      expect(mockPrismaService.userJobState.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            auth0_user_id: USER,
            saved_at: { not: null },
            applied_at: null,
            hidden_at: null,
            posting: { applications: { none: { auth0_user_id: USER } } },
          },
          orderBy: [{ saved_at: 'desc' }, { id: 'asc' }],
          take: 200,
        }),
      );
      expect(mockPrismaService.cvMetadata.findMany).not.toHaveBeenCalled();
    });

    it("names a tailored CV only while it is the caller's, and a known match tier only", async () => {
      mockPrismaService.userJobState.findMany.mockResolvedValue([
        state('p1', {
          match_tier: 'strong',
          match_overall: 86,
          tailored_cv_id: CV_A,
        }),
        state('p2', { match_tier: 'excellent', tailored_cv_id: CV_B }),
      ]);
      mockPrismaService.cvMetadata.findMany.mockResolvedValue([{ id: CV_A }]);

      const saved = await service.listSavedJobs(USER);

      expect(mockPrismaService.cvMetadata.findMany).toHaveBeenCalledWith({
        where: { id: { in: [CV_A, CV_B] }, auth0_user_id: USER },
        select: { id: true },
      });
      expect(saved).toEqual([
        {
          posting_id: 'p1',
          title: 'Platform Engineer',
          company: 'Globex',
          location: 'Berlin, DE',
          is_remote: false,
          url: 'https://example.test/jobs/1',
          saved_at: savedAt,
          match_tier: 'strong',
          match_overall: 86,
          tailored_cv_id: CV_A,
        },
        expect.objectContaining({
          posting_id: 'p2',
          match_tier: null,
          tailored_cv_id: null,
        }),
      ]);
    });
  });

  describe('getApplication', () => {
    it('returns the application with its CV and its events', async () => {
      const events = [
        {
          id: 'e1',
          from_status: null,
          to_status: CvApplicationStatus.APPLIED,
          created_at: new Date('2026-10-01T10:00:00Z'),
        },
        {
          id: 'e2',
          from_status: CvApplicationStatus.APPLIED,
          to_status: CvApplicationStatus.INTERVIEWING,
          created_at: new Date('2026-10-05T10:00:00Z'),
        },
      ];
      mockPrismaService.cvApplication.findFirst.mockResolvedValue({
        ...row({
          status: CvApplicationStatus.INTERVIEWING,
          stage: CvApplicationStage.INTERVIEWING,
          cv_metadata_id: CV_A,
          cv_metadata: { id: CV_A, cv_name: null },
        }),
        events,
      });

      const result = await service.getApplication(USER, APP_ID);

      expect(
        mockPrismaService.cvApplication.findFirst.mock.calls[0][0].where,
      ).toEqual({ id: APP_ID, auth0_user_id: USER });
      expect(result.cv).toEqual({ id: CV_A, cv_name: null });
      expect(result.events).toEqual(events);
    });

    it("answers 404 for another user's application", async () => {
      mockPrismaService.cvApplication.findFirst.mockResolvedValue(null);

      await expect(service.getApplication(USER, APP_ID)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('createApplication', () => {
    const dto = {
      company_name: 'Acme',
      job_title: 'Backend Engineer',
      application_date: '2026-10-01T00:00:00Z',
    };

    it('creates an application without a CV, added as APPLIED, touching no CV', async () => {
      tx.cvApplication.create.mockResolvedValue(row());

      const { application: result, created } = await service.createApplication(
        USER,
        dto,
      );

      expect(created).toBe(true);
      expect(tx.cvMetadata.updateMany).not.toHaveBeenCalled();
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.$executeRaw).not.toHaveBeenCalled();
      expect(tx.cvApplication.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          auth0_user_id: USER,
          cv_metadata_id: null,
          posting_id: null,
          company_name: 'Acme',
          source: null,
          status: CvApplicationStatus.APPLIED,
          stage: CvApplicationStage.APPLIED,
          application_date: new Date(dto.application_date),
          events: {
            create: {
              from_status: null,
              to_status: CvApplicationStatus.APPLIED,
            },
          },
        }),
        include: { cv_metadata: { select: { id: true, cv_name: true } } },
      });
      expect(result.cv).toBeNull();
    });

    it('sets the stage and the first event from the status it is added with', async () => {
      tx.cvApplication.create.mockResolvedValue(row());

      await service.createApplication(USER, {
        ...dto,
        status: CvApplicationStatus.ACCEPTED,
      });

      expect(tx.cvApplication.create.mock.calls[0][0].data).toMatchObject({
        status: CvApplicationStatus.ACCEPTED,
        stage: CvApplicationStage.OFFER,
        events: {
          create: {
            from_status: null,
            to_status: CvApplicationStatus.ACCEPTED,
          },
        },
      });
    });

    it("names one of the caller's CVs and counts the application on it", async () => {
      tx.cvApplication.create.mockResolvedValue(
        row({
          cv_metadata_id: CV_A,
          cv_metadata: { id: CV_A, cv_name: 'Backend CV' },
        }),
      );

      const { application: result } = await service.createApplication(USER, {
        ...dto,
        cv_id: CV_A,
      });

      expect(tx.cvMetadata.updateMany).toHaveBeenCalledWith({
        where: { id: CV_A, auth0_user_id: USER },
        data: { application_count: { increment: 1 } },
      });
      expect(tx.cvApplication.create.mock.calls[0][0].data.cv_metadata_id).toBe(
        CV_A,
      );
      expect(result.cv).toEqual({ id: CV_A, cv_name: 'Backend CV' });
    });

    it("answers 404 for another user's CV and creates nothing", async () => {
      tx.cvMetadata.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.createApplication(USER, { ...dto, cv_id: CV_B }),
      ).rejects.toThrow(NotFoundException);
      expect(tx.cvApplication.create).not.toHaveBeenCalled();
    });

    it('answers 500 without the details when the write fails', async () => {
      tx.cvApplication.create.mockRejectedValue(new Error('connection lost'));

      await expect(service.createApplication(USER, dto)).rejects.toThrow(
        InternalServerErrorException,
      );
      expect(mockLoggerService.error).toHaveBeenCalled();
    });

    describe('from a Jobs For You posting', () => {
      const POSTING = 'b2c3d4e5-f6a7-4901-8345-67890abcdef1';
      const posting = {
        company: 'Globex',
        title: 'Platform Engineer',
        url: 'https://example.test/jobs/1',
      };
      const fromPosting = {
        posting_id: POSTING,
        application_date: '2026-10-20',
      };

      beforeEach(() => {
        mockPrismaService.cvApplication.findFirst.mockResolvedValue(null);
        tx.$queryRaw.mockResolvedValue([posting]);
        tx.cvApplication.create.mockResolvedValue(row({ posting_id: POSTING }));
      });

      it("takes the posting's company, title and url, the jobs-for-you source, and marks the job applied", async () => {
        const { created } = await service.createApplication(USER, fromPosting);

        expect(created).toBe(true);
        // Read under a key share lock.
        const [readSql, ...readValues] = tx.$queryRaw.mock.calls[0] as [
          TemplateStringsArray,
          ...unknown[],
        ];
        expect(readSql.join('?')).toContain('FOR KEY SHARE');
        expect(readValues).toEqual([POSTING, 'manual', USER]);
        expect(tx.cvApplication.create.mock.calls[0][0].data).toMatchObject({
          posting_id: POSTING,
          company_name: 'Globex',
          job_title: 'Platform Engineer',
          application_url: 'https://example.test/jobs/1',
          source: 'jobs-for-you',
        });
        // One upsert of the state row: applied_at only while it is null
        // (the database checks cover the marks it keeps).
        expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
        const [sql, ...values] = tx.$executeRaw.mock.calls[0] as [
          TemplateStringsArray,
          ...unknown[],
        ];
        expect(sql.join('?')).toContain(
          'ON CONFLICT (auth0_user_id, posting_id) DO UPDATE',
        );
        expect(sql.join('?')).toContain(
          'applied_at = COALESCE(s.applied_at, EXCLUDED.applied_at)',
        );
        expect(values).toEqual(expect.arrayContaining([USER, POSTING]));
      });

      it('keeps the fields given over the posting', async () => {
        tx.$queryRaw.mockResolvedValue([{ ...posting, url: '' }]);

        await service.createApplication(USER, {
          ...fromPosting,
          company_name: 'Globex Inc',
          job_title: 'Staff Engineer',
          source: 'Referral',
        });

        expect(tx.cvApplication.create.mock.calls[0][0].data).toMatchObject({
          company_name: 'Globex Inc',
          job_title: 'Staff Engineer',
          // The posting has no http(s) url.
          application_url: null,
          source: 'Referral',
        });
      });

      it('names a posting with no company "Unknown company", and an empty title and url null', async () => {
        tx.$queryRaw.mockResolvedValue([{ company: '', title: '', url: '' }]);

        await service.createApplication(USER, fromPosting);

        expect(tx.cvApplication.create.mock.calls[0][0].data).toMatchObject({
          company_name: 'Unknown company',
          job_title: null,
          application_url: null,
        });
      });

      it("finds another user's pasted (manual) posting only through the caller's own state row", async () => {
        // The read returns nothing for a manual posting the caller has no
        // state for, so the 404 below covers it; here: the rule is in the SQL.
        await service.createApplication(USER, fromPosting);

        const [readSql, ...readValues] = tx.$queryRaw.mock.calls[0] as [
          TemplateStringsArray,
          ...unknown[],
        ];
        const sql = readSql.join('?').replace(/\s+/g, ' ');
        expect(sql).toContain('p.source <> ? OR EXISTS');
        expect(sql).toContain('s.posting_id = p.id AND s.auth0_user_id = ?');
        expect(readValues).toEqual([POSTING, 'manual', USER]);
      });

      it('answers 404 for a posting that does not exist and writes nothing', async () => {
        tx.$queryRaw.mockResolvedValue([]);

        await expect(
          service.createApplication(USER, { ...fromPosting, cv_id: CV_A }),
        ).rejects.toThrow(NotFoundException);
        expect(tx.cvMetadata.updateMany).not.toHaveBeenCalled();
        expect(tx.cvApplication.create).not.toHaveBeenCalled();
        expect(tx.$executeRaw).not.toHaveBeenCalled();
      });

      it('returns the application the caller already has for the posting, unchanged', async () => {
        const existing = row({
          posting_id: POSTING,
          cv_metadata_id: CV_A,
          cv_metadata: { id: CV_A, cv_name: 'Backend CV' },
        });
        mockPrismaService.cvApplication.findFirst.mockResolvedValue(existing);

        const { application, created } = await service.createApplication(USER, {
          ...fromPosting,
          status: CvApplicationStatus.OFFER,
          cv_id: CV_B,
        });

        expect(created).toBe(false);
        expect(application.id).toBe(existing.id);
        expect(application.cv).toEqual({ id: CV_A, cv_name: 'Backend CV' });
        expect(mockPrismaService.cvApplication.findFirst).toHaveBeenCalledWith({
          where: { auth0_user_id: USER, posting_id: POSTING },
          include: { cv_metadata: { select: { id: true, cv_name: true } } },
        });
        expect(mockPrismaService.$transaction).not.toHaveBeenCalled();
        // Marked applied again, with the upsert a new application uses.
        expect(mockPrismaService.$executeRaw).toHaveBeenCalledTimes(1);
        const [sql, ...values] = mockPrismaService.$executeRaw.mock
          .calls[0] as [TemplateStringsArray, ...unknown[]];
        expect(sql.join('?')).toContain(
          'applied_at = COALESCE(s.applied_at, EXCLUDED.applied_at)',
        );
        expect(values).toEqual(expect.arrayContaining([USER, POSTING]));
      });

      it('returns the application another request made for the posting meanwhile', async () => {
        const existing = row({ posting_id: POSTING });
        mockPrismaService.cvApplication.findFirst
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(existing);
        tx.cvApplication.create.mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError('Unique constraint', {
            code: 'P2002',
            clientVersion: Prisma.prismaVersion.client,
          }),
        );

        const { application, created } = await service.createApplication(
          USER,
          fromPosting,
        );

        expect(created).toBe(false);
        expect(application.id).toBe(existing.id);
        expect(mockLoggerService.error).not.toHaveBeenCalled();
        expect(mockPrismaService.$executeRaw).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('updateApplication', () => {
    beforeEach(() => {
      tx.cvApplication.update.mockResolvedValue(row());
    });

    const data = () => tx.cvApplication.update.mock.calls[0][0].data;

    it('writes one event and the stage of the rule on a status change', async () => {
      locked({
        status: CvApplicationStatus.INTERVIEWING,
        stage: CvApplicationStage.INTERVIEWING,
        cv_metadata_id: null,
      });

      await service.updateApplication(USER, APP_ID, {
        status: CvApplicationStatus.REJECTED,
      });

      expect(tx.cvApplication.update).toHaveBeenCalledWith({
        where: { id: APP_ID },
        data: expect.objectContaining({
          status: CvApplicationStatus.REJECTED,
          stage: CvApplicationStage.INTERVIEWING,
          events: {
            create: {
              from_status: CvApplicationStatus.INTERVIEWING,
              to_status: CvApplicationStatus.REJECTED,
              created_at: expect.any(Date),
            },
          },
        }),
        include: { cv_metadata: { select: { id: true, cv_name: true } } },
      });
    });

    // A release that predates the stage column changed the status alone.
    it.each([
      // An open status implies the stage it is at.
      [
        CvApplicationStatus.INTERVIEWING,
        CvApplicationStage.APPLIED,
        CvApplicationStatus.REJECTED,
        CvApplicationStage.INTERVIEWING,
      ],
      [
        CvApplicationStatus.ACCEPTED,
        CvApplicationStage.APPLIED,
        CvApplicationStatus.WITHDRAWN,
        CvApplicationStage.OFFER,
      ],
      // A closed one keeps the stage stored.
      [
        CvApplicationStatus.REJECTED,
        CvApplicationStage.INTERVIEWING,
        CvApplicationStatus.WITHDRAWN,
        CvApplicationStage.INTERVIEWING,
      ],
    ])(
      'from %s with a stored stage %s, %s is at stage %s',
      async (status, stage, newStatus, expected) => {
        locked({ status, stage, cv_metadata_id: null });

        await service.updateApplication(USER, APP_ID, { status: newStatus });

        expect(data().stage).toBe(expected);
      },
    );

    it('dates a status change now, after an older latest event', async () => {
      locked({
        status: CvApplicationStatus.APPLIED,
        stage: CvApplicationStage.APPLIED,
        cv_metadata_id: null,
      });
      tx.cvApplicationEvent.findFirst.mockResolvedValue({
        created_at: new Date('2026-01-01T00:00:00.000Z'),
      });
      const before = Date.now();

      await service.updateApplication(USER, APP_ID, {
        status: CvApplicationStatus.INTERVIEWING,
      });

      expect(tx.cvApplicationEvent.findFirst).toHaveBeenCalledWith({
        where: { application_id: APP_ID },
        orderBy: { created_at: 'desc' },
        select: { created_at: true },
      });
      const createdAt = (
        data().events as { create: { created_at: Date } }
      ).create.created_at.getTime();
      expect(createdAt).toBeGreaterThanOrEqual(before);
      expect(createdAt).toBeLessThanOrEqual(Date.now());
    });

    it('dates a status change 1 ms after a latest event ahead of the clock', async () => {
      locked({
        status: CvApplicationStatus.APPLIED,
        stage: CvApplicationStage.APPLIED,
        cv_metadata_id: null,
      });
      const ahead = new Date(Date.now() + 60 * 60 * 1000);
      tx.cvApplicationEvent.findFirst.mockResolvedValue({ created_at: ahead });

      await service.updateApplication(USER, APP_ID, {
        status: CvApplicationStatus.INTERVIEWING,
      });

      expect(
        (data().events as { create: { created_at: Date } }).create.created_at,
      ).toEqual(new Date(ahead.getTime() + 1));
    });

    it.each([
      ['the same status', { status: CvApplicationStatus.OFFER }],
      ['other fields', { notes: 'Call back Monday' }],
    ])('writes no event and no stage for %s', async (_case, dto) => {
      locked({
        status: CvApplicationStatus.OFFER,
        stage: CvApplicationStage.OFFER,
        cv_metadata_id: CV_A,
      });

      await service.updateApplication(USER, APP_ID, dto);

      expect(data()).not.toHaveProperty('events');
      expect(data()).not.toHaveProperty('stage');
      expect(tx.cvApplicationEvent.findFirst).not.toHaveBeenCalled();
      expect(tx.cvMetadata.updateMany).not.toHaveBeenCalled();
    });

    it("moves the application to another of the caller's CVs and its count", async () => {
      locked({
        status: CvApplicationStatus.APPLIED,
        stage: CvApplicationStage.APPLIED,
        cv_metadata_id: CV_A,
      });

      await service.updateApplication(USER, APP_ID, { cv_id: CV_B });

      expect(tx.cvMetadata.updateMany).toHaveBeenCalledWith({
        where: { id: CV_B, auth0_user_id: USER },
        data: { application_count: { increment: 1 } },
      });
      expect(tx.cvMetadata.updateMany).toHaveBeenCalledWith({
        where: { id: CV_A, auth0_user_id: USER },
        data: { application_count: { increment: -1 } },
      });
      expect(data().cv_metadata_id).toBe(CV_B);
      expect(data()).not.toHaveProperty('cv_id');
    });

    it.each([
      [CV_A, CV_B],
      [CV_B, CV_A],
    ])(
      'writes the counts of a move from %s to %s in CV id order',
      async (from, to) => {
        locked({
          status: CvApplicationStatus.APPLIED,
          stage: CvApplicationStage.APPLIED,
          cv_metadata_id: from,
        });

        await service.updateApplication(USER, APP_ID, { cv_id: to });

        expect(
          tx.cvMetadata.updateMany.mock.calls.map(
            ([args]: [{ where: { id: string } }]) => args.where.id,
          ),
        ).toEqual([CV_A, CV_B]);
      },
    );

    it('removes the CV with cv_id null and takes the application off its count', async () => {
      locked({
        status: CvApplicationStatus.APPLIED,
        stage: CvApplicationStage.APPLIED,
        cv_metadata_id: CV_A,
      });

      await service.updateApplication(USER, APP_ID, { cv_id: null });

      expect(tx.cvMetadata.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.cvMetadata.updateMany).toHaveBeenCalledWith({
        where: { id: CV_A, auth0_user_id: USER },
        data: { application_count: { increment: -1 } },
      });
      expect(data().cv_metadata_id).toBeNull();
    });

    it('names a CV for an application without one, counting it there only', async () => {
      locked({
        status: CvApplicationStatus.APPLIED,
        stage: CvApplicationStage.APPLIED,
        cv_metadata_id: null,
      });

      await service.updateApplication(USER, APP_ID, { cv_id: CV_A });

      expect(tx.cvMetadata.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.cvMetadata.updateMany).toHaveBeenCalledWith({
        where: { id: CV_A, auth0_user_id: USER },
        data: { application_count: { increment: 1 } },
      });
    });

    it('leaves the counts alone when cv_id is the CV it already names', async () => {
      locked({
        status: CvApplicationStatus.APPLIED,
        stage: CvApplicationStage.APPLIED,
        cv_metadata_id: CV_A,
      });

      await service.updateApplication(USER, APP_ID, { cv_id: CV_A });

      expect(tx.cvMetadata.updateMany).not.toHaveBeenCalled();
      expect(data()).not.toHaveProperty('cv_metadata_id');
    });

    it("answers 404 for another user's CV and updates nothing", async () => {
      locked({
        status: CvApplicationStatus.APPLIED,
        stage: CvApplicationStage.APPLIED,
        cv_metadata_id: CV_A,
      });
      tx.cvMetadata.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.updateApplication(USER, APP_ID, { cv_id: CV_B }),
      ).rejects.toThrow(NotFoundException);
      expect(tx.cvApplication.update).not.toHaveBeenCalled();
    });

    it("answers 404 for another user's application", async () => {
      tx.$queryRaw.mockResolvedValue([]);

      await expect(
        service.updateApplication(USER, APP_ID, { notes: 'x' }),
      ).rejects.toThrow(NotFoundException);
      expect(tx.cvApplication.update).not.toHaveBeenCalled();
    });

    it('clears the optional fields given as null', async () => {
      locked({
        status: CvApplicationStatus.APPLIED,
        stage: CvApplicationStage.APPLIED,
        cv_metadata_id: null,
      });
      const cleared = {
        job_title: null,
        notes: null,
        application_url: null,
        contact_person: null,
        follow_up_date: null,
        priority: null,
        source: null,
      };

      await service.updateApplication(
        USER,
        APP_ID,
        cleared as unknown as UpdateApplicationDto,
      );

      expect(data()).toEqual(cleared);
    });

    it('turns dates into Dates and keeps a cleared follow-up date null', async () => {
      locked({
        status: CvApplicationStatus.APPLIED,
        stage: CvApplicationStage.APPLIED,
        cv_metadata_id: null,
      });

      await service.updateApplication(USER, APP_ID, {
        application_date: '2026-10-02T00:00:00Z',
        follow_up_date: null as unknown as string,
      });

      expect(data().application_date).toEqual(new Date('2026-10-02T00:00:00Z'));
      expect(data().follow_up_date).toBeNull();
    });
  });

  describe('applyBulkAction', () => {
    const [ONE, TWO, THREE] = [
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    ];

    /**
     * The lock query answers TWO as missing, and the write of THREE fails:
     * each id goes on its own.
     */
    beforeEach(() => {
      tx.$queryRaw.mockImplementation((_sql: unknown, id: string) =>
        Promise.resolve(
          id === TWO
            ? []
            : [
                {
                  status: CvApplicationStatus.APPLIED,
                  stage: CvApplicationStage.APPLIED,
                  cv_metadata_id: null,
                  posting_id: null,
                },
              ],
        ),
      );
      const write = ({ where }: { where: { id: string } }) =>
        where.id === THREE
          ? Promise.reject(new Error('connection lost'))
          : Promise.resolve(row({ id: where.id }));
      tx.cvApplication.update.mockImplementation(write);
      tx.cvApplication.delete.mockImplementation(write);
    });

    it('moves each application on its own, answering per id in request order, with one log line', async () => {
      const result = await service.applyBulkAction(USER, {
        action: 'move',
        ids: [THREE, ONE, TWO],
        status: CvApplicationStatus.REJECTED,
      });

      expect(
        tx.cvApplication.update.mock.calls.map(
          ([args]: [{ where: { id: string }; data: object }]) => [
            args.where.id,
            args.data,
          ],
        ),
      ).toEqual([
        [THREE, expect.objectContaining({ status: 'REJECTED' })],
        [ONE, expect.objectContaining({ status: 'REJECTED' })],
      ]);
      expect(result).toEqual({
        succeeded: [ONE],
        failed: [
          { id: THREE, reason: 'error' },
          { id: TWO, reason: 'not_found' },
        ],
        applications: [expect.objectContaining({ id: ONE, cv: null })],
      });
      expect(mockLoggerService.log.mock.calls).toEqual([
        [`Bulk move of 3 applications for user ${USER}: 1 succeeded, 2 failed`],
      ]);
      // The unexpected failure is logged with its id.
      expect(mockLoggerService.error).toHaveBeenCalledTimes(1);
      expect(mockLoggerService.error.mock.calls[0][0]).toContain(THREE);
    });

    it('deletes each application on its own, returning no applications', async () => {
      const result = await service.applyBulkAction(USER, {
        action: 'delete',
        ids: [ONE, TWO],
      });

      expect(tx.cvApplication.delete.mock.calls).toEqual([
        [{ where: { id: ONE } }],
      ]);
      expect(result).toEqual({
        succeeded: [ONE],
        failed: [{ id: TWO, reason: 'not_found' }],
        applications: [],
      });
      expect(mockLoggerService.log).toHaveBeenCalledTimes(1);
    });
  });

  describe('deleteApplication', () => {
    it('deletes the application and takes it off its CV count', async () => {
      locked({
        status: CvApplicationStatus.APPLIED,
        stage: CvApplicationStage.APPLIED,
        cv_metadata_id: CV_A,
      });

      await service.deleteApplication(USER, APP_ID);

      expect(tx.cvApplication.delete).toHaveBeenCalledWith({
        where: { id: APP_ID },
      });
      expect(tx.cvMetadata.updateMany).toHaveBeenCalledWith({
        where: { id: CV_A, auth0_user_id: USER },
        data: { application_count: { increment: -1 } },
      });
    });

    it('touches no CV for an application without one', async () => {
      locked({
        status: CvApplicationStatus.REJECTED,
        stage: CvApplicationStage.APPLIED,
        cv_metadata_id: null,
      });

      await service.deleteApplication(USER, APP_ID);

      expect(tx.cvApplication.delete).toHaveBeenCalled();
      expect(tx.cvMetadata.updateMany).not.toHaveBeenCalled();
      expect(tx.userJobState.updateMany).not.toHaveBeenCalled();
    });

    it('clears the applied mark of the posting the application was made from', async () => {
      const POSTING = 'b2c3d4e5-f6a7-4901-8345-67890abcdef1';
      locked({
        status: CvApplicationStatus.APPLIED,
        stage: CvApplicationStage.APPLIED,
        cv_metadata_id: null,
        posting_id: POSTING,
      });

      await service.deleteApplication(USER, APP_ID);

      expect(tx.userJobState.updateMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          posting_id: POSTING,
          applied_at: { not: null },
        },
        data: { applied_at: null },
      });
    });

    it("answers 404 for another user's application and deletes nothing", async () => {
      tx.$queryRaw.mockResolvedValue([]);

      await expect(service.deleteApplication(USER, APP_ID)).rejects.toThrow(
        NotFoundException,
      );
      expect(tx.cvApplication.delete).not.toHaveBeenCalled();
    });
  });
});
