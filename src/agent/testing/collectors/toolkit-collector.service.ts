import { Injectable } from '@nestjs/common';
import { CvService } from '../../../cv/cv.service';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';
import { StructuredTool } from '@langchain/core/tools';
import { createCvWriterToolkits } from '../../tools/cv-writer';
import { createCompleteProfileBuilderToolkit } from '../../tools/profile-builder/toolkits';
import { TemplateDesignerToolkit } from '../../tools/template-designer/template-designer.toolkit';
import { LoggerService } from '../../../logger/logger.service';
import { TemplateLayoutService } from '../../../cv/template-layout.service';
import { TemplateSectionService } from '../../../cv/template-section.service';
import { TemplateCssService } from '../../../cv/template-css.service';

export interface Toolkit {
  name: string;
  category: string;
  tools: StructuredTool[];
  description: string;
}

/**
 * Service to collect toolkits (groups of related tools)
 * Level 2 tests binding multiple tools at once
 */
@Injectable()
export class ToolkitCollectorService {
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
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/toolkit-collector');
  }

  /**
   * Get all toolkits organized by category
   */
  getAllToolkits(): Toolkit[] {
    const cvOperationQueue = new CvOperationQueueService();
    const toolkits: Toolkit[] = [];

    // CV Writer Toolkits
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

      // Each toolkit from CV Writer
      toolkits.push({
        name: 'cv-writer-foundational',
        category: 'cv-writer',
        tools: cvWriterToolkits.foundational,
        description: 'CV metadata and template management',
      });

      toolkits.push({
        name: 'cv-writer-about-me',
        category: 'cv-writer',
        tools: cvWriterToolkits.aboutMe,
        description: 'About Me section management',
      });

      toolkits.push({
        name: 'cv-writer-summary',
        category: 'cv-writer',
        tools: cvWriterToolkits.summary,
        description: 'Professional summary management',
      });

      toolkits.push({
        name: 'cv-writer-experience',
        category: 'cv-writer',
        tools: cvWriterToolkits.experience,
        description: 'Work experience management',
      });

      toolkits.push({
        name: 'cv-writer-education',
        category: 'cv-writer',
        tools: cvWriterToolkits.education,
        description: 'Education history management',
      });

      toolkits.push({
        name: 'cv-writer-skills',
        category: 'cv-writer',
        tools: cvWriterToolkits.skills,
        description: 'Skills and competencies management',
      });

      toolkits.push({
        name: 'cv-writer-projects',
        category: 'cv-writer',
        tools: cvWriterToolkits.projects,
        description: 'Project portfolio management',
      });

      toolkits.push({
        name: 'cv-writer-certifications',
        category: 'cv-writer',
        tools: cvWriterToolkits.certifications,
        description: 'Certifications and licenses management',
      });

      toolkits.push({
        name: 'cv-writer-awards',
        category: 'cv-writer',
        tools: cvWriterToolkits.awards,
        description: 'Awards and achievements management',
      });

      toolkits.push({
        name: 'cv-writer-publications',
        category: 'cv-writer',
        tools: cvWriterToolkits.publications,
        description: 'Publications and research management',
      });

      toolkits.push({
        name: 'cv-writer-volunteer',
        category: 'cv-writer',
        tools: cvWriterToolkits.volunteer,
        description: 'Volunteer experience management',
      });

      toolkits.push({
        name: 'cv-writer-languages',
        category: 'cv-writer',
        tools: cvWriterToolkits.languages,
        description: 'Language proficiency management',
      });

      toolkits.push({
        name: 'cv-writer-misc',
        category: 'cv-writer',
        tools: cvWriterToolkits.misc,
        description: 'Miscellaneous CV operations',
      });

      const totalCvTools = toolkits
        .filter((t) => t.category === 'cv-writer')
        .reduce((sum, t) => sum + t.tools.length, 0);

      this.logger.log(
        `Collected ${toolkits.filter((t) => t.category === 'cv-writer').length} CV Writer toolkits (${totalCvTools} tools)`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to collect CV Writer toolkits: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    // Profile Builder Toolkits
    try {
      const profileBuilderToolkit = createCompleteProfileBuilderToolkit(
        this.profileVersionService,
        this.MOCK_USER_ID,
      );

      toolkits.push({
        name: 'profile-builder-reading',
        category: 'profile-builder',
        tools: profileBuilderToolkit.reading,
        description: 'Profile data reading operations',
      });

      toolkits.push({
        name: 'profile-builder-state',
        category: 'profile-builder',
        tools: profileBuilderToolkit.profileState,
        description: 'Profile state management',
      });

      toolkits.push({
        name: 'profile-builder-metadata',
        category: 'profile-builder',
        tools: profileBuilderToolkit.metadata,
        description: 'Profile metadata operations',
      });

      const totalProfileTools = toolkits
        .filter((t) => t.category === 'profile-builder')
        .reduce((sum, t) => sum + t.tools.length, 0);

      this.logger.log(
        `Collected ${toolkits.filter((t) => t.category === 'profile-builder').length} Profile Builder toolkits (${totalProfileTools} tools)`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to collect Profile Builder toolkits: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    // Template Designer Toolkit
    try {
      const templateDesignerTools = TemplateDesignerToolkit.createTools(
        this.templatesService,
        this.MOCK_USER_ID,
        this.templateLayoutService,
        this.templateSectionService,
        this.templateCssService,
        this.thumbnailDebounceService,
      );

      toolkits.push({
        name: 'template-designer',
        category: 'template-designer',
        tools: templateDesignerTools,
        description: 'Template design and customization',
      });

      this.logger.log(
        `Collected 1 Template Designer toolkit (${templateDesignerTools.length} tools)`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to collect Template Designer toolkit: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    return toolkits;
  }

  /**
   * Get toolkits for a specific category
   */
  getToolkitsByCategory(
    category: 'cv-writer' | 'profile-builder' | 'template-designer',
  ): Toolkit[] {
    const allToolkits = this.getAllToolkits();
    return allToolkits.filter((t) => t.category === category);
  }

  /**
   * Get a specific toolkit by name
   */
  getToolkitByName(name: string): Toolkit | undefined {
    const allToolkits = this.getAllToolkits();
    return allToolkits.find((t) => t.name === name);
  }

  /**
   * Get total toolkit count
   */
  getTotalToolkitCount(): number {
    return this.getAllToolkits().length;
  }

  /**
   * Get statistics about toolkits
   */
  getStatistics(): {
    totalToolkits: number;
    totalTools: number;
    byCategory: Record<string, { toolkits: number; tools: number }>;
    largestToolkit: { name: string; toolCount: number };
    smallestToolkit: { name: string; toolCount: number };
  } {
    const toolkits = this.getAllToolkits();
    const totalToolkits = toolkits.length;
    const totalTools = toolkits.reduce((sum, t) => sum + t.tools.length, 0);

    const byCategory: Record<string, { toolkits: number; tools: number }> = {};
    for (const toolkit of toolkits) {
      if (!byCategory[toolkit.category]) {
        byCategory[toolkit.category] = { toolkits: 0, tools: 0 };
      }
      byCategory[toolkit.category].toolkits++;
      byCategory[toolkit.category].tools += toolkit.tools.length;
    }

    const sortedBySize = [...toolkits].sort(
      (a, b) => b.tools.length - a.tools.length,
    );
    const largestToolkit = {
      name: sortedBySize[0].name,
      toolCount: sortedBySize[0].tools.length,
    };
    const smallestToolkit = {
      name: sortedBySize[sortedBySize.length - 1].name,
      toolCount: sortedBySize[sortedBySize.length - 1].tools.length,
    };

    return {
      totalToolkits,
      totalTools,
      byCategory,
      largestToolkit,
      smallestToolkit,
    };
  }
}
