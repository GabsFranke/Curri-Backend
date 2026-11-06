import { TemplatesService } from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  GetTopStylesDtoSchema,
  GetTopStylesDto,
} from './dto/get-top-styles.dto';

export class GetTopStylesTool extends BaseTemplateDesignerTool {
  constructor(templatesService: TemplatesService, auth0UserId: string) {
    super(templatesService, auth0UserId, {
      name: 'get_top_styles',
      description:
        'Use this tool to get the top N most recommended template styles. Returns an array of the top style objects sorted by recommendation order (sort_order). This is more token-efficient than list_all_styles.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: GetTopStylesDtoSchema,
    });
  }

  protected async executeOperation(args: GetTopStylesDto): Promise<{
    styles: unknown[];
    message: string;
  }> {
    const styles = await this.templatesService.getTopStyles(args.limit);
    return {
      styles: styles,
      message: `Retrieved top ${styles.length} recommended styles.`,
    };
  }
}
