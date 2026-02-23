import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { BaseTemplateDesignerTool } from './base-template-designer-tool';
import {
  GetStylesByNamesDtoSchema,
  GetStylesByNamesDto,
} from './dto/get-styles-by-names.dto';

export class GetStylesByNamesTool extends BaseTemplateDesignerTool {
  constructor(
    templatesService: TemplatesService,
    auth0UserId: string,
    thumbnailDebounceService: ThumbnailDebounceService,
  ) {
    super(templatesService, auth0UserId, thumbnailDebounceService, {
      name: 'get_styles_by_names',
      description:
        'Use this tool to get specific template styles by their names. Requires an array of style names. Returns an array of matching style objects.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: GetStylesByNamesDtoSchema,
    });
  }

  protected async executeOperation(args: GetStylesByNamesDto): Promise<{
    styles: unknown[];
    message: string;
  }> {
    const styles = await this.templatesService.getStylesByNames(
      args.style_names,
    );
    return {
      styles: styles,
      message: `Found ${styles.length} styles matching the provided names.`,
    };
  }
}
