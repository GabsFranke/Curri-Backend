import { Injectable } from '@nestjs/common';
import { LlmProxyService } from '../../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../../logger/logger.service';
import { ToolCollectorService } from '../../collectors';
import { BaseTesterService } from '../../shared/base-tester.service';
import { ToolBindingStateService } from './tool-binding-state.service';
import { ToolTestResult } from '../../shared/interfaces';
import { StructuredTool } from '@langchain/core/tools';
import { HumanMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { getErrorMessage } from '../../../../common/utils/error.utils';

/**
 * Level 1: Tool Binding Tester
 * Tests individual tool binding to LLM providers
 */
@Injectable()
export class ToolBindingTesterService extends BaseTesterService<
  StructuredTool,
  ToolTestResult
> {
  private toolCategories: { category: string; tools: StructuredTool[] }[] = [];

  constructor(
    llmProxy: LlmProxyService,
    stateService: ToolBindingStateService,
    private readonly toolCollector: ToolCollectorService,
    logger: LoggerService,
  ) {
    super(llmProxy, stateService, logger);
    this.logger.setPath('agent/testing/level-1');
  }

  getTestName(): string {
    return 'Tool Binding';
  }

  getTestLevel(): number {
    return 1;
  }

  collectTestSubjects(): Promise<StructuredTool[]> {
    // Cache the categories on first call
    if (this.toolCategories.length === 0) {
      this.toolCategories = this.toolCollector.getAllTools();
    }
    const allTools = this.toolCategories.flatMap(
      (cat: { tools: StructuredTool[] }) => cat.tools,
    );
    return Promise.resolve(allTools);
  }

  protected getSubjectIdentifier(subject: StructuredTool): string {
    return subject.name;
  }

  protected getSubjectIdentifierFromResult(
    result: ToolTestResult,
  ): string | null {
    return result.toolName;
  }

  async runSingleTest(
    tool: StructuredTool,
    provider: string,
    modelGroup: 'fast' | 'quality',
  ): Promise<ToolTestResult> {
    const startTime = Date.now();
    const result: ToolTestResult = {
      toolName: tool.name,
      category: this.getToolCategory(tool.name),
      provider,
      modelGroup,
      success: false,
      schemaValidation: false,
      bindingSuccess: false,
      invocationSuccess: false,
      timestamp: new Date().toISOString(),
    };

    try {
      // Step 1: Validate schema
      if (tool.schema) {
        result.schemaValidation = true;
        this.logger.debug(`  ✓ Schema validated for ${tool.name}`);
      }

      // Step 2: Get LLM
      let llm: BaseChatModel;
      try {
        llm = this.llmProxy.getChatModel(modelGroup, provider, {
          streaming: false,
        });
        result.bindingSuccess = true;
        this.logger.debug(`  ✓ LLM instance obtained for ${tool.name}`);
      } catch (error) {
        result.error = `Failed to get LLM: ${getErrorMessage(error)}`;
        result.errorType = 'LLMProviderError';
        result.duration = Date.now() - startTime;
        return result;
      }

      // Step 3: Bind tool to LLM
      try {
        const typedLlm = llm as BaseChatModel & {
          bindTools: (tools: unknown[]) => unknown;
        };
        const llmWithTools = typedLlm.bindTools([tool]);
        this.logger.debug(`  ✓ Tool bound to LLM for ${tool.name}`);

        // Step 4: Invoke with simple message
        this.logger.debug(`  → Invoking LLM for ${tool.name}...`);
        const invokeStart = Date.now();

        const response = await llmWithTools.invoke([new HumanMessage('Hi')]);

        const invokeDuration = Date.now() - invokeStart;

        // Capture response details
        const responseContent =
          typeof response.content === 'string'
            ? response.content
            : JSON.stringify(response.content);

        result.llmResponse = responseContent;

        // Check if tool was called
        const hasToolCalls =
          response.tool_calls && response.tool_calls.length > 0;
        result.toolCallAttempted = hasToolCalls;

        this.logger.debug(
          `  ✓ Invocation completed for ${tool.name} (${invokeDuration}ms)`,
        );

        if (hasToolCalls) {
          this.logger.debug(
            `  ⚠️  Tool call attempted: ${JSON.stringify(response.tool_calls)}`,
          );
        }

        result.invocationSuccess = true;
        result.success = true;
      } catch (error) {
        result.error = `Invocation failed: ${getErrorMessage(error)}`;
        result.errorType = 'InvocationError';

        // Check if it's a schema-related error
        const errorMsg = getErrorMessage(error).toLowerCase();
        if (
          errorMsg.includes('schema') ||
          errorMsg.includes('validation') ||
          errorMsg.includes('zod')
        ) {
          result.errorType = 'SchemaBindingError';
        }

        // Check for rate limiting
        if (
          errorMsg.includes('rate limit') ||
          errorMsg.includes('quota') ||
          errorMsg.includes('429')
        ) {
          result.errorType = 'RateLimitError';
        }
      }
    } catch (error) {
      result.error = `Unexpected error: ${getErrorMessage(error)}`;
      result.errorType = 'UnexpectedError';
    }

    result.duration = Date.now() - startTime;
    return result;
  }

  /**
   * Get tool category from tool name
   */
  private getToolCategory(toolName: string): string {
    // Use cached categories
    for (const category of this.toolCategories) {
      if (category.tools.some((t: StructuredTool) => t.name === toolName)) {
        return category.category;
      }
    }
    return 'unknown';
  }

  /**
   * Filter tools by category
   */
  protected filterByCategory(
    tools: StructuredTool[],
    category: string,
  ): StructuredTool[] {
    // Ensure categories are loaded
    if (this.toolCategories.length === 0) {
      this.toolCategories = this.toolCollector.getAllTools();
    }

    const categoryData = this.toolCategories.find(
      (c) => c.category === category,
    );
    if (!categoryData) {
      this.logger.warn(
        `Category '${category}' not found. Available categories: ${this.toolCategories.map((c) => c.category).join(', ')}`,
      );
      return [];
    }

    return categoryData.tools;
  }
}
