import { Injectable } from '@nestjs/common';
import { CvService } from '../../../cv/cv.service';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';
import { StructuredTool } from '@langchain/core/tools';
import { createCvWriterToolkits } from '../../tools/cv-writer';
import { createCompleteProfileBuilderToolkit } from '../../tools/profile-builder/toolkits';
import { createCompleteProfileToolkit } from '../../tools/profile-state';
import { TemplateDesignerToolkit } from '../../tools/template-designer/template-designer.toolkit';
import { GetUserProfileTool } from '../../tools/get_user_profile_tool';
import { TodoWriteTool } from '../../hierarchical/tools/todo-write.tool';
import { RoutingTool } from '../../hierarchical/tools/routing.tool';
import {
  sendJobAnalysisTool,
  sendTailoredContentTool,
  sendExtractedFactsTool,
  submitGatheredInformationTool,
} from '../../hierarchical/tools';
import { sendDesignSpecTool } from '../../hierarchical/tools/design-director';
import { sendTailoredProfileDataTool } from '../../hierarchical/tools/profile-tailor/send-tailored-profile-data.tool';
import { TodoService } from '../../../task-management/services/todo.service';
import { LoggerService } from '../../../logger/logger.service';
import { TemplateLayoutService } from '../../../cv/template-layout.service';
import { TemplateSectionService } from '../../../cv/template-section.service';
import { TemplateCssService } from '../../../cv/template-css.service';

/**
 * Service to collect all tools from toolkits
 * This avoids the dynamic import issues with TypeScript files
 */
@Injectable()
export class ToolCollectorService {
  private readonly MOCK_USER_ID = 'test-user-id';
  private readonly MOCK_SESSION_ID = 'test-session-id';

  constructor(
    private readonly cvService: CvService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly templatesService: TemplatesService,
    private readonly thumbnailDebounceService: ThumbnailDebounceService,
    private readonly templateLayoutService: TemplateLayoutService,
    private readonly templateSectionService: TemplateSectionService,
    private readonly templateCssService: TemplateCssService,
    private readonly todoService: TodoService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/tool-collector');
  }

  /**
   * Get all tools organized by category
   */
  getAllTools(): {
    category: string;
    tools: StructuredTool[];
  }[] {
    const cvOperationQueue = new CvOperationQueueService();

    const categories: {
      category: string;
      tools: StructuredTool[];
    }[] = [];

    // CV Writer Tools
    try {
      const cvWriterToolkits = createCvWriterToolkits(
        this.cvService,
        this.profileVersionService,
        this.templatesService,
        this.MOCK_USER_ID,
        this.MOCK_SESSION_ID,
        cvOperationQueue,
        this.thumbnailDebounceService,
      );

      const cvWriterTools = [
        ...cvWriterToolkits.foundational,
        ...cvWriterToolkits.aboutMe,
        ...cvWriterToolkits.summary,
        ...cvWriterToolkits.experience,
        ...cvWriterToolkits.education,
        ...cvWriterToolkits.skills,
        ...cvWriterToolkits.projects,
        ...cvWriterToolkits.certifications,
        ...cvWriterToolkits.awards,
        ...cvWriterToolkits.publications,
        ...cvWriterToolkits.volunteer,
        ...cvWriterToolkits.languages,
        ...cvWriterToolkits.misc,
      ];

      categories.push({
        category: 'cv-writer',
        tools: cvWriterTools,
      });

      this.logger.log(`Collected ${cvWriterTools.length} CV Writer tools`);
    } catch (error) {
      this.logger.error(
        `Failed to collect CV Writer tools: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    // Profile Builder Tools
    try {
      const profileBuilderToolkit = createCompleteProfileBuilderToolkit(
        this.profileVersionService,
        this.MOCK_USER_ID,
      );

      const profileBuilderTools = [
        new GetUserProfileTool(this.profileVersionService, this.MOCK_USER_ID),
        ...profileBuilderToolkit.reading,
        ...profileBuilderToolkit.profileState,
        ...profileBuilderToolkit.metadata,
      ];

      categories.push({
        category: 'profile-builder',
        tools: profileBuilderTools,
      });

      this.logger.log(
        `Collected ${profileBuilderTools.length} Profile Builder tools`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to collect Profile Builder tools: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    // Template Designer Tools
    try {
      const templateDesignerTools = TemplateDesignerToolkit.createTools(
        this.templatesService,
        this.MOCK_USER_ID,
        this.templateLayoutService,
        this.templateSectionService,
        this.templateCssService,
        this.thumbnailDebounceService,
      );

      categories.push({
        category: 'template-designer',
        tools: templateDesignerTools,
      });

      this.logger.log(
        `Collected ${templateDesignerTools.length} Template Designer tools`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to collect Template Designer tools: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    // Profile State Tools
    try {
      const profileStateTools = createCompleteProfileToolkit(
        this.profileVersionService,
        this.MOCK_USER_ID,
      );

      categories.push({
        category: 'profile-state',
        tools: profileStateTools,
      });

      this.logger.log(
        `Collected ${profileStateTools.length} Profile State tools`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to collect Profile State tools: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    // Hierarchical Tools
    try {
      const hierarchicalTools: StructuredTool[] = [
        new TodoWriteTool(this.todoService, this.MOCK_SESSION_ID),
        new RoutingTool(['wait_for_user', '__end__'], this.logger),
        sendJobAnalysisTool,
        sendTailoredContentTool,
        sendExtractedFactsTool,
        submitGatheredInformationTool,
        sendDesignSpecTool,
        sendTailoredProfileDataTool,
      ];

      categories.push({
        category: 'hierarchical',
        tools: hierarchicalTools,
      });

      this.logger.log(
        `Collected ${hierarchicalTools.length} Hierarchical tools`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to collect Hierarchical tools: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    return categories;
  }

  /**
   * Get tools for a specific category
   */
  getToolsByCategory(
    category:
      | 'cv-writer'
      | 'profile-builder'
      | 'template-designer'
      | 'profile-state'
      | 'hierarchical',
  ): StructuredTool[] {
    const allTools = this.getAllTools();
    const categoryTools = allTools.find((c) => c.category === category);
    return categoryTools?.tools ?? [];
  }

  /**
   * Get total tool count
   */
  getTotalToolCount(): number {
    const allTools = this.getAllTools();
    return allTools.reduce((sum, cat) => sum + cat.tools.length, 0);
  }
}
