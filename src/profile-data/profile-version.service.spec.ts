import { Test, TestingModule } from '@nestjs/testing';
import { ProfileVersionService } from './profile-version.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { ProfileEmbeddingService } from './services/profile-embedding.service';
import { ProfileItemStatus, CreatorType, SectionType } from '@prisma/client';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import * as fc from 'fast-check';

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

  const mockEmbeddingService = {
    generateChunkedEmbeddingsAsync: jest.fn(),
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
        {
          provide: ProfileEmbeddingService,
          useValue: mockEmbeddingService,
        },
      ],
    }).compile();

    service = module.get<ProfileVersionService>(ProfileVersionService);
    prismaService = module.get<PrismaService>(PrismaService);

    // Reset mocks
    jest.clearAllMocks();

    // Setup default mock for generateChunkedEmbeddingsAsync to return resolved promise
    mockEmbeddingService.generateChunkedEmbeddingsAsync.mockResolvedValue(
      undefined,
    );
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

      const result = await service.getVersionHistory('user123', 'exp-1');

      expect(result).toHaveLength(2);
      expect(result[0].version).toBe(2);
      expect(result[1].version).toBe(1);
    });

    it('should throw NotFoundException if no versions found', async () => {
      mockPrismaService.profileItemVersion.findMany.mockResolvedValue([]);

      await expect(
        service.getVersionHistory('user123', 'exp-999'),
      ).rejects.toThrow(NotFoundException);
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
        userId: 'user123',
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
        userId: 'user123',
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
          userId: 'user123',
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
          userId: 'user123',
          canonicalId: 'about_me-user123',
          data: { name: 'Jane' },
          createdBy: CreatorType.USER,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('deleteListItem', () => {
    it('should mark all versions as ARCHIVED and delete their chunks in one transaction', async () => {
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
      const tx = {
        profileItemVersion: {
          updateMany: jest.fn().mockResolvedValue({ count: 2 }),
        },
        profileItemChunk: {
          deleteMany: jest.fn().mockResolvedValue({ count: 5 }),
        },
      };
      mockPrismaService.$transaction.mockImplementation(
        async (callback: (client: typeof tx) => unknown) => callback(tx),
      );

      await service.deleteListItem('user123', 'experience-uuid-1');

      expect(tx.profileItemVersion.updateMany).toHaveBeenCalledWith({
        where: { canonical_id: 'experience-uuid-1', auth0_user_id: 'user123' },
        data: { status: ProfileItemStatus.ARCHIVED },
      });
      expect(tx.profileItemChunk.deleteMany).toHaveBeenCalledWith({
        where: { canonical_id: 'experience-uuid-1', auth0_user_id: 'user123' },
      });
      // The archive comes first, so it waits for a chunk write in progress.
      expect(
        tx.profileItemVersion.updateMany.mock.invocationCallOrder[0],
      ).toBeLessThan(
        tx.profileItemChunk.deleteMany.mock.invocationCallOrder[0],
      );
      expect(
        mockPrismaService.profileItemVersion.updateMany,
      ).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if item does not exist', async () => {
      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(null);

      await expect(
        service.deleteListItem('user123', 'experience-uuid-999'),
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
        service.deleteListItem('user123', 'about_me-user123'),
      ).rejects.toThrow(BadRequestException);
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

  /**
   * Property-Based Tests
   * Using fast-check library with minimum 100 iterations per test
   */
  describe('Property 1: ACTIVE Items Trigger Embedding Generation', () => {
    /**
     * Property: When a profile operation creates or promotes an ACTIVE version,
     * the embedding service MUST be called to generate an embedding.
     *
     * Validates Requirements: 2.1, 2.2, 2.3, 2.4
     */

    const listSectionTypes = [
      SectionType.EXPERIENCE,
      SectionType.EDUCATION,
      SectionType.PROJECTS,
      SectionType.SKILLS,
      SectionType.CERTIFICATIONS,
      SectionType.AWARDS,
      SectionType.PUBLICATIONS,
      SectionType.VOLUNTEER_EXPERIENCE,
    ];

    const singleItemSectionTypes = [
      SectionType.ABOUT_ME,
      SectionType.SKILLS_SUMMARY,
    ];

    it('should trigger embedding generation when promoting draft to active', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            userId: fc.string({ minLength: 10, maxLength: 30 }),
            canonicalId: fc.uuid(),
            sectionType: fc.constantFrom(...listSectionTypes),
            data: fc.record({
              title: fc.string({ minLength: 1, maxLength: 100 }),
              description: fc.string({ minLength: 1, maxLength: 500 }),
            }),
            versionId: fc.uuid(),
          }),
          async ({ userId, canonicalId, sectionType, data, versionId }) => {
            // Setup: Create a draft version
            const draftVersion = {
              id: versionId,
              auth0_user_id: userId,
              canonical_id: canonicalId,
              section_type: sectionType,
              version: 1,
              parent_id: null,
              status: ProfileItemStatus.DRAFT,
              created_by: CreatorType.AGENT,
              created_at: new Date(),
              user_approved: false,
              user_edited: false,
              data,
            };

            const promotedVersion = {
              ...draftVersion,
              status: ProfileItemStatus.ACTIVE,
              user_approved: true,
            };

            mockPrismaService.profileItemVersion.findUnique.mockResolvedValue(
              draftVersion,
            );
            mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(
              null,
            );
            mockPrismaService.$transaction.mockImplementation(
              async (callback) => {
                return callback({
                  profileItemVersion: {
                    findFirst: jest.fn().mockResolvedValue(null),
                    update: jest.fn().mockResolvedValue(promotedVersion),
                    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
                  },
                });
              },
            );
            mockPrismaService.profileItemVersion.findMany.mockResolvedValue([]);

            // Execute: Promote draft to active
            await service.promoteDraftToActive({ versionId });

            // Wait for async embedding generation to be called
            await new Promise((resolve) => setTimeout(resolve, 10));

            // Verify: Embedding generation was triggered
            expect(
              mockEmbeddingService.generateChunkedEmbeddingsAsync,
            ).toHaveBeenCalledWith(versionId);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should trigger embedding generation when creating ACTIVE list item', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            userId: fc.string({ minLength: 10, maxLength: 30 }),
            sectionType: fc.constantFrom(...listSectionTypes),
            data: fc.record({
              title: fc.string({ minLength: 1, maxLength: 100 }),
              description: fc.string({ minLength: 1, maxLength: 500 }),
            }),
          }),
          async ({ userId, sectionType, data }) => {
            const newVersionId = fc.sample(fc.uuid(), 1)[0];
            const newVersion = {
              id: newVersionId,
              auth0_user_id: userId,
              canonical_id: `${sectionType.toLowerCase()}-${fc.sample(fc.uuid(), 1)[0]}`,
              section_type: sectionType,
              version: 1,
              parent_id: null,
              status: ProfileItemStatus.ACTIVE,
              created_by: CreatorType.USER,
              created_at: new Date(),
              user_approved: true,
              user_edited: true,
              data,
            };

            mockPrismaService.profileItemVersion.create.mockResolvedValue(
              newVersion,
            );

            // Execute: Create list item as USER (creates ACTIVE)
            await service.createListItem({
              userId,
              sectionType,
              data,
              createdBy: CreatorType.USER,
            });

            // Wait for async embedding generation to be called
            await new Promise((resolve) => setTimeout(resolve, 10));

            // Verify: Embedding generation was triggered
            expect(
              mockEmbeddingService.generateChunkedEmbeddingsAsync,
            ).toHaveBeenCalledWith(newVersionId);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should trigger embedding generation when updating ACTIVE list item', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            userId: fc.string({ minLength: 10, maxLength: 30 }),
            canonicalId: fc.uuid(),
            sectionType: fc.constantFrom(...listSectionTypes),
            data: fc.record({
              title: fc.string({ minLength: 1, maxLength: 100 }),
              description: fc.string({ minLength: 1, maxLength: 500 }),
            }),
          }),
          async ({ userId, canonicalId, sectionType, data }) => {
            const existingVersion = {
              id: fc.sample(fc.uuid(), 1)[0],
              auth0_user_id: userId,
              canonical_id: canonicalId,
              section_type: sectionType,
              version: 1,
              parent_id: null,
              status: ProfileItemStatus.ACTIVE,
              created_by: CreatorType.USER,
              created_at: new Date(),
              user_approved: true,
              user_edited: true,
              data: { title: 'Old Title' },
            };

            const newVersionId = fc.sample(fc.uuid(), 1)[0];
            const newVersion = {
              ...existingVersion,
              id: newVersionId,
              version: 2,
              parent_id: existingVersion.id,
              data,
            };

            mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(
              existingVersion,
            );
            mockPrismaService.$transaction.mockImplementation(
              async (callback) => {
                return callback({
                  profileItemVersion: {
                    update: jest.fn().mockResolvedValue({
                      ...existingVersion,
                      status: ProfileItemStatus.SUPERSEDED,
                    }),
                    create: jest.fn().mockResolvedValue(newVersion),
                  },
                });
              },
            );
            mockPrismaService.profileItemVersion.findMany.mockResolvedValue([]);

            // Execute: Update list item as USER (creates ACTIVE)
            await service.updateListItem({
              userId,
              canonicalId,
              data,
              createdBy: CreatorType.USER,
            });

            // Wait for async embedding generation to be called
            await new Promise((resolve) => setTimeout(resolve, 10));

            // Verify: Embedding generation was triggered
            expect(
              mockEmbeddingService.generateChunkedEmbeddingsAsync,
            ).toHaveBeenCalledWith(newVersionId);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should trigger embedding generation when updating ACTIVE single-item section', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            userId: fc.string({ minLength: 10, maxLength: 30 }),
            sectionType: fc.constantFrom(...singleItemSectionTypes),
            data: fc.record({
              content: fc.string({ minLength: 1, maxLength: 500 }),
            }),
          }),
          async ({ userId, sectionType, data }) => {
            const canonicalId = `${sectionType.toLowerCase()}-${userId}`;
            const existingVersion = {
              id: fc.sample(fc.uuid(), 1)[0],
              auth0_user_id: userId,
              canonical_id: canonicalId,
              section_type: sectionType,
              version: 1,
              parent_id: null,
              status: ProfileItemStatus.ACTIVE,
              created_by: CreatorType.USER,
              created_at: new Date(),
              user_approved: true,
              user_edited: true,
              data: { content: 'Old content' },
            };

            const newVersionId = fc.sample(fc.uuid(), 1)[0];
            const newVersion = {
              ...existingVersion,
              id: newVersionId,
              version: 2,
              parent_id: existingVersion.id,
              data,
            };

            mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(
              existingVersion,
            );
            mockPrismaService.$transaction.mockImplementation(
              async (callback) => {
                return callback({
                  profileItemVersion: {
                    update: jest.fn().mockResolvedValue({
                      ...existingVersion,
                      status: ProfileItemStatus.SUPERSEDED,
                    }),
                    create: jest.fn().mockResolvedValue(newVersion),
                  },
                });
              },
            );
            mockPrismaService.profileItemVersion.findMany.mockResolvedValue([]);

            // Execute: Update single-item section as USER (creates ACTIVE)
            await service.updateSingleItemSection({
              userId,
              sectionType,
              data,
              createdBy: CreatorType.USER,
            });

            // Wait for async embedding generation to be called
            await new Promise((resolve) => setTimeout(resolve, 10));

            // Verify: Embedding generation was triggered
            expect(
              mockEmbeddingService.generateChunkedEmbeddingsAsync,
            ).toHaveBeenCalledWith(newVersionId);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should NOT trigger embedding generation when creating DRAFT items', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            userId: fc.string({ minLength: 10, maxLength: 30 }),
            sectionType: fc.constantFrom(...listSectionTypes),
            data: fc.record({
              title: fc.string({ minLength: 1, maxLength: 100 }),
            }),
          }),
          async ({ userId, sectionType, data }) => {
            const newVersionId = fc.sample(fc.uuid(), 1)[0];
            const newVersion = {
              id: newVersionId,
              auth0_user_id: userId,
              canonical_id: `${sectionType.toLowerCase()}-${fc.sample(fc.uuid(), 1)[0]}`,
              section_type: sectionType,
              version: 1,
              parent_id: null,
              status: ProfileItemStatus.DRAFT,
              created_by: CreatorType.AGENT,
              created_at: new Date(),
              user_approved: false,
              user_edited: false,
              data,
            };

            mockPrismaService.profileItemVersion.create.mockResolvedValue(
              newVersion,
            );

            // Execute: Create list item as AGENT (creates DRAFT)
            await service.createListItem({
              userId,
              sectionType,
              data,
              createdBy: CreatorType.AGENT,
            });

            // Wait to ensure no async call happens
            await new Promise((resolve) => setTimeout(resolve, 10));

            // Verify: Embedding generation was NOT triggered
            expect(
              mockEmbeddingService.generateChunkedEmbeddingsAsync,
            ).not.toHaveBeenCalled();
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe('chunked embeddings after a write', () => {
    const baseVersion = {
      auth0_user_id: 'user-1',
      canonical_id: 'experience-1',
      section_type: SectionType.EXPERIENCE,
      parent_id: null,
      created_by: CreatorType.USER,
      created_at: new Date('2026-01-01T00:00:00Z'),
      user_approved: true,
      user_edited: true,
      data: { job_title: 'Developer' },
    };

    /** A transaction whose create returns `created`. */
    const transactionCreating = (created: object) => {
      mockPrismaService.$transaction.mockImplementation(
        async (callback: (tx: unknown) => unknown) =>
          callback({
            profileItemVersion: {
              update: jest.fn().mockResolvedValue({}),
              create: jest.fn().mockResolvedValue(created),
            },
          }),
      );
    };

    beforeEach(() => {
      mockPrismaService.profileItemVersion.findMany.mockResolvedValue([]);
    });

    it('writes the chunks of the ACTIVE version a revert creates', async () => {
      const target = {
        ...baseVersion,
        id: 'v1',
        version: 1,
        status: ProfileItemStatus.SUPERSEDED,
      };
      const current = {
        ...baseVersion,
        id: 'v2',
        version: 2,
        status: ProfileItemStatus.ACTIVE,
      };
      const reverted = {
        ...baseVersion,
        id: 'v3',
        version: 3,
        parent_id: 'v1',
        status: ProfileItemStatus.ACTIVE,
      };
      mockPrismaService.profileItemVersion.findUnique.mockResolvedValue(target);
      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(current);
      transactionCreating(reverted);

      const result = await service.revertToVersion({
        canonicalId: 'experience-1',
        versionId: 'v1',
      });

      expect(result.id).toBe('v3');
      expect(
        mockEmbeddingService.generateChunkedEmbeddingsAsync,
      ).toHaveBeenCalledTimes(1);
      expect(
        mockEmbeddingService.generateChunkedEmbeddingsAsync,
      ).toHaveBeenCalledWith('v3');
    });

    it('writes nothing for the DRAFT an agent update of a list item creates', async () => {
      const current = {
        ...baseVersion,
        id: 'v1',
        version: 1,
        status: ProfileItemStatus.ACTIVE,
      };
      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(current);
      transactionCreating({
        ...baseVersion,
        id: 'v2',
        version: 2,
        status: ProfileItemStatus.DRAFT,
        created_by: CreatorType.AGENT,
      });

      await service.updateListItem({
        userId: 'user-1',
        canonicalId: 'experience-1',
        data: { job_title: 'Senior Developer' },
        createdBy: CreatorType.AGENT,
      });

      expect(
        mockEmbeddingService.generateChunkedEmbeddingsAsync,
      ).not.toHaveBeenCalled();
    });

    it('writes nothing for the DRAFT an agent update of a single-item section creates', async () => {
      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue(null);
      transactionCreating({
        ...baseVersion,
        id: 'v1',
        canonical_id: 'about_me-user-1',
        section_type: SectionType.ABOUT_ME,
        version: 1,
        status: ProfileItemStatus.DRAFT,
        created_by: CreatorType.AGENT,
      });

      await service.updateSingleItemSection({
        userId: 'user-1',
        sectionType: SectionType.ABOUT_ME,
        data: { description: 'I build things.' },
        createdBy: CreatorType.AGENT,
      });

      expect(
        mockEmbeddingService.generateChunkedEmbeddingsAsync,
      ).not.toHaveBeenCalled();
    });

    it('still returns the created item when the chunk write rejects', async () => {
      mockEmbeddingService.generateChunkedEmbeddingsAsync.mockRejectedValue(
        new Error('Bedrock unavailable'),
      );
      mockPrismaService.profileItemVersion.create.mockResolvedValue({
        ...baseVersion,
        id: 'v1',
        version: 1,
        status: ProfileItemStatus.ACTIVE,
      });

      const result = await service.createListItem({
        userId: 'user-1',
        sectionType: SectionType.EXPERIENCE,
        data: { job_title: 'Developer' },
        createdBy: CreatorType.USER,
      });
      // Let the rejected promise settle into its catch.
      await new Promise((resolve) => setImmediate(resolve));

      expect(result.id).toBe('v1');
      expect(result.status).toBe(ProfileItemStatus.ACTIVE);
      expect(mockLoggerService.error).toHaveBeenCalledWith(
        'Embedding generation failed for version v1',
        expect.any(String),
      );
    });
  });

  describe('metadata validation on writes', () => {
    const storedVersion = (data: unknown) => ({
      id: 'v1',
      auth0_user_id: 'user123',
      canonical_id: 'experience-1',
      section_type: SectionType.EXPERIENCE,
      version: 1,
      parent_id: null,
      status: ProfileItemStatus.DRAFT,
      created_by: CreatorType.USER,
      created_at: new Date(),
      user_approved: false,
      user_edited: false,
      data,
    });

    it('saves a legacy item whose skills are a string', async () => {
      mockPrismaService.profileItemVersion.create.mockImplementation(
        (args: { data: { data: unknown } }) =>
          Promise.resolve(storedVersion(args.data.data)),
      );

      await service.createListItem({
        userId: 'user123',
        sectionType: SectionType.EXPERIENCE,
        data: {
          job_title: 'Developer',
          metadata: { skills: 'Python, Go', technologies: [' AWS ', 3, {}] },
        },
        createdBy: CreatorType.USER,
      });

      const stored = mockPrismaService.profileItemVersion.create.mock
        .calls[0][0] as { data: { data: Record<string, unknown> } };
      expect(stored.data.data.metadata).toEqual({
        skills: ['Python', 'Go'],
        technologies: ['AWS', '3'],
      });
    });

    it('rejects a list item whose evidence skills are not an array', async () => {
      await expect(
        service.createListItem({
          userId: 'user123',
          sectionType: SectionType.EXPERIENCE,
          data: {
            job_title: 'Developer',
            highlights: ['Led a team'],
            metadata: { evidence: [{ highlight: 0, skills: 'Python' }] },
          },
          createdBy: CreatorType.USER,
        }),
      ).rejects.toThrow(
        new BadRequestException(
          'Invalid metadata. metadata.evidence.0.skills: Expected array, received string',
        ),
      );
      expect(
        mockPrismaService.profileItemVersion.create,
      ).not.toHaveBeenCalled();
    });

    it('stores normalized metadata and keeps legacy keys', async () => {
      mockPrismaService.profileItemVersion.create.mockImplementation(
        (args: { data: { data: unknown } }) =>
          Promise.resolve(storedVersion(args.data.data)),
      );

      await service.createDraftVersion({
        userId: 'user123',
        sectionType: SectionType.EXPERIENCE,
        data: {
          job_title: 'Developer',
          highlights: ['Cut deploy time by 60%'],
          metadata: {
            '0': { key: 'technologies', value: ['Docker', 'docker'] },
            team_size: '5',
            languages: [{ English: 'C2' }],
            evidence: [
              { highlight: 0, skills: ['DevOps'], metric: '60%' },
              { highlight: 4, skills: ['AWS'] },
            ],
          },
        },
        createdBy: CreatorType.AGENT,
      });

      const stored = mockPrismaService.profileItemVersion.create.mock
        .calls[0][0] as { data: { data: Record<string, unknown> } };
      expect(stored.data.data.metadata).toEqual({
        technologies: ['Docker'],
        team_size: '5',
        languages: [{ English: 'C2' }],
        evidence: [{ highlight: 0, skills: ['DevOps'], metric: '60%' }],
      });
    });

    it('rejects About Me details over the length cap', async () => {
      await expect(
        service.updateSingleItemSection({
          userId: 'user123',
          sectionType: 'ABOUT_ME',
          data: {
            name: 'Ada',
            metadata: {
              details: [{ key: 'Notice period', value: 'x'.repeat(201) }],
            },
          },
          createdBy: CreatorType.USER,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrismaService.$transaction).not.toHaveBeenCalled();
    });

    it("validates a draft edit against the draft's section", async () => {
      mockPrismaService.profileItemVersion.findUnique.mockResolvedValue({
        ...storedVersion({}),
        section_type: SectionType.ABOUT_ME,
      });

      await expect(
        service.updateDraftData('v1', {
          metadata: { details: [{ key: 'Notice period', value: 30 }] },
        }),
      ).rejects.toThrow(/metadata\.details\.0\.value/);
      expect(
        mockPrismaService.profileItemVersion.update,
      ).not.toHaveBeenCalled();
    });

    it('rejects an active list item edit with a bad evidence index', async () => {
      mockPrismaService.profileItemVersion.findFirst.mockResolvedValue({
        ...storedVersion({}),
        status: ProfileItemStatus.ACTIVE,
      });

      await expect(
        service.updateListItem({
          userId: 'user123',
          canonicalId: 'experience-1',
          data: {
            highlights: ['Led a team'],
            metadata: { evidence: [{ highlight: 'first', skills: [] }] },
          },
          createdBy: CreatorType.USER,
        }),
      ).rejects.toThrow(/metadata\.evidence\.0\.highlight/);
      expect(mockPrismaService.$transaction).not.toHaveBeenCalled();
    });
  });

  describe("another user's item reads as missing", () => {
    const OWNER = 'auth0|owner';
    const INTRUDER = 'auth0|intruder';
    const CANONICAL_ID = 'experience-owned';

    const row = <T extends { id: string }>(fields: T) => ({
      auth0_user_id: OWNER,
      canonical_id: CANONICAL_ID,
      section_type: SectionType.EXPERIENCE,
      parent_id: null,
      created_by: CreatorType.USER,
      created_at: new Date('2026-01-01T00:00:00Z'),
      user_approved: true,
      user_edited: true,
      data: { job_title: 'Developer' },
      ...fields,
    });
    const active = row({
      id: 'v1',
      version: 1,
      status: ProfileItemStatus.ACTIVE,
    });
    const draft = row({
      id: 'v2',
      version: 2,
      parent_id: 'v1',
      status: ProfileItemStatus.DRAFT,
      created_by: CreatorType.AGENT,
      user_approved: false,
      user_edited: false,
      data: { job_title: 'Senior Developer' },
    });
    const rows = [active, draft];

    /** The stored rows that equal every plain value of a Prisma `where`; operators are ignored. */
    const matching = ({ where }: { where: Record<string, unknown> }) =>
      rows.filter((stored) =>
        Object.entries(where).every(
          ([key, value]) =>
            (typeof value === 'object' && value !== null) ||
            (stored as Record<string, unknown>)[key] === value,
        ),
      );
    const firstMatch = (args: { where: Record<string, unknown> }) =>
      Promise.resolve(matching(args)[0] ?? null);
    const created = ({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({
        id: 'v-new',
        created_at: new Date('2026-01-02T00:00:00Z'),
        ...data,
      });

    const tx = {
      profileItemVersion: {
        findFirst: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
        updateMany: jest.fn(),
        deleteMany: jest.fn(),
      },
      profileItemChunk: { deleteMany: jest.fn() },
    };

    beforeEach(() => {
      const versions = mockPrismaService.profileItemVersion;
      versions.findFirst.mockImplementation(firstMatch);
      versions.findUnique.mockImplementation(firstMatch);
      versions.findMany.mockImplementation((args) =>
        Promise.resolve(matching(args)),
      );
      versions.create.mockImplementation(created);
      versions.delete.mockResolvedValue({});

      tx.profileItemVersion.findFirst.mockImplementation(firstMatch);
      tx.profileItemVersion.update.mockImplementation(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: Record<string, unknown>;
        }) =>
          Promise.resolve({
            ...rows.find((stored) => stored.id === where.id),
            ...data,
          }),
      );
      tx.profileItemVersion.create.mockImplementation(created);
      tx.profileItemVersion.updateMany.mockResolvedValue({ count: 2 });
      tx.profileItemVersion.deleteMany.mockResolvedValue({ count: 0 });
      tx.profileItemChunk.deleteMany.mockResolvedValue({ count: 0 });
      mockPrismaService.$transaction.mockImplementation(
        async (callback: (client: typeof tx) => unknown) => callback(tx),
      );
    });

    afterEach(() => {
      Object.values(mockPrismaService.profileItemVersion).forEach((mock) =>
        mock.mockReset(),
      );
      mockPrismaService.$transaction.mockReset();
    });

    describe('getVersionHistory', () => {
      it('is a 404 for another user', async () => {
        await expect(
          service.getVersionHistory(INTRUDER, CANONICAL_ID),
        ).rejects.toThrow(NotFoundException);
      });

      it("returns the owner's versions", async () => {
        const versions = await service.getVersionHistory(OWNER, CANONICAL_ID);

        expect(versions.map((version) => version.id)).toEqual(['v1', 'v2']);
      });
    });

    describe('getVersionById', () => {
      it('is null for another user', async () => {
        await expect(
          service.getVersionById(INTRUDER, 'v2'),
        ).resolves.toBeNull();
      });

      it("returns the owner's version", async () => {
        const version = await service.getVersionById(OWNER, 'v2');

        expect(version?.id).toBe('v2');
      });
    });

    describe('updateListItem', () => {
      it('is a 404 for another user and writes nothing', async () => {
        await expect(
          service.updateListItem({
            userId: INTRUDER,
            canonicalId: CANONICAL_ID,
            data: { job_title: 'Hijacked' },
            createdBy: CreatorType.USER,
          }),
        ).rejects.toThrow(NotFoundException);
        expect(mockPrismaService.$transaction).not.toHaveBeenCalled();
      });

      it("creates the owner's next active version", async () => {
        const result = await service.updateListItem({
          userId: OWNER,
          canonicalId: CANONICAL_ID,
          data: { job_title: 'Lead Developer' },
          createdBy: CreatorType.USER,
        });

        expect(result).toMatchObject({
          auth0_user_id: OWNER,
          canonical_id: CANONICAL_ID,
          version: 2,
          parent_id: 'v1',
          status: ProfileItemStatus.ACTIVE,
        });
      });
    });

    describe('deleteListItem', () => {
      it('is a 404 for another user and archives nothing', async () => {
        await expect(
          service.deleteListItem(INTRUDER, CANONICAL_ID),
        ).rejects.toThrow(NotFoundException);
        expect(mockPrismaService.$transaction).not.toHaveBeenCalled();
      });

      it("archives the owner's versions", async () => {
        await service.deleteListItem(OWNER, CANONICAL_ID);

        expect(tx.profileItemVersion.updateMany).toHaveBeenCalledWith({
          where: { canonical_id: CANONICAL_ID, auth0_user_id: OWNER },
          data: { status: ProfileItemStatus.ARCHIVED },
        });
      });
    });

    describe('resolveConflict', () => {
      it("is a 404 for another user's draft", async () => {
        await expect(
          service.resolveConflict({
            userId: INTRUDER,
            canonicalId: CANONICAL_ID,
            chosenVersionId: 'v2',
          }),
        ).rejects.toThrow(NotFoundException);
        expect(mockPrismaService.$transaction).not.toHaveBeenCalled();
      });

      it("promotes the owner's chosen draft", async () => {
        const result = await service.resolveConflict({
          userId: OWNER,
          canonicalId: CANONICAL_ID,
          chosenVersionId: 'v2',
        });

        expect(result).toMatchObject({
          id: 'v2',
          status: ProfileItemStatus.ACTIVE,
        });
      });
    });

    describe('createDraftVersion with a canonical id', () => {
      it("starts a new item for another user's id and keeps the owner's draft", async () => {
        const result = await service.createDraftVersion({
          userId: INTRUDER,
          sectionType: SectionType.EXPERIENCE,
          data: { job_title: 'Hijacked' },
          createdBy: CreatorType.AGENT,
          canonicalId: CANONICAL_ID,
        });

        expect(result.auth0_user_id).toBe(INTRUDER);
        expect(result.canonical_id).not.toBe(CANONICAL_ID);
        expect(result.version).toBe(1);
        expect(result.parent_id).toBeNull();
        expect(
          mockPrismaService.profileItemVersion.delete,
        ).not.toHaveBeenCalled();
      });

      it("replaces the owner's draft on the owner's item", async () => {
        const result = await service.createDraftVersion({
          userId: OWNER,
          sectionType: SectionType.EXPERIENCE,
          data: { job_title: 'Principal Developer' },
          createdBy: CreatorType.AGENT,
          canonicalId: CANONICAL_ID,
        });

        expect(result).toMatchObject({
          canonical_id: CANONICAL_ID,
          version: 2,
          parent_id: 'v1',
          status: ProfileItemStatus.DRAFT,
        });
        expect(
          mockPrismaService.profileItemVersion.delete,
        ).toHaveBeenCalledWith({ where: { id: 'v2' } });
      });
    });
  });
});
