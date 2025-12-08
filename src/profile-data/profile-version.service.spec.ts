import { Test, TestingModule } from '@nestjs/testing';
import { ProfileVersionService } from './profile-version.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { ProfileItemStatus, CreatorType, SectionType } from '@prisma/client';
import { NotFoundException, BadRequestException } from '@nestjs/common';

describe('ProfileVersionService', () => {
  let service: ProfileVersionService;
  let prismaService: PrismaService;

  const mockPrismaService = {
    profileItemVersion: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    profileItemVersionArchive: {
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const mockLoggerService = {
    setPath: jest.fn(),
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProfileVersionService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
      ],
    }).compile();

    service = module.get<ProfileVersionService>(ProfileVersionService);
    prismaService = module.get<PrismaService>(PrismaService);

    // Reset mocks
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getActiveProfile', () => {
    it('should return active profile items for a user', async () => {
      const mockVersions = [
        {
          id: 'v1',
          auth0_user_id: 'user123',
          canonical_id: 'exp-1',
          section_type: SectionType.EXPERIENCE,
          version: 1,
          parent_id: null,
          status: ProfileItemStatus.ACTIVE,
          created_by: CreatorType.USER,
          created_at: new Date(),
          user_approved: true,
          user_edited: true,
          data: { job_title: 'Developer' },
        },
      ];

      mockPrismaService.profileItemVersion.findMany.mockResolvedValue(
        mockVersions,
      );

      const result = await service.getActiveProfile('user123');

      expect(result).toHaveLength(1);
      expect(result[0].status).toBe(ProfileItemStatus.ACTIVE);
      expect(
        mockPrismaService.profileItemVersion.findMany,
      ).toHaveBeenCalledWith({
        where: {
          auth0_user_id: 'user123',
          status: ProfileItemStatus.ACTIVE,
        },
        orderBy: { created_at: 'desc' },
      });
    });

    it('should filter by section type when provided', async () => {
      mockPrismaService.profileItemVersion.findMany.mockResolvedValue([]);

      await service.getActiveProfile('user123', SectionType.EXPERIENCE);

      expect(
        mockPrismaService.profileItemVersion.findMany,
      ).toHaveBeenCalledWith({
        where: {
          auth0_user_id: 'user123',
          status: ProfileItemStatus.ACTIVE,
          section_type: SectionType.EXPERIENCE,
        },
        orderBy: { created_at: 'desc' },
      });
    });
  });

  describe('getProfileWithDrafts', () => {
    it('should return both active and draft items', async () => {
      const mockVersions = [
        {
          id: 'v1',
          auth0_user_id: 'user123',
          canonical_id: 'exp-1',
          section_type: SectionType.EXPERIENCE,
          version: 1,
          parent_id: null,
          status: ProfileItemStatus.ACTIVE,
          created_by: CreatorType.USER,
          created_at: new Date(),
          user_approved: true,
          user_edited: true,
          data: { job_title: 'Developer' },
        },
        {
          id: 'v2',
          auth0_user_id: 'user123',
          canonical_id: 'exp-1',
          section_type: SectionType.EXPERIENCE,
          version: 2,
          parent_id: 'v1',
          status: ProfileItemStatus.DRAFT,
          created_by: CreatorType.AGENT,
          created_at: new Date(),
          user_approved: false,
          user_edited: false,
          data: { job_title: 'Senior Developer' },
        },
      ];

      mockPrismaService.profileItemVersion.findMany.mockResolvedValue(
        mockVersions,
      );

      const result = await service.getProfileWithDrafts('user123');

      expect(result.active).toHaveLength(1);
      expect(result.drafts).toHaveLength(1);
      expect(result.active[0].status).toBe(ProfileItemStatus.ACTIVE);
      expect(result.drafts[0].status).toBe(ProfileItemStatus.DRAFT);
    });
  });

  describe('getVersionHistory', () => {
    it('should return all versions for a canonical item', async () => {
      const mockVersions = [
        {
          id: 'v2',
          auth0_user_id: 'user123',
          canonical_id: 'exp-1',
          section_type: SectionType.EXPERIENCE,
          version: 2,
          parent_id: 'v1',
          status: ProfileItemStatus.ACTIVE,
          created_by: CreatorType.USER,
          created_at: new Date(),
          user_approved: true,
          user_edited: true,
          data: { job_title: 'Senior Developer' },
        },
        {
          id: 'v1',
          auth0_user_id: 'user123',
          canonical_id: 'exp-1',
          section_type: SectionType.EXPERIENCE,
          version: 1,
          parent_id: null,
          status: ProfileItemStatus.SUPERSEDED,
          created_by: CreatorType.USER,
          created_at: new Date(),
          user_approved: true,
          user_edited: true,
          data: { job_title: 'Developer' },
        },
      ];

      mockPrismaService.profileItemVersion.findMany.mockResolvedValue(
        mockVersions,
      );

      const result = await service.getVersionHistory('exp-1');

      expect(result).toHaveLength(2);
      expect(result[0].version).toBe(2);
      expect(result[1].version).toBe(1);
    });

    it('should throw NotFoundException if no versions found', async () => {
      mockPrismaService.profileItemVersion.findMany.mockResolvedValue([]);

      await expect(service.getVersionHistory('exp-999')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('getConflicts', () => {
    it('should return items with multiple draft versions', async () => {
      const mockVersions = [
        {
          id: 'v1',
          auth0_user_id: 'user123',
          canonical_id: 'exp-1',
          section_type: SectionType.EXPERIENCE,
          version: 1,
          parent_id: null,
          status: ProfileItemStatus.ACTIVE,
          created_by: CreatorType.USER,
          created_at: new Date(),
          user_approved: true,
          user_edited: true,
          data: { job_title: 'Developer' },
        },
        {
          id: 'v2',
          auth0_user_id: 'user123',
          canonical_id: 'exp-1',
          section_type: SectionType.EXPERIENCE,
          version: 2,
          parent_id: 'v1',
          status: ProfileItemStatus.DRAFT,
          created_by: CreatorType.USER,
          created_at: new Date(),
          user_approved: false,
          user_edited: false,
          data: { job_title: 'Senior Developer' },
        },
        {
          id: 'v3',
          auth0_user_id: 'user123',
          canonical_id: 'exp-1',
          section_type: SectionType.EXPERIENCE,
          version: 3,
          parent_id: 'v1',
          status: ProfileItemStatus.DRAFT,
          created_by: CreatorType.AGENT,
          created_at: new Date(),
          user_approved: false,
          user_edited: false,
          data: { job_title: 'Lead Developer' },
        },
      ];

      mockPrismaService.profileItemVersion.findMany.mockResolvedValue(
        mockVersions,
      );

      const result = await service.getConflicts('user123');

      expect(result).toHaveLength(1);
      expect(result[0].canonical_id).toBe('exp-1');
      expect(result[0].draft_versions).toHaveLength(2);
    });

    it('should return empty array if no conflicts', async () => {
      const mockVersions = [
        {
          id: 'v1',
          auth0_user_id: 'user123',
          canonical_id: 'exp-1',
          section_type: SectionType.EXPERIENCE,
          version: 1,
          parent_id: null,
          status: ProfileItemStatus.ACTIVE,
          created_by: CreatorType.USER,
          created_at: new Date(),
          user_approved: true,
          user_edited: true,
          data: { job_title: 'Developer' },
        },
      ];

      mockPrismaService.profileItemVersion.findMany.mockResolvedValue(
        mockVersions,
      );

      const result = await service.getConflicts('user123');

      expect(result).toHaveLength(0);
    });
  });

  describe('createDraftVersion', () => {
    it('should create a new draft version for existing item', async () => {
      const existingVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'exp-1',
        section_type: SectionType.EXPERIENCE,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: { job_title: 'Developer' },
      };

      const newVersion = {
        ...existingVersion,
        id: 'v2',
        version: 2,
        parent_id: 'v1',
        status: ProfileItemStatus.DRAFT,
        created_by: CreatorType.AGENT,
        user_approved: false,
        user_edited: false,
        data: { job_title: 'Senior Developer' },
      };

      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(
        existingVersion,
      );
      mockPrismaService.profileItemVersion.create.mockResolvedValue(newVersion);

      const result = await service.createDraftVersion({
        userId: 'user123',
        sectionType: SectionType.EXPERIENCE,
        data: { job_title: 'Senior Developer' },
        createdBy: CreatorType.AGENT,
        canonicalId: 'exp-1',
      });

      expect(result.version).toBe(2);
      expect(result.status).toBe(ProfileItemStatus.DRAFT);
      expect(result.parent_id).toBe('v1');
    });

    it('should create a new item with version 1 when no canonical_id provided', async () => {
      const newVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'experience-new-uuid',
        section_type: SectionType.EXPERIENCE,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.DRAFT,
        created_by: CreatorType.AGENT,
        created_at: new Date(),
        user_approved: false,
        user_edited: false,
        data: { job_title: 'Developer' },
      };

      mockPrismaService.profileItemVersion.create.mockResolvedValue(newVersion);

      const result = await service.createDraftVersion({
        userId: 'user123',
        sectionType: SectionType.EXPERIENCE,
        data: { job_title: 'Developer' },
        createdBy: CreatorType.AGENT,
      });

      expect(result.version).toBe(1);
      expect(result.parent_id).toBeNull();
    });
  });

  describe('deleteDraft', () => {
    it('should delete a draft version', async () => {
      const draftVersion = {
        id: 'v2',
        auth0_user_id: 'user123',
        canonical_id: 'exp-1',
        section_type: SectionType.EXPERIENCE,
        version: 2,
        parent_id: 'v1',
        status: ProfileItemStatus.DRAFT,
        created_by: CreatorType.AGENT,
        created_at: new Date(),
        user_approved: false,
        user_edited: false,
        data: { job_title: 'Senior Developer' },
      };

      mockPrismaService.profileItemVersion.findUnique.mockResolvedValue(
        draftVersion,
      );
      mockPrismaService.profileItemVersion.delete.mockResolvedValue(
        draftVersion,
      );

      await service.deleteDraft('v2');

      expect(mockPrismaService.profileItemVersion.delete).toHaveBeenCalledWith({
        where: { id: 'v2' },
      });
    });

    it('should throw BadRequestException if version is not a draft', async () => {
      const activeVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'exp-1',
        section_type: SectionType.EXPERIENCE,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: { job_title: 'Developer' },
      };

      mockPrismaService.profileItemVersion.findUnique.mockResolvedValue(
        activeVersion,
      );

      await expect(service.deleteDraft('v1')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('getSingleItemSection', () => {
    it('should return active version data for AboutMe section', async () => {
      const mockVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'about_me-user123',
        section_type: SectionType.ABOUT_ME,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: { name: 'John', lastName: 'Doe', email: 'john@example.com' },
      };

      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(
        mockVersion,
      );

      const result = await service.getSingleItemSection(
        'user123',
        SectionType.ABOUT_ME,
      );

      expect(result).toEqual({
        name: 'John',
        lastName: 'Doe',
        email: 'john@example.com',
      });
      expect(
        mockPrismaService.profileItemVersion.findFirst,
      ).toHaveBeenCalledWith({
        where: {
          auth0_user_id: 'user123',
          canonical_id: 'about_me-user123',
          status: ProfileItemStatus.ACTIVE,
        },
        orderBy: { version: 'desc' },
      });
    });

    it('should return null if no active version exists', async () => {
      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(null);

      const result = await service.getSingleItemSection(
        'user123',
        SectionType.SKILLS_SUMMARY,
      );

      expect(result).toBeNull();
    });
  });

  describe('getListItemSection', () => {
    it('should return all active items for a list section', async () => {
      const mockVersions = [
        {
          id: 'v2',
          auth0_user_id: 'user123',
          canonical_id: 'experience-uuid-2',
          section_type: SectionType.EXPERIENCE,
          version: 1,
          parent_id: null,
          status: ProfileItemStatus.ACTIVE,
          created_by: CreatorType.USER,
          created_at: new Date('2024-01-02'),
          user_approved: true,
          user_edited: true,
          data: { job_title: 'Senior Developer', company_name: 'Company B' },
        },
        {
          id: 'v1',
          auth0_user_id: 'user123',
          canonical_id: 'experience-uuid-1',
          section_type: SectionType.EXPERIENCE,
          version: 1,
          parent_id: null,
          status: ProfileItemStatus.ACTIVE,
          created_by: CreatorType.USER,
          created_at: new Date('2024-01-01'),
          user_approved: true,
          user_edited: true,
          data: { job_title: 'Developer', company_name: 'Company A' },
        },
      ];

      mockPrismaService.profileItemVersion.findMany.mockResolvedValue(
        mockVersions,
      );

      const result = await service.getListItemSection(
        'user123',
        SectionType.EXPERIENCE,
      );

      expect(result).toHaveLength(2);
      expect((result[0] as any).job_title).toBe('Senior Developer');
      expect((result[0] as any).canonical_id).toBe('experience-uuid-2');
      expect((result[1] as any).job_title).toBe('Developer');
      expect(
        mockPrismaService.profileItemVersion.findMany,
      ).toHaveBeenCalledWith({
        where: {
          auth0_user_id: 'user123',
          section_type: SectionType.EXPERIENCE,
          status: ProfileItemStatus.ACTIVE,
        },
        orderBy: { created_at: 'desc' },
      });
    });

    it('should throw BadRequestException for single-item section types', async () => {
      await expect(
        service.getListItemSection('user123', SectionType.ABOUT_ME as any),
      ).rejects.toThrow(BadRequestException);
    });

    it('should return empty array if no active items', async () => {
      mockPrismaService.profileItemVersion.findMany.mockResolvedValue([]);

      const result = await service.getListItemSection(
        'user123',
        SectionType.EDUCATION,
      );

      expect(result).toHaveLength(0);
    });
  });

  describe('createListItem', () => {
    it('should create a new list item with version 1 when user creates', async () => {
      const newVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'experience-new-uuid',
        section_type: SectionType.EXPERIENCE,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: { job_title: 'Developer', company_name: 'Company A' },
      };

      mockPrismaService.profileItemVersion.create.mockResolvedValue(newVersion);

      const result = await service.createListItem({
        userId: 'user123',
        sectionType: SectionType.EXPERIENCE,
        data: { job_title: 'Developer', company_name: 'Company A' },
        createdBy: CreatorType.USER,
      });

      expect(result.version).toBe(1);
      expect(result.status).toBe(ProfileItemStatus.ACTIVE);
      expect(result.parent_id).toBeNull();
      expect(result.user_approved).toBe(true);
      expect(result.user_edited).toBe(true);
    });

    it('should create a draft list item when agent creates', async () => {
      const newVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'experience-new-uuid',
        section_type: SectionType.EXPERIENCE,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.DRAFT,
        created_by: CreatorType.AGENT,
        created_at: new Date(),
        user_approved: false,
        user_edited: false,
        data: { job_title: 'Developer', company_name: 'Company A' },
      };

      mockPrismaService.profileItemVersion.create.mockResolvedValue(newVersion);

      const result = await service.createListItem({
        userId: 'user123',
        sectionType: SectionType.EXPERIENCE,
        data: { job_title: 'Developer', company_name: 'Company A' },
        createdBy: CreatorType.AGENT,
      });

      expect(result.version).toBe(1);
      expect(result.status).toBe(ProfileItemStatus.DRAFT);
      expect(result.user_approved).toBe(false);
      expect(result.user_edited).toBe(false);
    });

    it('should throw BadRequestException for single-item section types', async () => {
      await expect(
        service.createListItem({
          userId: 'user123',
          sectionType: SectionType.ABOUT_ME as any,
          data: { name: 'John' },
          createdBy: CreatorType.USER,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('updateListItem', () => {
    it('should create new version and mark old as superseded when user updates', async () => {
      const existingVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'experience-uuid-1',
        section_type: SectionType.EXPERIENCE,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: { job_title: 'Developer', company_name: 'Company A' },
      };

      const newVersion = {
        ...existingVersion,
        id: 'v2',
        version: 2,
        parent_id: 'v1',
        data: { job_title: 'Senior Developer', company_name: 'Company A' },
      };

      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(
        existingVersion,
      );

      const mockUpdate = jest.fn().mockResolvedValue({
        ...existingVersion,
        status: ProfileItemStatus.SUPERSEDED,
      });

      mockPrismaService.$transaction.mockImplementation(async (callback) => {
        return callback({
          profileItemVersion: {
            create: jest.fn().mockResolvedValue(newVersion),
            update: mockUpdate,
          },
        });
      });

      const result = await service.updateListItem({
        canonicalId: 'experience-uuid-1',
        data: { job_title: 'Senior Developer', company_name: 'Company A' },
        createdBy: CreatorType.USER,
      });

      expect(result.version).toBe(2);
      expect(result.parent_id).toBe('v1');
      expect(mockUpdate).toHaveBeenCalledWith({
        where: { id: 'v1' },
        data: { status: ProfileItemStatus.SUPERSEDED },
      });
    });

    it('should create draft version when agent updates', async () => {
      const existingVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'experience-uuid-1',
        section_type: SectionType.EXPERIENCE,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: { job_title: 'Developer', company_name: 'Company A' },
      };

      const newVersion = {
        ...existingVersion,
        id: 'v2',
        version: 2,
        parent_id: 'v1',
        status: ProfileItemStatus.DRAFT,
        created_by: CreatorType.AGENT,
        user_approved: false,
        user_edited: false,
        data: {
          job_title: 'Developer',
          company_name: 'Company A',
          highlights: ['Led team', 'Shipped features'],
        },
      };

      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(
        existingVersion,
      );

      mockPrismaService.$transaction.mockImplementation(async (callback) => {
        return callback({
          profileItemVersion: {
            create: jest.fn().mockResolvedValue(newVersion),
            update: jest.fn(),
          },
        });
      });

      const result = await service.updateListItem({
        canonicalId: 'experience-uuid-1',
        data: {
          job_title: 'Developer',
          company_name: 'Company A',
          highlights: ['Led team', 'Shipped features'],
        },
        createdBy: CreatorType.AGENT,
      });

      expect(result.version).toBe(2);
      expect(result.status).toBe(ProfileItemStatus.DRAFT);
      expect(result.created_by).toBe(CreatorType.AGENT);
      expect(result.user_approved).toBe(false);
    });

    it('should throw NotFoundException if no active version exists', async () => {
      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(null);

      await expect(
        service.updateListItem({
          canonicalId: 'experience-uuid-999',
          data: { job_title: 'Developer' },
          createdBy: CreatorType.USER,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException for single-item section types', async () => {
      const existingVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'about_me-user123',
        section_type: SectionType.ABOUT_ME,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: { name: 'John' },
      };

      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(
        existingVersion,
      );

      await expect(
        service.updateListItem({
          canonicalId: 'about_me-user123',
          data: { name: 'Jane' },
          createdBy: CreatorType.USER,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('deleteListItem', () => {
    it('should mark all versions as ARCHIVED', async () => {
      const existingVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'experience-uuid-1',
        section_type: SectionType.EXPERIENCE,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: { job_title: 'Developer' },
      };

      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(
        existingVersion,
      );
      mockPrismaService.profileItemVersion.updateMany.mockResolvedValue({
        count: 2,
      });

      await service.deleteListItem('experience-uuid-1');

      expect(
        mockPrismaService.profileItemVersion.updateMany,
      ).toHaveBeenCalledWith({
        where: { canonical_id: 'experience-uuid-1' },
        data: { status: ProfileItemStatus.ARCHIVED },
      });
    });

    it('should throw NotFoundException if item does not exist', async () => {
      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(null);

      await expect(
        service.deleteListItem('experience-uuid-999'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException for single-item section types', async () => {
      const existingVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'about_me-user123',
        section_type: SectionType.ABOUT_ME,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: { name: 'John' },
      };

      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(
        existingVersion,
      );

      await expect(service.deleteListItem('about_me-user123')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('updateSingleItemSection', () => {
    it('should create first version when no existing version', async () => {
      const newVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'about_me-user123',
        section_type: SectionType.ABOUT_ME,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: { name: 'John', lastName: 'Doe' },
      };

      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(null);
      mockPrismaService.$transaction.mockImplementation(async (callback) => {
        return callback({
          profileItemVersion: {
            create: jest.fn().mockResolvedValue(newVersion),
            update: jest.fn(),
          },
        });
      });

      const result = await service.updateSingleItemSection({
        userId: 'user123',
        sectionType: SectionType.ABOUT_ME,
        data: { name: 'John', lastName: 'Doe' },
        createdBy: CreatorType.USER,
      });

      expect(result.version).toBe(1);
      expect(result.status).toBe(ProfileItemStatus.ACTIVE);
      expect(result.parent_id).toBeNull();
    });

    it('should create new version and mark old as superseded when user updates', async () => {
      const existingVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'about_me-user123',
        section_type: SectionType.ABOUT_ME,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: { name: 'John', lastName: 'Doe' },
      };

      const newVersion = {
        ...existingVersion,
        id: 'v2',
        version: 2,
        parent_id: 'v1',
        data: { name: 'John', lastName: 'Smith' },
      };

      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(
        existingVersion,
      );

      const mockUpdate = jest.fn().mockResolvedValue({
        ...existingVersion,
        status: ProfileItemStatus.SUPERSEDED,
      });

      mockPrismaService.$transaction.mockImplementation(async (callback) => {
        return callback({
          profileItemVersion: {
            create: jest.fn().mockResolvedValue(newVersion),
            update: mockUpdate,
          },
        });
      });

      const result = await service.updateSingleItemSection({
        userId: 'user123',
        sectionType: SectionType.ABOUT_ME,
        data: { name: 'John', lastName: 'Smith' },
        createdBy: CreatorType.USER,
      });

      expect(result.version).toBe(2);
      expect(result.parent_id).toBe('v1');
      expect(mockUpdate).toHaveBeenCalledWith({
        where: { id: 'v1' },
        data: { status: ProfileItemStatus.SUPERSEDED },
      });
    });

    it('should create draft version when agent updates', async () => {
      const existingVersion = {
        id: 'v1',
        auth0_user_id: 'user123',
        canonical_id: 'skills_summary-user123',
        section_type: SectionType.SKILLS_SUMMARY,
        version: 1,
        parent_id: null,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: { summary: 'Basic skills' },
      };

      const newVersion = {
        ...existingVersion,
        id: 'v2',
        version: 2,
        parent_id: 'v1',
        status: ProfileItemStatus.DRAFT,
        created_by: CreatorType.AGENT,
        user_approved: false,
        user_edited: false,
        data: { summary: 'Enhanced skills with AI suggestions' },
      };

      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(
        existingVersion,
      );

      mockPrismaService.$transaction.mockImplementation(async (callback) => {
        return callback({
          profileItemVersion: {
            create: jest.fn().mockResolvedValue(newVersion),
            update: jest.fn(),
          },
        });
      });

      const result = await service.updateSingleItemSection({
        userId: 'user123',
        sectionType: SectionType.SKILLS_SUMMARY,
        data: { summary: 'Enhanced skills with AI suggestions' },
        createdBy: CreatorType.AGENT,
      });

      expect(result.version).toBe(2);
      expect(result.status).toBe(ProfileItemStatus.DRAFT);
      expect(result.created_by).toBe(CreatorType.AGENT);
      expect(result.user_approved).toBe(false);
    });

    it('should throw BadRequestException for non-single-item section types', async () => {
      await expect(
        service.updateSingleItemSection({
          userId: 'user123',
          sectionType: SectionType.EXPERIENCE as any,
          data: { job_title: 'Developer' },
          createdBy: CreatorType.USER,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
