import { Test, TestingModule } from '@nestjs/testing';
import { ProfileVersionController } from './profile-version.controller';
import { ProfileVersionService } from './profile-version.service';
import { LoggerService } from '../logger/logger.service';
import { SectionType, ProfileItemStatus, CreatorType } from '@prisma/client';
import {
  UnauthorizedException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';

describe('ProfileVersionController', () => {
  let controller: ProfileVersionController;
  let service: ProfileVersionService;

  const mockProfileVersionService = {
    getActiveProfile: jest.fn(),
    getProfileWithDrafts: jest.fn(),
    getVersionHistory: jest.fn(),
    getConflicts: jest.fn(),
    createDraftVersion: jest.fn(),
    updateSingleItemSection: jest.fn(),
    createListItem: jest.fn(),
    deleteDraft: jest.fn(),
    promoteDraftToActive: jest.fn(),
    revertToVersion: jest.fn(),
    resolveConflict: jest.fn(),
    getVersionById: jest.fn(),
    updateDraftData: jest.fn(),
    updateListItem: jest.fn(),
    deleteListItem: jest.fn(),
  };

  const mockLoggerService = {
    setPath: jest.fn(),
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  };

  const mockAuthenticatedRequest = {
    user: {
      auth0_user_id: 'auth0|123456',
      email: 'test@example.com',
    },
  } as any;

  const mockProfileItemVersion = {
    id: 'version-123',
    auth0_user_id: 'auth0|123456',
    canonical_id: 'experience-abc',
    section_type: SectionType.EXPERIENCE,
    version: 1,
    parent_id: null,
    status: ProfileItemStatus.ACTIVE,
    created_by: CreatorType.USER,
    created_at: new Date('2024-01-01'),
    user_approved: true,
    user_edited: false,
    data: {
      job_title: 'Senior Developer',
      company_name: 'Acme Corp',
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProfileVersionController],
      providers: [
        {
          provide: ProfileVersionService,
          useValue: mockProfileVersionService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
      ],
    }).compile();

    controller = module.get<ProfileVersionController>(ProfileVersionController);
    service = module.get<ProfileVersionService>(ProfileVersionService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('getProfileSection', () => {
    it('should return active profile items when includeDrafts is false', async () => {
      const mockItems = [mockProfileItemVersion];
      mockProfileVersionService.getActiveProfile.mockResolvedValue(mockItems);

      const result = await controller.getProfileSection(
        'EXPERIENCE',
        false,
        mockAuthenticatedRequest,
      );

      // Controller transforms the response
      const expectedResult = mockItems.map((item) => {
        const { data, ...versionMetadata } = item;
        return {
          version: versionMetadata,
          data: data,
          hasDrafts: false,
          hasConflicts: false,
        };
      });

      expect(result).toEqual(expectedResult);
      expect(mockProfileVersionService.getActiveProfile).toHaveBeenCalledWith(
        'auth0|123456',
        SectionType.EXPERIENCE,
      );
    });

    it('should return profile with drafts when includeDrafts is true', async () => {
      const mockResponse = {
        active: [mockProfileItemVersion],
        drafts: [],
      };
      mockProfileVersionService.getProfileWithDrafts.mockResolvedValue(
        mockResponse,
      );

      const result = await controller.getProfileSection(
        'EXPERIENCE',
        true,
        mockAuthenticatedRequest,
      );

      // Controller transforms the response
      const transformItem = (item: any) => {
        const { data, ...versionMetadata } = item;
        return {
          version: versionMetadata,
          data: data,
          hasDrafts: false,
          hasConflicts: false,
        };
      };

      const expectedResult = {
        active: mockResponse.active.map(transformItem),
        drafts: mockResponse.drafts.map(transformItem),
      };

      expect(result).toEqual(expectedResult);
      expect(
        mockProfileVersionService.getProfileWithDrafts,
      ).toHaveBeenCalledWith('auth0|123456', SectionType.EXPERIENCE);
    });

    it('should throw UnauthorizedException when user is not authenticated', async () => {
      const requestWithoutUser = { user: null } as any;

      await expect(
        controller.getProfileSection('EXPERIENCE', false, requestWithoutUser),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should throw BadRequestException for invalid section type', async () => {
      await expect(
        controller.getProfileSection(
          'INVALID_SECTION',
          false,
          mockAuthenticatedRequest,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('getVersionHistory', () => {
    it('should return version history for a canonical item', async () => {
      const mockVersions = [mockProfileItemVersion];
      mockProfileVersionService.getVersionHistory.mockResolvedValue(
        mockVersions,
      );

      const result = await controller.getVersionHistory(
        'experience-abc',
        mockAuthenticatedRequest,
      );

      expect(result).toHaveProperty('canonical_id', 'experience-abc');
      expect(result).toHaveProperty('versions', mockVersions);
      expect(result).toHaveProperty('current');
      expect(mockProfileVersionService.getVersionHistory).toHaveBeenCalledWith(
        'auth0|123456',
        'experience-abc',
      );
    });

    it("is a 404 for another user's item", async () => {
      mockProfileVersionService.getVersionHistory.mockRejectedValueOnce(
        new NotFoundException(),
      );

      await expect(
        controller.getVersionHistory(
          'experience-other',
          mockAuthenticatedRequest,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('getConflicts', () => {
    it('should return conflicts for all sections', async () => {
      const mockConflicts = [
        {
          canonical_id: 'experience-abc',
          section_type: SectionType.EXPERIENCE,
          active_version: mockProfileItemVersion,
          draft_versions: [],
        },
      ];
      mockProfileVersionService.getConflicts.mockResolvedValue(mockConflicts);

      const result = await controller.getConflicts(
        undefined,
        mockAuthenticatedRequest,
      );

      expect(result).toHaveLength(1);
      expect(result[0]).toHaveProperty('canonical_id', 'experience-abc');
      expect(result[0]).toHaveProperty('section_type', SectionType.EXPERIENCE);
      expect(mockProfileVersionService.getConflicts).toHaveBeenCalledWith(
        'auth0|123456',
        undefined,
      );
    });

    it('should return conflicts filtered by section type', async () => {
      const mockConflicts: any[] = [];
      mockProfileVersionService.getConflicts.mockResolvedValue(mockConflicts);

      const result = await controller.getConflicts(
        'EXPERIENCE',
        mockAuthenticatedRequest,
      );

      expect(result).toEqual(mockConflicts);
      expect(mockProfileVersionService.getConflicts).toHaveBeenCalledWith(
        'auth0|123456',
        SectionType.EXPERIENCE,
      );
    });
  });

  describe('createItem', () => {
    it('should create a list item for list sections', async () => {
      const createItemDto = {
        sectionType: SectionType.EXPERIENCE,
        data: { job_title: 'Developer' },
      };
      mockProfileVersionService.createListItem.mockResolvedValue(
        mockProfileItemVersion,
      );

      const result = await controller.createItem(
        'EXPERIENCE',
        createItemDto,
        mockAuthenticatedRequest,
      );

      expect(result).toHaveProperty('version');
      expect(result).toHaveProperty('data');
      expect(mockProfileVersionService.createListItem).toHaveBeenCalledWith({
        userId: 'auth0|123456',
        sectionType: 'EXPERIENCE',
        data: createItemDto.data,
        createdBy: 'USER',
      });
    });

    it('should update single item section for single-item sections', async () => {
      const createItemDto = {
        sectionType: SectionType.ABOUT_ME,
        data: { summary: 'My summary' },
      };
      mockProfileVersionService.updateSingleItemSection.mockResolvedValue(
        mockProfileItemVersion,
      );

      const result = await controller.createItem(
        'ABOUT_ME',
        createItemDto,
        mockAuthenticatedRequest,
      );

      expect(result).toHaveProperty('version');
      expect(result).toHaveProperty('data');
      expect(
        mockProfileVersionService.updateSingleItemSection,
      ).toHaveBeenCalledWith({
        userId: 'auth0|123456',
        sectionType: 'ABOUT_ME',
        data: createItemDto.data,
        createdBy: 'USER',
      });
    });

    it('should throw BadRequestException when section types do not match', async () => {
      const createItemDto = {
        sectionType: SectionType.EDUCATION,
        data: {},
      };

      await expect(
        controller.createItem(
          'EXPERIENCE',
          createItemDto,
          mockAuthenticatedRequest,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('createDraft', () => {
    it('should create a draft version', async () => {
      const createDraftDto = {
        sectionType: SectionType.EXPERIENCE,
        data: { job_title: 'Developer' },
        createdBy: CreatorType.AGENT,
        canonicalId: 'experience-abc',
      };
      mockProfileVersionService.createDraftVersion.mockResolvedValue(
        mockProfileItemVersion,
      );

      const result = await controller.createDraft(
        'EXPERIENCE',
        createDraftDto,
        mockAuthenticatedRequest,
      );

      expect(result).toHaveProperty('version');
      expect(result).toHaveProperty('data');
      expect(mockProfileVersionService.createDraftVersion).toHaveBeenCalledWith(
        {
          userId: 'auth0|123456',
          sectionType: SectionType.EXPERIENCE,
          data: createDraftDto.data,
          createdBy: CreatorType.AGENT,
          canonicalId: 'experience-abc',
        },
      );
    });
  });

  describe('deleteDraft', () => {
    it('should delete a draft version', async () => {
      mockProfileVersionService.getVersionById.mockResolvedValue(
        mockProfileItemVersion,
      );
      mockProfileVersionService.deleteDraft.mockResolvedValue(undefined);

      const result = await controller.deleteDraft(
        'version-123',
        mockAuthenticatedRequest,
      );

      expect(result).toEqual({ message: 'Draft deleted successfully' });
      expect(mockProfileVersionService.getVersionById).toHaveBeenCalledWith(
        'auth0|123456',
        'version-123',
      );
      expect(mockProfileVersionService.deleteDraft).toHaveBeenCalledWith(
        'version-123',
      );
    });

    it("is a 404 for another user's version", async () => {
      mockProfileVersionService.getVersionById.mockResolvedValueOnce(null);

      await expect(
        controller.deleteDraft('version-other', mockAuthenticatedRequest),
      ).rejects.toThrow(NotFoundException);
      expect(mockProfileVersionService.deleteDraft).not.toHaveBeenCalled();
    });
  });

  describe('promoteDraft', () => {
    it('should promote a draft to active', async () => {
      mockProfileVersionService.getVersionById.mockResolvedValue(
        mockProfileItemVersion,
      );
      mockProfileVersionService.promoteDraftToActive.mockResolvedValue(
        mockProfileItemVersion,
      );

      const result = await controller.promoteDraft(
        'version-123',
        { userEdited: false },
        mockAuthenticatedRequest,
      );

      expect(result).toHaveProperty('version');
      expect(result).toHaveProperty('data');
      expect(
        mockProfileVersionService.promoteDraftToActive,
      ).toHaveBeenCalledWith({
        versionId: 'version-123',
        userEdited: false,
      });
    });

    it("is a 404 for another user's version", async () => {
      mockProfileVersionService.getVersionById.mockResolvedValueOnce(null);

      await expect(
        controller.promoteDraft(
          'version-other',
          { userEdited: false },
          mockAuthenticatedRequest,
        ),
      ).rejects.toThrow(NotFoundException);
      expect(
        mockProfileVersionService.promoteDraftToActive,
      ).not.toHaveBeenCalled();
    });
  });

  describe('revertToVersion', () => {
    it('should revert to a previous version', async () => {
      mockProfileVersionService.getVersionById.mockResolvedValue(
        mockProfileItemVersion,
      );
      mockProfileVersionService.revertToVersion.mockResolvedValue(
        mockProfileItemVersion,
      );

      const result = await controller.revertToVersion(
        'version-123',
        mockAuthenticatedRequest,
      );

      expect(result).toHaveProperty('version');
      expect(result).toHaveProperty('data');
      expect(mockProfileVersionService.revertToVersion).toHaveBeenCalledWith({
        canonicalId: 'experience-abc',
        versionId: 'version-123',
      });
    });

    it("is a 404 for another user's version", async () => {
      mockProfileVersionService.getVersionById.mockResolvedValueOnce(null);

      await expect(
        controller.revertToVersion('version-other', mockAuthenticatedRequest),
      ).rejects.toThrow(NotFoundException);
      expect(mockProfileVersionService.revertToVersion).not.toHaveBeenCalled();
    });
  });

  describe('resolveConflict', () => {
    it('should resolve a conflict by choosing a version', async () => {
      mockProfileVersionService.getVersionHistory.mockResolvedValue([
        mockProfileItemVersion,
      ]);
      mockProfileVersionService.resolveConflict.mockResolvedValue(
        mockProfileItemVersion,
      );

      const result = await controller.resolveConflict(
        'experience-abc',
        { chosenVersionId: 'version-123' },
        mockAuthenticatedRequest,
      );

      expect(result).toHaveProperty('version');
      expect(result).toHaveProperty('data');
      expect(mockProfileVersionService.getVersionHistory).toHaveBeenCalledWith(
        'auth0|123456',
        'experience-abc',
      );
      expect(mockProfileVersionService.resolveConflict).toHaveBeenCalledWith({
        userId: 'auth0|123456',
        canonicalId: 'experience-abc',
        chosenVersionId: 'version-123',
      });
    });

    it("is a 404 for another user's item", async () => {
      mockProfileVersionService.getVersionHistory.mockRejectedValueOnce(
        new NotFoundException(),
      );

      await expect(
        controller.resolveConflict(
          'experience-other',
          { chosenVersionId: 'version-other' },
          mockAuthenticatedRequest,
        ),
      ).rejects.toThrow(NotFoundException);
      expect(mockProfileVersionService.resolveConflict).not.toHaveBeenCalled();
    });
  });

  describe('updateDraft', () => {
    it("updates the caller's draft", async () => {
      const draft = {
        ...mockProfileItemVersion,
        status: ProfileItemStatus.DRAFT,
      };
      mockProfileVersionService.getVersionById.mockResolvedValueOnce(draft);
      mockProfileVersionService.updateDraftData.mockResolvedValueOnce(draft);

      await controller.updateDraft(
        'version-123',
        { data: { job_title: 'Lead' } },
        mockAuthenticatedRequest,
      );

      expect(mockProfileVersionService.getVersionById).toHaveBeenCalledWith(
        'auth0|123456',
        'version-123',
      );
      expect(mockProfileVersionService.updateDraftData).toHaveBeenCalledWith(
        'version-123',
        { job_title: 'Lead' },
        undefined,
      );
    });

    it("is a 404 for another user's version", async () => {
      mockProfileVersionService.getVersionById.mockResolvedValueOnce(null);

      await expect(
        controller.updateDraft(
          'version-other',
          { data: { job_title: 'Hijacked' } },
          mockAuthenticatedRequest,
        ),
      ).rejects.toThrow(NotFoundException);
      expect(mockProfileVersionService.updateDraftData).not.toHaveBeenCalled();
    });
  });

  describe('updateActiveItem', () => {
    it("passes the caller's id with the canonical id", async () => {
      mockProfileVersionService.updateListItem.mockResolvedValueOnce(
        mockProfileItemVersion,
      );

      await controller.updateActiveItem(
        'EXPERIENCE',
        'experience-abc',
        { data: { job_title: 'Lead' } },
        mockAuthenticatedRequest,
      );

      expect(mockProfileVersionService.updateListItem).toHaveBeenCalledWith({
        userId: 'auth0|123456',
        canonicalId: 'experience-abc',
        data: { job_title: 'Lead' },
        createdBy: CreatorType.USER,
      });
    });

    it("is a 404 for another user's item", async () => {
      mockProfileVersionService.updateListItem.mockRejectedValueOnce(
        new NotFoundException(),
      );

      await expect(
        controller.updateActiveItem(
          'EXPERIENCE',
          'experience-other',
          { data: { job_title: 'Hijacked' } },
          mockAuthenticatedRequest,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('deleteItem', () => {
    it("passes the caller's id with the canonical id", async () => {
      mockProfileVersionService.deleteListItem.mockResolvedValueOnce(undefined);

      await controller.deleteItem(
        'EXPERIENCE',
        'experience-abc',
        mockAuthenticatedRequest,
      );

      expect(mockProfileVersionService.deleteListItem).toHaveBeenCalledWith(
        'auth0|123456',
        'experience-abc',
      );
    });

    it("is a 404 for another user's item", async () => {
      mockProfileVersionService.deleteListItem.mockRejectedValueOnce(
        new NotFoundException(),
      );

      await expect(
        controller.deleteItem(
          'EXPERIENCE',
          'experience-other',
          mockAuthenticatedRequest,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('bulk draft actions', () => {
    it("reports another user's version as not found on promote", async () => {
      mockProfileVersionService.getVersionById
        .mockResolvedValueOnce({
          ...mockProfileItemVersion,
          status: ProfileItemStatus.DRAFT,
        })
        .mockResolvedValueOnce(null);
      mockProfileVersionService.promoteDraftToActive.mockResolvedValueOnce(
        mockProfileItemVersion,
      );

      const result = await controller.bulkPromoteDrafts(
        { versionIds: ['version-123', 'version-other'] },
        mockAuthenticatedRequest,
      );

      expect(result.results).toHaveLength(1);
      expect(result.errors).toEqual([
        { versionId: 'version-other', error: 'Version not found' },
      ]);
      expect(
        mockProfileVersionService.promoteDraftToActive,
      ).toHaveBeenCalledTimes(1);
      expect(mockProfileVersionService.getVersionById).toHaveBeenCalledWith(
        'auth0|123456',
        'version-other',
      );
    });

    it("reports another user's version as not found on delete", async () => {
      mockProfileVersionService.getVersionById
        .mockResolvedValueOnce({
          ...mockProfileItemVersion,
          status: ProfileItemStatus.DRAFT,
        })
        .mockResolvedValueOnce(null);
      mockProfileVersionService.deleteDraft.mockResolvedValueOnce(undefined);

      const result = await controller.bulkDeleteDrafts(
        { versionIds: ['version-123', 'version-other'] },
        mockAuthenticatedRequest,
      );

      expect(result.successCount).toBe(1);
      expect(result.errors).toEqual([
        { versionId: 'version-other', error: 'Version not found' },
      ]);
      expect(mockProfileVersionService.deleteDraft).toHaveBeenCalledTimes(1);
      expect(mockProfileVersionService.deleteDraft).toHaveBeenCalledWith(
        'version-123',
      );
    });
  });
});
