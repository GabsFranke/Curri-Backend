import { Test, TestingModule } from '@nestjs/testing';
import { AddNewExperienceDataTool } from './add-new-experience-data.tool';
import { UpdateExperienceDataTool } from './update-experience-data.tool';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { CreatorType, ProfileItemStatus, SectionType } from '@prisma/client';

describe('Experience Tools', () => {
  let addNewTool: AddNewExperienceDataTool;
  let updateTool: UpdateExperienceDataTool;
  let mockProfileVersionService: jest.Mocked<ProfileVersionService>;

  const mockUserId = 'test-user-123';

  beforeEach(async () => {
    // Create mock service
    mockProfileVersionService = {
      getProfileWithDrafts: jest.fn(),
      createDraftVersion: jest.fn(),
      hasItem: jest.fn().mockResolvedValue(true),
      getSectionType: jest.fn(),
    } as any;

    // Create tool instances
    addNewTool = new AddNewExperienceDataTool(
      mockProfileVersionService,
      mockUserId,
    );
    updateTool = new UpdateExperienceDataTool(
      mockProfileVersionService,
      mockUserId,
    );
  });

  describe('AddNewExperienceDataTool', () => {
    it('should create new draft when no duplicate exists', async () => {
      const newItem = {
        company_name: 'Acme Corp',
        job_title: 'Software Engineer',
        start_date: '2020-01-01',
        highlights: ['Built features'],
      };

      mockProfileVersionService.getProfileWithDrafts.mockResolvedValue({
        active: [],
        drafts: [],
      });

      mockProfileVersionService.createDraftVersion.mockResolvedValue({
        id: 'version-1',
        canonical_id: 'experience-123',
        version: 1,
        status: ProfileItemStatus.DRAFT,
        created_by: CreatorType.AGENT,
        data: newItem,
        auth0_user_id: mockUserId,
        section_type: SectionType.EXPERIENCE,
        parent_id: null,
        created_at: new Date(),
        user_approved: false,
        user_edited: false,
      });

      const result = await addNewTool.invoke({ newItems: [newItem] });
      const parsed = JSON.parse(result);

      expect(parsed.summary).toContain('Created 1 new experience draft');
      expect(parsed.uiAction.type).toBe('PROFILE_ITEMS_STAGED');
      expect(parsed.uiAction.payload.section).toBe('experience');
      expect(parsed.uiAction.payload.created).toHaveLength(1);
      expect(mockProfileVersionService.createDraftVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: mockUserId,
          sectionType: SectionType.EXPERIENCE,
          data: newItem,
          createdBy: CreatorType.AGENT,
        }),
      );
    });

    it('should enhance existing item when duplicate found', async () => {
      const existingItem = {
        id: 'version-1',
        canonical_id: 'experience-123',
        version: 1,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        auth0_user_id: mockUserId,
        section_type: SectionType.EXPERIENCE,
        parent_id: null,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: {
          company_name: 'Acme Corp',
          job_title: 'Software Engineer',
          start_date: '2020-01-01',
          highlights: ['Built features'],
        },
      };

      const newItem = {
        company_name: 'Acme Corp',
        job_title: 'Software Engineer',
        start_date: '2020-01-01',
        highlights: ['Led team', 'Improved performance'],
      };

      mockProfileVersionService.getProfileWithDrafts.mockResolvedValue({
        active: [existingItem],
        drafts: [],
      });

      mockProfileVersionService.createDraftVersion.mockResolvedValue({
        id: 'version-2',
        canonical_id: 'experience-123',
        version: 2,
        status: ProfileItemStatus.DRAFT,
        created_by: CreatorType.AGENT,
        data: {
          ...newItem,
          highlights: ['Built features', 'Led team', 'Improved performance'],
        },
        auth0_user_id: mockUserId,
        section_type: SectionType.EXPERIENCE,
        parent_id: 'version-1',
        created_at: new Date(),
        user_approved: false,
        user_edited: false,
      });

      const result = await addNewTool.invoke({ newItems: [newItem] });
      const parsed = JSON.parse(result);

      expect(parsed.summary).toContain('enhanced 1 existing item');
      expect(parsed.uiAction.payload.enhanced).toHaveLength(1);
      expect(mockProfileVersionService.createDraftVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          canonicalId: 'experience-123',
          createdBy: CreatorType.AGENT,
        }),
      );
    });

    it('should deduplicate highlights when merging', async () => {
      const existingItem = {
        id: 'version-1',
        canonical_id: 'experience-123',
        version: 1,
        status: ProfileItemStatus.ACTIVE,
        created_by: CreatorType.USER,
        auth0_user_id: mockUserId,
        section_type: SectionType.EXPERIENCE,
        parent_id: null,
        created_at: new Date(),
        user_approved: true,
        user_edited: true,
        data: {
          company_name: 'Acme Corp',
          job_title: 'Software Engineer',
          highlights: ['Built features', 'Led team'],
        },
      };

      const newItem = {
        company_name: 'Acme Corp',
        job_title: 'Software Engineer',
        highlights: ['Led team', 'Improved performance'], // 'Led team' is duplicate
      };

      mockProfileVersionService.getProfileWithDrafts.mockResolvedValue({
        active: [existingItem],
        drafts: [],
      });

      mockProfileVersionService.createDraftVersion.mockImplementation(
        async (options) => {
          // Verify merged data has deduplicated highlights
          const mergedHighlights = (options.data as any)?.highlights;
          expect(mergedHighlights).toEqual([
            'Built features',
            'Led team',
            'Improved performance',
          ]);

          return {
            id: 'version-2',
            canonical_id: 'experience-123',
            version: 2,
            status: ProfileItemStatus.DRAFT,
            created_by: CreatorType.AGENT,
            data: options.data,
            auth0_user_id: mockUserId,
            section_type: SectionType.EXPERIENCE,
            parent_id: 'version-1',
            created_at: new Date(),
            user_approved: false,
            user_edited: false,
          };
        },
      );

      await addNewTool.invoke({ newItems: [newItem] });
    });
  });

  describe('UpdateExperienceDataTool', () => {
    it('should create draft version for update', async () => {
      const updatedItem = {
        id: 'experience-123', // canonical_id
        company_name: 'Acme Corp',
        job_title: 'Senior Software Engineer', // Updated title
        start_date: '2020-01-01',
        highlights: ['Built features', 'Led team'],
      };

      // Mock getProfileWithDrafts for getExistingData call
      mockProfileVersionService.getProfileWithDrafts.mockResolvedValue({
        active: [
          {
            id: 'version-1',
            canonical_id: 'experience-123',
            version: 1,
            status: ProfileItemStatus.ACTIVE,
            created_by: CreatorType.USER,
            auth0_user_id: mockUserId,
            section_type: SectionType.EXPERIENCE,
            parent_id: null,
            created_at: new Date(),
            user_approved: true,
            user_edited: true,
            data: {
              company_name: 'Acme Corp',
              job_title: 'Software Engineer',
              start_date: '2020-01-01',
            },
          },
        ],
        drafts: [],
      });

      mockProfileVersionService.createDraftVersion.mockResolvedValue({
        id: 'version-2',
        canonical_id: 'experience-123',
        version: 2,
        status: ProfileItemStatus.DRAFT,
        created_by: CreatorType.AGENT,
        data: updatedItem,
        auth0_user_id: mockUserId,
        section_type: SectionType.EXPERIENCE,
        parent_id: 'version-1',
        created_at: new Date(),
        user_approved: false,
        user_edited: false,
      });

      const result = await updateTool.invoke({ updatedItems: [updatedItem] });
      const parsed = JSON.parse(result);

      expect(parsed.summary).toContain('Updated 1 experience item');
      expect(parsed.uiAction.type).toBe('PROFILE_ITEMS_STAGED');
      expect(parsed.uiAction.payload.updated).toHaveLength(1);
      expect(mockProfileVersionService.createDraftVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: mockUserId,
          sectionType: SectionType.EXPERIENCE,
          canonicalId: 'experience-123',
          createdBy: CreatorType.AGENT,
        }),
      );
    });

    // Note: Schema validation ensures items without ID are rejected before reaching the tool logic

    it('should return a tool error and write nothing when no item has the id', async () => {
      mockProfileVersionService.hasItem.mockImplementation(
        async (_userId, _section, canonicalId) =>
          canonicalId === 'experience-123',
      );

      const result = await updateTool.invoke({
        updatedItems: [
          { id: 'experience-123', company_name: 'Acme', job_title: 'Lead' },
          {
            id: 'experience-unknown',
            company_name: 'Acme',
            job_title: 'Ghost',
          },
        ],
      });
      const parsed = JSON.parse(result);

      expect(parsed.error).toBe('ToolExecutionFailed');
      expect(parsed.message).toContain('No item with id experience-unknown');
      expect(parsed.message).not.toContain('experience-123');
      expect(mockProfileVersionService.hasItem).toHaveBeenCalledWith(
        mockUserId,
        SectionType.EXPERIENCE,
        'experience-unknown',
      );
      expect(
        mockProfileVersionService.createDraftVersion,
      ).not.toHaveBeenCalled();
    });

    it('should say how many evidence entries were dropped for a bad highlight index', async () => {
      mockProfileVersionService.getProfileWithDrafts.mockResolvedValue({
        active: [],
        drafts: [],
      });
      mockProfileVersionService.createDraftVersion.mockImplementation(
        async (options) =>
          ({
            id: 'version-2',
            canonical_id: 'experience-123',
            version: 2,
            data: options.data,
          }) as any,
      );

      const result = await updateTool.invoke({
        updatedItems: [
          {
            id: 'experience-123',
            company_name: 'Acme',
            job_title: 'Engineer',
            highlights: ['Built features'],
            metadata: {
              evidence: [
                { highlight: 0, skills: ['Go'] },
                { highlight: 4, skills: ['Rust'] },
              ],
            },
          },
        ],
      });
      const parsed = JSON.parse(result);

      expect(parsed.summary).toContain('Updated 1 experience item');
      expect(parsed.summary).toContain('1 evidence entry was dropped');
    });

    it('should handle errors gracefully', async () => {
      const updatedItem = {
        id: 'experience-123',
        company_name: 'Acme Corp',
        job_title: 'Senior Software Engineer',
      };

      // Mock getProfileWithDrafts for getExistingData call
      mockProfileVersionService.getProfileWithDrafts.mockResolvedValue({
        active: [],
        drafts: [],
      });

      mockProfileVersionService.createDraftVersion.mockRejectedValue(
        new Error('Database error'),
      );

      const result = await updateTool.invoke({ updatedItems: [updatedItem] });
      const parsed = JSON.parse(result);

      expect(parsed.summary).toContain('skipped 1 item');
      expect(parsed.uiAction.payload.skipped).toHaveLength(1);
    });
  });
});
