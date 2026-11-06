import { TemplatesService } from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import { ListAllStylesDtoSchema } from './dto/list-all-styles.dto';

export class ListAllStylesTool extends BaseTemplateDesignerTool {
  constructor(templatesService: TemplatesService, auth0UserId: string) {
    super(templatesService, auth0UserId, {
      name: 'list_all_styles',
      description:
        'Use this tool to get a list of all available template styles. Returns an array of style objects, each containing id, name, and description.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: ListAllStylesDtoSchema,
    });
  }

  protected async executeOperation(): Promise<{
    styles: unknown[];
    message: string;
  }> {
    const styles = await this.templatesService.getTemplateStyles();
    return {
      styles: styles,
      message: `Found ${styles.length} available styles.`,
    };
  }
}
