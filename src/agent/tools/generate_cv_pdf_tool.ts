import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../cv/cv.service'; // Adjust path as necessary
import { Logger } from '@nestjs/common';

export class GenerateCvPdfTool extends DynamicStructuredTool {
  private readonly logger = new Logger(GenerateCvPdfTool.name);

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
          return `Successfully generated PDF. Download here: ${result.downloadUrl}`;
        } catch (error) {
          let errorMessage = 'Failed to generate PDF.';
          if (error instanceof Error) {
            errorMessage = `Failed to generate PDF for cvId ${cvId}: ${error.message}`;
          } else if (typeof error === 'string') {
            errorMessage = `Failed to generate PDF for cvId ${cvId}: ${error}`;
          }
          this.logger.error(
            `Error in generate_cv_pdf_tool for user ${this.auth0UserId}, cvId ${cvId}: ${errorMessage}`,
            error instanceof Error ? error.stack : error,
          );
          return `Error: ${errorMessage}`;
        }
      },
    });
  }
}
