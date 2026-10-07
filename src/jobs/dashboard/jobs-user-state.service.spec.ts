import { Prisma, ProfileItemStatus, SectionType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import {
  JobsUserStateService,
  LAST_SEARCH_PREFERENCE,
} from './jobs-user-state.service';

const USER = 'auth0|user-1';

describe('JobsUserStateService', () => {
  let prisma: {
    appUser: { findUnique: jest.Mock };
    profileItemVersion: { findMany: jest.Mock };
    jobsFreeMatchClaim: {
      findUnique: jest.Mock;
      create: jest.Mock;
      deleteMany: jest.Mock;
    };
    $executeRaw: jest.Mock;
    $executeRawUnsafe: jest.Mock;
  };
  let service: JobsUserStateService;

  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as LoggerService;

  beforeEach(() => {
    prisma = {
      appUser: { findUnique: jest.fn() },
      profileItemVersion: { findMany: jest.fn() },
      jobsFreeMatchClaim: {
        findUnique: jest.fn(),
        create: jest.fn(),
        deleteMany: jest.fn(),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $executeRawUnsafe: jest.fn(),
    };
    service = new JobsUserStateService(
      prisma as unknown as PrismaService,
      logger,
    );
  });

  describe('getPreferences', () => {
    it('returns the preferences object', async () => {
      prisma.appUser.findUnique.mockResolvedValue({
        preferences: { tutorial: { done: true } },
      });

      await expect(service.getPreferences(USER)).resolves.toEqual({
        tutorial: { done: true },
      });
    });

    it.each([[null], [[1, 2]], ['text']])(
      'returns {} for a %p preferences value',
      async (preferences) => {
        prisma.appUser.findUnique.mockResolvedValue({ preferences });

        await expect(service.getPreferences(USER)).resolves.toEqual({});
      },
    );

    it('returns {} for an unknown user', async () => {
      prisma.appUser.findUnique.mockResolvedValue(null);

      await expect(service.getPreferences(USER)).resolves.toEqual({});
    });
  });

  describe('countFilledSections', () => {
    it('counts distinct ACTIVE sections, ignoring empty ABOUT_ME and SKILLS_SUMMARY', async () => {
      prisma.profileItemVersion.findMany.mockResolvedValue([
        { section_type: SectionType.EXPERIENCE, data: {} },
        { section_type: SectionType.SKILLS, data: { skill_name: 'Go' } },
        {
          section_type: SectionType.ABOUT_ME,
          data: { full_name: '  ', email: '' },
        },
        { section_type: SectionType.SKILLS_SUMMARY, data: { summary: 'Go' } },
      ]);

      await expect(service.countFilledSections(USER)).resolves.toBe(3);
      expect(prisma.profileItemVersion.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, status: ProfileItemStatus.ACTIVE },
        distinct: ['section_type'],
        select: { section_type: true, data: true },
      });
    });

    it('counts a filled ABOUT_ME', async () => {
      prisma.profileItemVersion.findMany.mockResolvedValue([
        { section_type: SectionType.ABOUT_ME, data: { full_name: 'Ada' } },
      ]);

      await expect(service.countFilledSections(USER)).resolves.toBe(1);
    });
  });

  describe('free match claim', () => {
    it('reports the free match as used when a claim row exists', async () => {
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValueOnce({
        auth0_user_id: USER,
      });
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValueOnce(null);

      await expect(service.isFreeMatchUsed(USER)).resolves.toBe(true);
      await expect(service.isFreeMatchUsed(USER)).resolves.toBe(false);
    });

    it('claims by inserting the row', async () => {
      prisma.jobsFreeMatchClaim.create.mockResolvedValue({});

      await expect(service.claimFreeMatch(USER)).resolves.toBe(true);
      expect(prisma.jobsFreeMatchClaim.create).toHaveBeenCalledWith({
        data: { auth0_user_id: USER },
      });
    });

    it('reports an existing claim (P2002) as already used', async () => {
      prisma.jobsFreeMatchClaim.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      await expect(service.claimFreeMatch(USER)).resolves.toBe(false);
    });

    it('propagates other database errors', async () => {
      prisma.jobsFreeMatchClaim.create.mockRejectedValue(new Error('down'));

      await expect(service.claimFreeMatch(USER)).rejects.toThrow('down');
    });

    it('releases by deleting the row, idempotently', async () => {
      prisma.jobsFreeMatchClaim.deleteMany.mockResolvedValue({ count: 0 });

      await service.releaseFreeMatch(USER);

      expect(prisma.jobsFreeMatchClaim.deleteMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
      });
    });
  });

  describe('setPreference', () => {
    it('merges one key atomically with parameterized jsonb', async () => {
      const value = { queries: ['react'], filters: {}, searchedAt: 'now' };

      await service.setPreference(USER, LAST_SEARCH_PREFERENCE, value);

      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      const [strings, key, json, user] = prisma.$executeRaw.mock.calls[0];
      const sql = (strings as string[]).join('?');
      expect(sql).toContain('"identity_billing"."app_users"');
      expect(sql).toContain('|| jsonb_build_object(?::text, ?::jsonb)');
      expect(sql).toContain("jsonb_typeof(preferences) = 'object'");
      expect(key).toBe(LAST_SEARCH_PREFERENCE);
      expect(JSON.parse(json as string)).toEqual(value);
      expect(user).toBe(USER);
      expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
    });

    it('logs when no user row was updated', async () => {
      prisma.$executeRaw.mockResolvedValue(0);

      await service.setPreference(USER, LAST_SEARCH_PREFERENCE, {});

      expect(logger.warn).toHaveBeenCalled();
    });
  });
});
