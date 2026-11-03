import { CreateTemplateTool } from './create-template.tool';
import { SetStyleVariablesTool } from './set-style-variables.tool';
import { GetStyleVariablesTool } from './get-style-variables.tool';
import { ListAvailableTemplatesTool } from './list-available-templates.tool';
import { ListUserTemplatesTool } from './list-user-templates.tool';
import { GetTemplateByIdTool } from './get-template-by-id.tool';
import { ListAllStylesTool } from './list-all-styles.tool';
import { GetStylesByNamesTool } from './get-styles-by-names.tool';
import { SetTemplateStylesTool } from './set-template-styles.tool';
import { GetLayoutTool } from './get-layout.tool';
import { SetLayoutTool } from './set-layout.tool';
import { DeleteLayoutTool } from './delete-layout.tool';
import { GetSectionTool } from './get-section.tool';
import { SetSectionTool } from './set-section.tool';
import { DeleteSectionTool } from './delete-section.tool';
import { ListSectionsTool } from './list-sections.tool';
import { GetGlobalCssTool } from './get-global-css.tool';
import { SetGlobalCssTool } from './set-global-css.tool';
import { DeleteGlobalCssTool } from './delete-global-css.tool';
import { GetSectionCssTool } from './get-section-css.tool';
import { SetSectionCssTool } from './set-section-css.tool';
import { DeleteSectionCssTool } from './delete-section-css.tool';
import { ListSectionCssTool } from './list-section-css.tool';
import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { TemplateLayoutService } from 'src/cv/template-layout.service';
import { TemplateSectionService } from 'src/cv/template-section.service';
import { TemplateCssService } from 'src/cv/template-css.service';
import { GetTopStylesTool } from './get-top-styles.tool';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';

export class TemplateDesignerToolkit {
  public static createTools(
    templatesService: TemplatesService,
    auth0UserId: string,
    templateLayoutService: TemplateLayoutService,
    templateSectionService: TemplateSectionService,
    templateCssService: TemplateCssService,
    thumbnailDebounceService: ThumbnailDebounceService,
    queue?: CvOperationQueueService,
  ) {
    return [
      new CreateTemplateTool(
        templatesService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new SetStyleVariablesTool(
        templatesService,
        templateCssService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new GetStyleVariablesTool(
        templatesService,
        templateCssService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new GetLayoutTool(
        templatesService,
        templateLayoutService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new SetLayoutTool(
        templatesService,
        templateLayoutService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new DeleteLayoutTool(
        templatesService,
        templateLayoutService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new GetSectionTool(
        templatesService,
        templateSectionService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new SetSectionTool(
        templatesService,
        templateSectionService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new DeleteSectionTool(
        templatesService,
        templateSectionService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new ListSectionsTool(
        templatesService,
        templateSectionService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new GetGlobalCssTool(
        templatesService,
        templateCssService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new SetGlobalCssTool(
        templatesService,
        templateCssService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new DeleteGlobalCssTool(
        templatesService,
        templateCssService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new GetSectionCssTool(
        templatesService,
        templateCssService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new SetSectionCssTool(
        templatesService,
        templateCssService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new DeleteSectionCssTool(
        templatesService,
        templateCssService,
        auth0UserId,
        thumbnailDebounceService,
      ),
      new ListSectionCssTool(
        templatesService,
        templateCssService,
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
