import { readFileSync } from 'fs';
import * as path from 'path';
import { Injectable } from '@nestjs/common';
import {
  MiddlewareError,
  createMiddleware,
  modelRetryMiddleware,
} from 'langchain';
import type { AIMessage } from '@langchain/core/messages';
import type { StructuredTool } from '@langchain/core/tools';
import {
  CompositeBackend,
  FilesystemBackend,
  StateBackend,
  createDeepAgent,
  createSkillsMiddleware,
  createSummarizationMiddleware,
} from 'deepagents';
import { isGraphBubbleUp } from '@langchain/langgraph';
import { TokenUsage } from 'src/billing/dto/token-usage.dto';
import { CvService } from 'src/cv/cv.service';
import { TemplatesService } from 'src/cv/templates.service';
import { TemplateCssService } from 'src/cv/template-css.service';
import { TemplateLayoutService } from 'src/cv/template-layout.service';
import { TemplateSectionService } from 'src/cv/template-section.service';
import { ThumbnailDebounceService } from 'src/cv/thumbnail-debounce.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { LoggerService } from 'src/logger/logger.service';
import type { ThinkingLevel } from 'src/models-config/types';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { ProfileSemanticSearchService } from 'src/profile-data/services/profile-semantic-search.service';
import { TodoService } from 'src/task-management/services/todo.service';
import { UiActionDto } from '../dto/ui-action.dto';
import { CvOperationQueueService } from '../services/cv-operation-queue.service';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';
import { GetUserProfileTool } from '../tools/get_user_profile_tool';
import { createCvWriterToolkits } from '../tools/cv-writer';
import { GetCvByIdTool } from '../tools/cv-writer/foundational/get_cv_by_id.tool';
import { ListUserCvsTool } from '../tools/cv-writer/foundational/list_user_cvs_tool';
import {
  GetAboutMeTool,
  GetProfileSectionTool,
  GetSectionItemTool,
  GetSkillsSummaryTool,
  ListProfileSectionItemsTool,
  SearchProfileTool,
  createBulkMetadataToolkit,
} from '../tools/profile-builder';
import { SearchProfileForJobTool } from '../tools/profile-builder/search-profile-for-job.tool';
import { createCompleteProfileToolkit } from '../tools/profile-state/toolkits/complete-profile.toolkit';
import { TemplateDesignerToolkit } from '../tools/template-designer/template-designer.toolkit';
import { TodoReadTool } from '../tools/todo/todo-read.tool';
import { TodoWriteTool } from '../tools/todo/todo-write.tool';
import { curriContextSchema } from './curri-context';
import { CurriResourcesService } from './curri-resources.service';
import { createContextPromptMiddleware } from './middleware/context-prompt.middleware';
import { createProviderCompatMiddleware } from './middleware/provider-compat.middleware';
import {
  createQuotaFallbackMiddleware,
  isQuotaError,
} from './middleware/quota-fallback.middleware';
import { createQuotaRetryMiddleware } from './middleware/quota-retry.middleware';
import { createSharedArtifactsMiddleware } from './middleware/shared-artifacts.middleware';
import { keepSummaryOffStream } from './middleware/summary-off-stream.middleware';
import { createToolErrorMiddleware } from './middleware/tool-error.middleware';
import { thinkingFields } from './thinking';

export interface CurriAgentOptions {
  userId: string;
  sessionId: string;
  taskId?: string;
  modelGroup: 'quality' | 'fast';
  provider?: string;
  emitUiAction?: (action: UiActionDto) => void;
  /**
   * Called with the finished message of each summarization call. They are kept
   * out of the run's messages (keepSummaryOffStream), so a caller that bills
   * from the messages needs this. A caller that bills through callbacks on the
   * invoke already sees them and must not pass it.
   */
  onSummarizationCall?: (message: AIMessage) => Promise<void>;
  /** The user's thinking level for Curri and the Curris it starts; absent means the model's default. */
  thinkingLevel?: ThinkingLevel;
  /**
   * Called once per run, after the first model call that the quota fallback
   * answered on the fallback model, with the ids of the models.
   */
  onModelFallback?: (
    fromModelId: string | undefined,
    toModelId: string | undefined,
  ) => void | Promise<void>;
  /** Called with the usage of an analyze_job model call; a cache hit never calls it. */
  onJobAnalysisUsage?: (usage: TokenUsage) => void | Promise<void>;
}

/** Template tools that come with the template skills; the rest are files. */
const TEMPLATE_SKILL_TOOLS = [
  'create_template',
  'list_available_templates',
  'list_user_templates',
  'get_template_by_id',
  'list_all_styles',
  'get_top_styles',
  'get_styles_by_names',
  'set_template_styles',
];

/** Tools a started Curri does not get: the session's plan is Curri's alone. */
const CURRI_ONLY_TOOLS = ['write_todo', 'read_todo'];

const SUBAGENT_DESCRIPTION =
  'A copy of Curri with the same tools and skills. Start one for independent work that can run in parallel, or heavy work that would flood the conversation. It cannot talk to the user and returns one report.';

const DEFAULT_MAX_CONTEXT_LENGTH = 128000;
const SKILLS_BACKEND_ROOT = path.join(__dirname, 'skills');

type DeepAgentTool = StructuredTool;

/** Whether a failed model call is worth another try: not quota, abort or a 4xx. */
function isTransientModelError(error: Error): boolean {
  if (isQuotaError(error) || isGraphBubbleUp(error)) {
    return false;
  }
  if (error.name === 'AbortError') {
    return false;
  }
  // langchain wraps the error of a model call in a MiddlewareError, once per middleware
  let source: unknown = error;
  while (MiddlewareError.isInstance(source)) {
    source = source.cause;
  }
  const status = (source as { status?: number } | undefined)?.status;
  return !(typeof status === 'number' && status >= 400 && status < 500);
}

/** Builds Curri: one Deep Agent with skills, subagents that are copies of itself, and per-run backends. */
@Injectable()
export class CurriAgentService {
  private prompts?: { main: string; started: string };

  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly checkpointerService: LangGraphCheckpointerService,
    private readonly resources: CurriResourcesService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly profileSemanticSearchService: ProfileSemanticSearchService,
    private readonly cvService: CvService,
    private readonly templatesService: TemplatesService,
    private readonly templateLayoutService: TemplateLayoutService,
    private readonly templateSectionService: TemplateSectionService,
    private readonly templateCssService: TemplateCssService,
    private readonly thumbnailDebounceService: ThumbnailDebounceService,
    private readonly cvOperationQueue: CvOperationQueueService,
    private readonly todoService: TodoService,
    private readonly logger: LoggerService,
  ) {}

  /** Compiles Curri for one run: tools, backends and callbacks are per user and session. */
  async createAgent(
    opts: CurriAgentOptions,
  ): Promise<ReturnType<typeof createDeepAgent>> {
    const { userId, sessionId, modelGroup, provider } = opts;
    const prompts = this.loadPrompts();

    const modelIdOf = (m: unknown) =>
      (m as { model?: string; modelName?: string }).model ??
      (m as { modelName?: string }).modelName;
    const providerName = this.llmProxyService.getProviderName(provider);
    const fallbackProviderName =
      this.llmProxyService.getFallbackProvider() ?? undefined;
    // With no limit, Bedrock stops a call at its default (4096 output tokens on
    // Claude, 8192 on GLM), thinking included, and a long think then ends the
    // call with no reply. Bedrock takes the limit from the rate quota while a
    // call runs, so only Curri's own calls ask for all of it.
    const maxTokensOf = (built: unknown, builtProvider?: string) => {
      const id = built ? modelIdOf(built) : undefined;
      return id && builtProvider?.startsWith('bedrock')
        ? this.llmProxyService.getModelMetadata(id)?.maxOutputTokens
        : undefined;
    };

    let model = this.llmProxyService.getChatModel(modelGroup, provider, {
      streaming: true,
    });
    // The fields depend on the model, which is known once it is built. The
    // fallback model never gets them: it can be another provider.
    const builtModelId = modelIdOf(model);
    const thinking = builtModelId
      ? thinkingFields(builtModelId, opts.thinkingLevel)
      : undefined;
    const maxTokens = maxTokensOf(model, providerName);
    if (thinking || maxTokens) {
      model = this.llmProxyService.getChatModel(modelGroup, provider, {
        streaming: true,
        ...(maxTokens && { maxTokens }),
        ...(thinking && { additionalModelRequestFields: thinking }),
      });
    }
    let fallbackModel = this.llmProxyService.getFallbackChatModel(modelGroup, {
      streaming: true,
    });
    const fallbackMaxTokens = maxTokensOf(fallbackModel, fallbackProviderName);
    if (fallbackMaxTokens) {
      fallbackModel = this.llmProxyService.getFallbackChatModel(modelGroup, {
        streaming: true,
        maxTokens: fallbackMaxTokens,
      });
    }

    const alwaysOnTools = this.buildAlwaysOnTools(userId, sessionId);
    const skillTools = this.buildSkillTools(opts, alwaysOnTools);

    const backend = new CompositeBackend(new StateBackend(), {
      '/skills/': new FilesystemBackend({
        rootDir: SKILLS_BACKEND_ROOT,
        virtualMode: true,
      }),
      '/templates/': this.resources.templateBackend({
        userId,
        emitUiAction: opts.emitUiAction,
      }),
      '/uploads/': this.resources.uploadsBackend({ userId, sessionId }),
    });

    // The quota retry and the transient retry sit inside the quota fallback:
    // the fallback model is tried only when a quota error outlasts the
    // retries. The tool error middleware is first, so it covers the tool
    // calls of every middleware after it.
    const isFallback = (requestModel: unknown) =>
      !!fallbackModel && requestModel === fallbackModel;
    let fallbackNoticeSent = false;
    // Inside the quota fallback: a call that reaches here on the fallback model
    // is one the fallback answered
    const fallbackNoticeMiddleware = () =>
      createMiddleware({
        name: 'ModelFallbackNoticeMiddleware',
        wrapModelCall: async (request, handler) => {
          const result = await handler(request);
          if (isFallback(request.model) && !fallbackNoticeSent) {
            fallbackNoticeSent = true;
            await opts.onModelFallback?.(
              modelIdOf(model),
              modelIdOf(fallbackModel),
            );
          }
          return result;
        },
      });
    const sharedMiddleware = () => [
      createToolErrorMiddleware(),
      createQuotaFallbackMiddleware({
        llmProxyService: this.llmProxyService,
        providerName,
        fallbackModel,
        logger: this.logger,
      }),
      fallbackNoticeMiddleware(),
      createQuotaRetryMiddleware({ logger: this.logger }),
      modelRetryMiddleware({
        maxRetries: 2,
        initialDelayMs: 1000,
        maxDelayMs: 8000,
        retryOn: isTransientModelError,
        onFailure: 'error',
      }),
      createProviderCompatMiddleware({
        getProviderName: (requestModel) =>
          isFallback(requestModel) ? fallbackProviderName : providerName,
        supportsMedia: (requestModel) => {
          const id = modelIdOf(
            isFallback(requestModel) ? fallbackModel : model,
          );
          return (
            !id ||
            this.llmProxyService.getModelMetadata(id)?.supportsMedia !== false
          );
        },
      }),
      createSharedArtifactsMiddleware(),
      createContextPromptMiddleware(),
    ];
    const skillsMiddleware = () =>
      createSkillsMiddleware({
        backend,
        sources: ['/skills/'],
        tools: skillTools,
      });

    const modelId = modelIdOf(model);
    const maxContextLength =
      (modelId
        ? this.llmProxyService.getModelMetadata(modelId)?.maxContextLength
        : undefined) ?? DEFAULT_MAX_CONTEXT_LENGTH;
    // deepagents' { type, value } shape: LangChain's { tokens } never fires.
    // It summarizes with the request's model, so no model is passed here.
    const summarization = keepSummaryOffStream(
      createSummarizationMiddleware({
        backend,
        trigger: { type: 'tokens', value: Math.floor(maxContextLength * 0.85) },
        keep: { type: 'messages', value: 6 },
      }),
      opts.onSummarizationCall,
    );

    return createDeepAgent({
      name: 'curri',
      model,
      systemPrompt: prompts.main,
      tools: alwaysOnTools,
      middleware: [skillsMiddleware(), ...sharedMiddleware(), summarization],
      // The only subagent replaces the default general-purpose one: a Curri
      subagents: [
        {
          name: 'general-purpose',
          description: SUBAGENT_DESCRIPTION,
          systemPrompt: prompts.started,
          // The plan card is the session's one todo list, and Curri keeps it
          tools: alwaysOnTools.filter(
            (tool) => !CURRI_ONLY_TOOLS.includes(tool.name),
          ),
          middleware: [skillsMiddleware(), ...sharedMiddleware()],
        },
      ],
      backend,
      permissions: [
        {
          operations: ['write'],
          paths: ['/skills/**', '/uploads/**'],
          mode: 'deny',
        },
      ],
      checkpointer: await this.checkpointerService.getCheckpointer(),
      contextSchema: curriContextSchema,
    });
  }

  /** Curri's prompt, and the one a started Curri gets, read once. */
  private loadPrompts(): { main: string; started: string } {
    if (!this.prompts) {
      const read = (file: string) =>
        readFileSync(path.join(__dirname, 'prompts', file), 'utf8');
      const main = read('curri.md');
      this.prompts = {
        main,
        started: `${main}\n\n${read('curri-subagent.md')}`,
      };
    }
    return this.prompts;
  }

  /** The 12 tools every Curri has bound at all times. */
  private buildAlwaysOnTools(
    userId: string,
    sessionId: string,
  ): DeepAgentTool[] {
    return [
      new GetUserProfileTool(this.profileVersionService, userId),
      new GetAboutMeTool(this.profileVersionService, userId),
      new GetSkillsSummaryTool(this.profileVersionService, userId),
      new GetProfileSectionTool(this.profileVersionService, userId),
      new ListProfileSectionItemsTool(this.profileVersionService, userId),
      new GetSectionItemTool(this.profileVersionService, userId),
      new SearchProfileTool(this.profileSemanticSearchService, userId),
      new GetCvByIdTool(this.cvService, userId),
      new ListUserCvsTool(this.cvService, userId),
      this.resources.getJobTool({ userId }),
      new TodoWriteTool(this.todoService, sessionId),
      new TodoReadTool(this.todoService, sessionId),
    ] as DeepAgentTool[];
  }

  /** The tools skills bring: given to the skills middleware, never bound directly. */
  private buildSkillTools(
    opts: CurriAgentOptions,
    alwaysOnTools: DeepAgentTool[],
  ): DeepAgentTool[] {
    const { userId, sessionId } = opts;
    const cvToolkits = createCvWriterToolkits(
      this.cvService,
      this.profileVersionService,
      this.templatesService,
      userId,
      sessionId,
      this.cvOperationQueue,
      this.thumbnailDebounceService,
    );
    const templateTools = TemplateDesignerToolkit.createTools(
      this.templatesService,
      userId,
      this.templateLayoutService,
      this.templateSectionService,
      this.templateCssService,
      this.thumbnailDebounceService,
      this.cvOperationQueue,
    ).filter((tool) => TEMPLATE_SKILL_TOOLS.includes(tool.name));

    const candidates = [
      ...createCompleteProfileToolkit(this.profileVersionService, userId),
      ...createBulkMetadataToolkit(this.profileVersionService, userId),
      ...Object.values(cvToolkits).flat(),
      new SearchProfileForJobTool(this.profileSemanticSearchService, userId),
      ...templateTools,
      this.resources.analyzeJobTool({
        userId,
        onUsage: opts.onJobAnalysisUsage,
      }),
    ] as DeepAgentTool[];

    // A tool already always-on is not offered again; names are unique
    const seen = new Set(alwaysOnTools.map((tool) => tool.name));
    return candidates.filter((tool) => {
      if (seen.has(tool.name)) {
        return false;
      }
      seen.add(tool.name);
      return true;
    });
  }
}
