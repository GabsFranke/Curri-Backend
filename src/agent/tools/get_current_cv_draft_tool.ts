import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../cv/cv.service'; // Adjust path as needed

// The actual CvPreviewContentSchema from '../schemas/cv-preview-content.schema'
// is used by the agent service for validation, so this placeholder is not needed here.

export class GetCurrentCvDraftTool extends DynamicStructuredTool {
  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_current_cv_draft',
      description:
        'Fetches the current draft of the CV being worked on, identified by a `cvId`. The draft is returned as a complete JSON object adhering to the `cvPreviewContent` schema. Use this tool when you need to access the existing content of a CV before making refinements or if the user asks about the current state of their CV. You MUST provide the `cvId` of the CV to fetch.',
      schema: z.object({
        cvId: z
          .string()
          .uuid()
          .describe('The unique identifier (UUID) of the CV draft to fetch.'),
      }),
      func: async ({ cvId }: { cvId: string }) => {
        try {
          const cvPreviewContent = await this.cvService.getCvPreviewContent(
            this.auth0UserId,
            cvId,
          );
          if (cvPreviewContent === null || cvPreviewContent === undefined) {
            // Return a default empty structure if no content is found
            // This should align with the full cvPreviewContent schema with empty/default values
            // For now, returning a simple object. Replace with the actual empty schema.
            return JSON.stringify({
              personal_details: {},
              summary: '',
              experience: [],
              education: [],
              projects: [],
              skills: { categorized: [] },
              certifications: [],
              awards: [],
              publications: [],
              volunteer_experience: [],
              languages: [],
              references: {},
              custom_sections: [],
            });
          }
          return JSON.stringify(cvPreviewContent);
        } catch (error) {
          console.error('Error in get_current_cv_draft_tool:', error);
          return 'Error: Could not retrieve CV draft.';
        }
      },
    });
  }
}
