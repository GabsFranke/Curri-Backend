import { CreateTemplateTool } from './create-template.tool';
import { SetStyleVariablesTool } from './set-style-variables.tool';
import { SetHtmlTemplateTool } from './set-html-template.tool';
import { SetBaseCssTool } from './set-base-css.tool';
import { GenerateTemplatePreviewTool } from './generate-template-preview.tool';
import { ValidateTemplateTool } from './validate-template.tool';
import { GetStyleVariablesTool } from './get-style-variables.tool';
import { GetHtmlTemplateTool } from './get-html-template.tool';
import { GetBaseCssTool } from './get-base-css.tool';
import { ListAvailableTemplatesTool } from './list-available-templates.tool';
import { ListUserTemplatesTool } from './list-user-templates.tool';
import { GetTemplateByIdTool } from './get-template-by-id.tool';
import { ListAllStylesTool } from './list-all-styles.tool';
import { GetStylesByNamesTool } from './get-styles-by-names.tool';
import { SetTemplateStylesTool } from './set-template-styles.tool';
import { TemplatesService } from '../../../cv/templates.service';
import { ConfigService } from '@nestjs/config';
import { TemplatePreviewService } from 'src/cv/template-preview.service';
import { TemplateValidationService } from 'src/cv/template-validation.service';

export class TemplateDesignerToolkit {
  public static createTools(
    templatesService: TemplatesService,
    auth0UserId: string,
    configService: ConfigService,
    templatePreviewService: TemplatePreviewService,
    templateValidationService: TemplateValidationService,
  ) {
    return [
      new CreateTemplateTool(templatesService, auth0UserId),
      new SetStyleVariablesTool(templatesService, auth0UserId),
      new SetHtmlTemplateTool(templatesService, auth0UserId),
      new SetBaseCssTool(
        templatesService,
        auth0UserId,
        templateValidationService,
      ),
      new GenerateTemplatePreviewTool(
        templatesService,
        auth0UserId,
        templatePreviewService,
      ),
      new ValidateTemplateTool(
        templatesService,
        auth0UserId,
        templateValidationService,
      ),
      new GetStyleVariablesTool(templatesService, auth0UserId),
      new GetHtmlTemplateTool(templatesService, auth0UserId),
      new GetBaseCssTool(templatesService, auth0UserId),
      new ListAvailableTemplatesTool(templatesService, auth0UserId),
      new ListUserTemplatesTool(templatesService, auth0UserId),
      new GetTemplateByIdTool(templatesService, auth0UserId),
      new ListAllStylesTool(templatesService, auth0UserId),
      new GetStylesByNamesTool(templatesService, auth0UserId),
      new SetTemplateStylesTool(templatesService, auth0UserId),
    ];
  }
}
