import { TemplatesService } from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { TemplatePreviewService } from '../../../cv/template-preview.service';
import {
  GenerateTemplatePreviewDtoSchema,
  GenerateTemplatePreviewDto,
} from './dto';

export class GenerateTemplatePreviewTool extends BaseTemplateDesignerTool {
  constructor(
    templatesService: TemplatesService,
    auth0UserId: string,
    private readonly templatePreviewService: TemplatePreviewService,
  ) {
    super(templatesService, auth0UserId, {
      name: 'generate_template_preview',
      description:
        "Use this tool to generate a base64 encoded image of the template preview for internal verification and self-assessment. This is not for user display but for your own use to confirm the template's visual integrity.",
      schema: GenerateTemplatePreviewDtoSchema,
    });
  }

  protected async executeOperation(
    args: GenerateTemplatePreviewDto,
  ): Promise<string> {
    // Generate the preview using the service
    const base64Image =
      await this.templatePreviewService.generateTemplatePreviewById(
        args.template_id,
      );

    return JSON.stringify({
      template_id: args.template_id,
      preview_image: `data:image/png;base64,${base64Image}`,
      message: 'Successfully generated template preview.',
    });
  }
}
