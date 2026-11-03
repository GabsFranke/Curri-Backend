import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  SetTemplateStylesDtoSchema,
  SetTemplateStylesDto,
} from './dto/set-template-styles.dto';

export class SetTemplateStylesTool extends BaseTemplateDesignerTool {
  constructor(
    templatesService: TemplatesService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
    private readonly queue?: CvOperationQueueService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'set_template_styles',
      description:
        'Use this tool to assign one or more styles to a template. Requires the template ID and an array of style names. Providing an empty array or omitting the style_names will clear all styles from the template.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: SetTemplateStylesDtoSchema,
    });
  }

  protected async executeOperation(args: SetTemplateStylesDto): Promise<{
    styles: unknown;
    message: string;
  }> {
    const write = () =>
      this.templatesService.setTemplateStyles(
        args.template_id,
        this.auth0UserId,
        args.style_names || [],
      );
    // The same per-template queue as the /templates/ files, so this write
    // cannot race a variables.json write from the same step
    const styles = this.queue
      ? await this.queue.queueOperation(
          `template:${args.template_id}`,
          'set_template_styles',
          write,
        )
      : await write();
    return {
      styles: styles,
      message: `Successfully set styles for template "${args.template_id}".`,
    };
  }
}
