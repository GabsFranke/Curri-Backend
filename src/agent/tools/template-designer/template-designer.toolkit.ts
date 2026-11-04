import { CreateTemplateTool } from './create-template.tool';
import { ListAvailableTemplatesTool } from './list-available-templates.tool';
import { ListUserTemplatesTool } from './list-user-templates.tool';
import { GetTemplateByIdTool } from './get-template-by-id.tool';
import { ListAllStylesTool } from './list-all-styles.tool';
import { GetStylesByNamesTool } from './get-styles-by-names.tool';
import { SetTemplateStylesTool } from './set-template-styles.tool';
import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { GetTopStylesTool } from './get-top-styles.tool';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';

export class TemplateDesignerToolkit {
  public static createTools(
    templatesService: TemplatesService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
    queue?: CvOperationQueueService,
  ) {
    return [
      new CreateTemplateTool(
        templatesService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new ListAvailableTemplatesTool(
        templatesService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new ListUserTemplatesTool(
        templatesService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new GetTemplateByIdTool(
        templatesService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new ListAllStylesTool(
        templatesService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new GetTopStylesTool(
        templatesService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new GetStylesByNamesTool(
        templatesService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new SetTemplateStylesTool(
        templatesService,
        auth0UserId,
        thumbnailDebounceService,
        queue,
      ),
    ];
  }
}
