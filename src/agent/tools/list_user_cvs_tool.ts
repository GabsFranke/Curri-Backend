import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../cv/cv.service'; // Adjust path as needed

export class ListUserCvsTool extends DynamicStructuredTool {
  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'list_user_cvs',
      description:
        "Lists key details of the user's existing CVs, such as their names or titles, and last updated dates. Use this tool ONLY when the user wants to edit or refine an existing CV, but it's unclear WHICH specific CV they are referring to, and a clear `cvId` was not provided in the initial context. After listing the CVs, you should ask the user to specify which one they want to work on. This tool takes no input parameters from you.",
      schema: z.object({}), // No input parameters from the LLM
      func: async () => {
        try {
          const cvIdentifiers = await this.cvService.listUserCvIdentifiers(
            this.auth0UserId,
          );
          if (!cvIdentifiers || cvIdentifiers.length === 0) {
            return JSON.stringify([]); // Return empty array string if no CVs
          }
          // The service already returns the desired structure: { cvId: string, cvName: string | null, lastUpdated: Date }[]
          // We just need to stringify it.
          return JSON.stringify(cvIdentifiers);
        } catch (error) {
          console.error('Error in list_user_cvs_tool:', error);
          return 'Error: Could not retrieve the list of your CVs.';
        }
      },
    });
  }
}
