import { CreateTemplateTool } from './create-template.tool';
import { ListAvailableTemplatesTool } from './list-available-templates.tool';
import { ListUserTemplatesTool } from './list-user-templates.tool';
import { GetTemplateByIdTool } from './get-template-by-id.tool';
import { ListAllStylesTool } from './list-all-styles.tool';
import { GetStylesByNamesTool } from './get-styles-by-names.tool';
import { SetTemplateStylesTool } from './set-template-styles.tool';
import { TemplatesService } from '../../../cv/templates.service';
import { GetTopStylesTool } from './get-top-styles.tool';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';

export class TemplateDesignerToolkit {
  public static createTools(
    templatesService: TemplatesService,
    auth0UserId: string,
    queue?: CvOperationQueueService,
  ) {
    return [
      new CreateTemplateTool(templatesService, auth0UserId),
      new ListAvailableTemplatesTool(templatesService, auth0UserId),
      new ListUserTemplatesTool(templatesService, auth0UserId),
      new GetTemplateByIdTool(templatesService, auth0UserId),
      new ListAllStylesTool(templatesService, auth0UserId),
      new GetTopStylesTool(templatesService, auth0UserId),
      new GetStylesByNamesTool(templatesService, auth0UserId),
      new SetTemplateStylesTool(templatesService, auth0UserId, queue),
    ];
  }
}
