import { Test, TestingModule } from '@nestjs/testing';
import { AddSkillCategoryTool } from './add-category.tool';
import { CvService } from '../../../../cv/cv.service';
import { ThumbnailDebounceService } from '../../../../cv/thumbnail-debounce.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

describe('AddSkillCategoryTool', () => {
  let tool: AddSkillCategoryTool;
  let cvService: jest.Mocked<CvService>;
  let cvOperationQueue: jest.Mocked<CvOperationQueueService>;
  let thumbnailDebounceService: jest.Mocked<ThumbnailDebounceService>;

  const mockAuthUserId = 'auth0|test-user-123';
  const mockCvId = '550e8400-e29b-41d4-a716-446655440000'; // Valid UUID format

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        {
          provide: CvService,
          useValue: {
            getCvPreviewContent: jest.fn(),
            patchCvContent: jest.fn(),
            cvExists: jest.fn().mockResolvedValue(true), // Mock CV exists check
          },
        },
        {
          provide: CvOperationQueueService,
          useValue: {
            queueOperation: jest.fn((cvId, operationId, operation) =>
              operation(),
            ),
          },
        },
        {
          provide: ThumbnailDebounceService,
          useValue: {
            scheduleCvThumbnailGeneration: jest.fn(),
          },
        },
      ],
    }).compile();

    cvService = module.get(CvService);
    cvOperationQueue = module.get(CvOperationQueueService);
    thumbnailDebounceService = module.get(ThumbnailDebounceService);

    tool = new AddSkillCategoryTool(
      cvService,
      mockAuthUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    );
  });

  describe('duplicate detection', () => {
    it('should prevent adding a skill category with duplicate name', async () => {
      // Arrange: CV already has a "Backend Development" category
      const existingSkills = {
        categorized: [
          {
            id: 'existing-category-id',
            category_name: 'Backend Development',
            skill_list: ['Python', 'Django'],
          },
        ],
        summary_text: 'Experienced developer',
      };

      cvService.getCvPreviewContent.mockResolvedValue({
        success: true,
        data: {
          skills: existingSkills,
        },
      });

      // Act: Try to add another "Backend Development" category
      const result = await tool.invoke({
        cvId: mockCvId,
        skill_category: {
          category_name: 'Backend Development',
          skill_list: ['Node.js', 'Express'],
        },
        user_facing_msg: 'Adding backend skills',
      });

      // Assert: Should return duplicate detection message
      const parsedResult = JSON.parse(result);
      expect(parsedResult.duplicate_detected).toBe(true);
      expect(parsedResult.summary).toContain('already exists');
      expect(parsedResult.existing_category_id).toBe('existing-category-id');
      expect(parsedResult.suggestion).toContain('update_skill_category');

      // Should NOT call patchCvContent
      expect(cvService.patchCvContent).not.toHaveBeenCalled();
    });

    it('should allow adding a skill category with unique name', async () => {
      // Arrange: CV has "Backend Development" but not "Frontend Development"
      const existingSkills = {
        categorized: [
          {
            id: 'existing-category-id',
            category_name: 'Backend Development',
            skill_list: ['Python', 'Django'],
          },
        ],
        summary_text: 'Experienced developer',
      };

      cvService.getCvPreviewContent.mockResolvedValue({
        success: true,
        data: {
          skills: existingSkills,
        },
      });

      cvService.patchCvContent.mockResolvedValue({
        success: true,
        data: {
          id: mockCvId,
          auth0_user_id: mockAuthUserId,
          cv_name: 'Test CV',
          chat_session_id: null,
          status: 'DRAFT',
          template_id: 'template-123',
          job_description: null,
          job_title: null,
          company_name: null,
          job_post_url: null,
          preview_content: {
            skills: {
              categorized: [
                ...existingSkills.categorized,
                {
                  id: 'new-category-id',
                  category_name: 'Frontend Development',
                  skill_list: ['React', 'TypeScript'],
                },
              ],
              summary_text: 'Experienced developer',
            },
          },
          pdf_storage_location_key: null,
          is_favorite: false,
          style_overrides: {},
          section_visibility: {},
          section_metadata: {},
          error_message: null,
          created_at: new Date(),
          updated_at: new Date(),
          version: null,
          notes: null,
          thumbnail_storage_location_key: null,
          tags: [],
          last_downloaded_at: null,
          application_count: 0,
        } as any,
      });

      // Act: Add a new unique category
      const result = await tool.invoke({
        cvId: mockCvId,
        skill_category: {
          category_name: 'Frontend Development',
          skill_list: ['React', 'TypeScript'],
        },
        user_facing_msg: 'Adding frontend skills',
      });

      // Assert: Should successfully add the category
      const parsedResult = JSON.parse(result);
      expect(parsedResult.duplicate_detected).toBeUndefined();
      expect(parsedResult.summary).toContain('Successfully added');

      // Should call patchCvContent
      expect(cvService.patchCvContent).toHaveBeenCalledWith(
        mockAuthUserId,
        mockCvId,
        expect.objectContaining({
          preview_content: expect.objectContaining({
            skills: expect.objectContaining({
              categorized: expect.arrayContaining([
                expect.objectContaining({
                  category_name: 'Frontend Development',
                }),
              ]),
            }),
          }),
        }),
      );
    });

    it('should handle CV with no existing skills', async () => {
      // Arrange: CV has no skills section yet
      cvService.getCvPreviewContent.mockResolvedValue({
        success: true,
        data: {},
      });

      cvService.patchCvContent.mockResolvedValue({
        success: true,
        data: {
          id: mockCvId,
          auth0_user_id: mockAuthUserId,
          cv_name: 'Test CV',
          chat_session_id: null,
          status: 'DRAFT',
          template_id: 'template-123',
          job_description: null,
          job_title: null,
          company_name: null,
          job_post_url: null,
          preview_content: {
            skills: {
              categorized: [
                {
                  id: 'new-category-id',
                  category_name: 'Backend Development',
                  skill_list: ['Python', 'Django'],
                },
              ],
            },
          },
          pdf_storage_location_key: null,
          is_favorite: false,
          style_overrides: {},
          section_visibility: {},
          section_metadata: {},
          error_message: null,
          created_at: new Date(),
          updated_at: new Date(),
          version: null,
          notes: null,
          thumbnail_storage_location_key: null,
          tags: [],
          last_downloaded_at: null,
          application_count: 0,
        } as any,
      });

      // Act: Add first skill category
      const result = await tool.invoke({
        cvId: mockCvId,
        skill_category: {
          category_name: 'Backend Development',
          skill_list: ['Python', 'Django'],
        },
        user_facing_msg: 'Adding backend skills',
      });

      // Assert: Should successfully add the category
      const parsedResult = JSON.parse(result);
      expect(parsedResult.duplicate_detected).toBeUndefined();
      expect(parsedResult.summary).toContain('Successfully added');
      expect(cvService.patchCvContent).toHaveBeenCalled();
    });

    it('should be case-sensitive when checking for duplicates', async () => {
      // Arrange: CV has "Backend Development"
      const existingSkills = {
        categorized: [
          {
            id: 'existing-category-id',
            category_name: 'Backend Development',
            skill_list: ['Python', 'Django'],
          },
        ],
      };

      cvService.getCvPreviewContent.mockResolvedValue({
        success: true,
        data: {
          skills: existingSkills,
        },
      });

      cvService.patchCvContent.mockResolvedValue({
        success: true,
        data: {
          id: mockCvId,
          auth0_user_id: mockAuthUserId,
          cv_name: 'Test CV',
          chat_session_id: null,
          status: 'DRAFT',
          template_id: 'template-123',
          job_description: null,
          job_title: null,
          company_name: null,
          job_post_url: null,
          preview_content: {
            skills: {
              categorized: [
                ...existingSkills.categorized,
                {
                  id: 'new-category-id',
                  category_name: 'backend development',
                  skill_list: ['Node.js'],
                },
              ],
            },
          },
          pdf_storage_location_key: null,
          is_favorite: false,
          style_overrides: {},
          section_visibility: {},
          section_metadata: {},
          error_message: null,
          created_at: new Date(),
          updated_at: new Date(),
          version: null,
          notes: null,
          thumbnail_storage_location_key: null,
          tags: [],
          last_downloaded_at: null,
          application_count: 0,
        } as any,
      });

      // Act: Try to add "backend development" (lowercase)
      const result = await tool.invoke({
        cvId: mockCvId,
        skill_category: {
          category_name: 'backend development',
          skill_list: ['Node.js'],
        },
        user_facing_msg: 'Adding backend skills',
      });

      // Assert: Should allow it (case-sensitive)
      const parsedResult = JSON.parse(result);
      expect(parsedResult.duplicate_detected).toBeUndefined();
      expect(cvService.patchCvContent).toHaveBeenCalled();
    });
  });

  describe('UPDATE_CV_SECTION ui action', () => {
    it('carries the CV updated_at the write produced, so the editor can refresh its revision', async () => {
      const updatedAt = new Date('2026-10-29T12:34:56.789Z');
      cvService.getCvPreviewContent.mockResolvedValue({
        success: true,
        data: {},
      });
      cvService.patchCvContent.mockResolvedValue({
        success: true,
        data: {
          id: mockCvId,
          preview_content: { skills: { categorized: [] } },
          updated_at: updatedAt,
        } as any,
      });
      const emitUiAction = jest.fn();

      await tool.invoke(
        {
          cvId: mockCvId,
          skill_category: {
            category_name: 'Backend Development',
            skill_list: ['Python'],
          },
          user_facing_msg: 'Adding backend skills',
        },
        { configurable: { emitUiAction } },
      );

      expect(emitUiAction).toHaveBeenCalledTimes(1);
      expect(emitUiAction.mock.calls[0][0]).toMatchObject({
        type: 'UPDATE_CV_SECTION',
        payload: {
          cvId: mockCvId,
          section: 'skills',
          content: { categorized: [] },
          updated_at: '2026-10-29T12:34:56.789Z',
        },
      });
    });
  });
});
