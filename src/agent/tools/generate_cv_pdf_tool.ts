import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { LoggerService } from 'src/logger/logger.service';
import { CvService } from 'src/cv/cv.service';
import { getErrorMessage } from 'src/common/utils/error.utils';

export class GenerateCvPdfTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'generate_cv_pdf',
      description:
        'After a CV draft has been successfully saved or updated, use this tool to generate the final PDF document for the CV. You MUST provide the `cvId` of the CV for which to generate the PDF. This tool will return a download URL for the generated PDF. If it returns that the template has a photo spot, tell the user to add a photo by clicking the photo on the page or on their Profile page, since Curri cannot upload one.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: z.object({
        cvId: z
          .string()
          .describe(
            'The unique identifier (UUID) of the CV for which to generate the PDF. This must be a valid UUID string.',
          ),
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. ' +
              'Include specific context to help users understand the action. ' +
              'Example: "Generating PDF for your Software Engineer CV"',
          ),
      }),
      func: async ({
        cvId,
        user_facing_msg,
      }: {
        cvId: string;
        user_facing_msg?: string;
      }) => {
        const userFacingMsg = user_facing_msg;

        this.logger.log(`Tool 'generate_cv_pdf' called for cvId: ${cvId}`);
        try {
          const result = await this.cvService.generateAndStorePdf(
            this.auth0UserId,
            cvId,
          );

          if (!result.success) {
            // result.error is an HttpException, re-throw it to be handled by higher-level error handlers
            // or to be caught by this tool's own catch block if it's not an HttpException (though it should be)
            this.logger.warn(
              `Service error in generate_cv_pdf_tool for cvId ${cvId}: ${result.error.message} \n ${result.error.stack}`,
            );
            // For a Langchain tool, we typically return an error message string.
            // If the error is an HttpException, its message is usually user-friendly.
            // If not, getErrorMessage will provide a fallback.
            const serviceErrorMessage = getErrorMessage(
              result.error,
              `Service error while generating PDF for CV ID ${cvId}`,
            );
            return JSON.stringify({
              error: serviceErrorMessage,
              user_facing_msg: userFacingMsg,
            });
          }

          return JSON.stringify({
            success: true,
            downloadUrl: result.data.downloadUrl,
            message: `Successfully generated PDF. Download here: ${result.data.downloadUrl}`,
            user_facing_msg: userFacingMsg,
          });
        } catch (error) {
          // Catch unexpected errors during the tool's own execution or re-thrown HttpExceptions if not handled by an agent's framework
          const contextMessage = `Unexpected error in PDF generation tool for cvId ${cvId}`;
          const errorMessage = getErrorMessage(error, contextMessage);

          this.logger.error(
            `${errorMessage} \n ${
              error instanceof Error ? error.stack : undefined
            }`,
          );
          // Return a user-friendly error message for the agent
          return JSON.stringify({
            error: errorMessage,
            user_facing_msg: userFacingMsg,
          });
        }
      },
    });
    this.logger.setContext(GenerateCvPdfTool.name);
  }
}
