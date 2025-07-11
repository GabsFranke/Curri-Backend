import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service'; // Adjust path as necessary
import { getErrorMessage } from '../../../../common/utils/error.utils'; // Added import
import { LoggerService } from 'src/logger/logger.service';

export class GenerateCvPdfTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'generate_cv_pdf',
      description:
        'After a CV draft has been successfully saved or updated, use this tool to generate the final PDF document for the CV. You MUST provide the `cvId` of the CV for which to generate the PDF. This tool will return a download URL for the generated PDF.',
      schema: z.object({
        cvId: z
          .string()
          .describe(
            'The unique identifier (UUID) of the CV for which to generate the PDF. This must be a valid UUID string.',
          ),
      }),
      func: async ({ cvId }: { cvId: string }) => {
        this.logger.log(
          `Tool 'generate_cv_pdf' called for cvId: ${cvId} by user: ${this.auth0UserId}`,
        );
        try {
          const result = await this.cvService.generateAndStorePdf(
            this.auth0UserId,
            cvId,
          );

          if (!result.success) {
            // result.error is an HttpException, re-throw it to be handled by higher-level error handlers
            // or to be caught by this tool's own catch block if it's not an HttpException (though it should be)
            this.logger.warn(
              `Service error in generate_cv_pdf_tool for cvId ${cvId}, user ${this.auth0UserId}: ${result.error.message} \n ${result.error.stack}`,
            );
            // For a Langchain tool, we typically return an error message string.
            // If the error is an HttpException, its message is usually user-friendly.
            // If not, getErrorMessage will provide a fallback.
            const serviceErrorMessage = getErrorMessage(
              result.error,
              `Service error while generating PDF for CV ID ${cvId}`,
            );
            return `Error: ${serviceErrorMessage}`;
          }

          return `Successfully generated PDF. Download here: ${result.data.downloadUrl}`;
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
          return `Error: ${errorMessage}`;
        }
      },
    });
    this.logger.setContext(GenerateCvPdfTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
