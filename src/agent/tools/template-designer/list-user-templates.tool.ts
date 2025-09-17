import { z } from 'zod';
import { TemplatesService } from '../../../cv/templates.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';

export class ListUserTemplatesTool extends BaseTemplateDesignerTool {
  constructor(templatesService: TemplatesService, auth0UserId: string) {
    super(templatesService, auth0UserId, {
      name: 'list_user_templates',
      description: 'Use this tool to list all of your own templates.',
      schema: z.object({}),
    });
  }

  protected async executeOperation(): Promise<string> {
    const templates = await this.templatesService.getTemplatesForUser(
      this.auth0UserId,
      1,
      100, // Assuming a max of 100 templates for now
      false, // Only fetch user templates (not public ones)
      undefined,
    );

    const templateList = templates.data.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
    }));

    return JSON.stringify({
      templates: templateList,
      message: `Found ${templateList.length} user templates.`,
    });
  }
}
