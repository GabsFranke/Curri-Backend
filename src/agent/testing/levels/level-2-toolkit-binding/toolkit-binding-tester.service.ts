import { Injectable } from '@nestjs/common';
import { LlmProxyService } from '../../../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../../../logger/logger.service';
import {
  ToolkitCollectorService,
  Toolkit,
} from '../../collectors/toolkit-collector.service';
import { BaseTesterService } from '../../shared/base-tester.service';
import { ToolkitBindingStateService } from './toolkit-binding-state.service';
import { ToolkitTestResult } from '../../shared/interfaces';
import { HumanMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { getErrorMessage } from '../../../../common/utils/error.utils';

/**
 * Level 2: Toolkit Binding Tester
 * Tests binding multiple tools (toolkits) to LLM providers
 */
@Injectable()
export class ToolkitBindingTesterService extends BaseTesterService<
  Toolkit,
  ToolkitTestResult
> {
  private toolkits: Toolkit[] = [];

  constructor(
    llmProxy: LlmProxyService,
    stateService: ToolkitBindingStateService,
    private readonly toolkitCollector: ToolkitCollectorService,
    logger: LoggerService,
  ) {
    super(llmProxy, stateService, logger);
    this.logger.setPath('agent/testing/level-2');
  }

  getTestName(): string {
    return 'Toolkit Binding';
  }

  getTestLevel(): number {
    return 2;
  }

  collectTestSubjects(): Promise<Toolkit[]> {
    // Cache the toolkits on first call
    if (this.toolkits.length === 0) {
      this.toolkits = this.toolkitCollector.getAllToolkits();
    }
    return Promise.resolve(this.toolkits);
  }

  protected getSubjectIdentifier(subject: Toolkit): string {
    return subject.name;
  }

  protected getSubjectIdentifierFromResult(
    result: ToolkitTestResult,
  ): string | null {
    return result.toolkitName;
  }

  async runSingleTest(
    toolkit: Toolkit,
    provider: string,
    modelGroup: 'fast' | 'quality',
  ): Promise<ToolkitTestResult> {
    const startTime = Date.now();
    const result: ToolkitTestResult = {
      toolkitName: toolkit.name,
      category: toolkit.category,
      toolCount: toolkit.tools.length,
      provider,
      modelGroup,
      success: false,
      timestamp: new Date().toISOString(),
    };

    try {
      // Step 1: Get LLM
      let llm: BaseChatModel;
      try {
        llm = this.llmProxy.getChatModel(modelGroup, provider, {
          streaming: false,
        });
        this.logger.debug(`  ✓ LLM instance obtained for ${toolkit.name}`);
      } catch (error) {
        result.error = `Failed to get LLM: ${getErrorMessage(error)}`;
        result.errorType = 'LLMProviderError';
        result.duration = Date.now() - startTime;
        return result;
      }

      // Step 2: Bind all tools in toolkit to LLM
      try {
        const typedLlm = llm as BaseChatModel & {
          bindTools: (tools: unknown[]) => unknown;
        };
        const llmWithTools = typedLlm.bindTools(toolkit.tools);
        this.logger.debug(
          `  ✓ Toolkit bound to LLM: ${toolkit.name} (${toolkit.tools.length} tools)`,
        );

        // Step 3: Invoke with simple message
        this.logger.debug(`  → Invoking LLM for ${toolkit.name}...`);
        const invokeStart = Date.now();

        const response = await llmWithTools.invoke([new HumanMessage('Hi')]);

        const invokeDuration = Date.now() - invokeStart;

        // Capture response details
        const responseContent =
          typeof response.content === 'string'
            ? response.content
            : JSON.stringify(response.content);

        result.llmResponse = responseContent;

        this.logger.debug(
          `  ✓ Invocation completed for ${toolkit.name} (${invokeDuration}ms)`,
        );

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

        // Check for tool count limits
        if (
          errorMsg.includes('too many tools') ||
          errorMsg.includes('tool limit') ||
          errorMsg.includes('maximum')
        ) {
          result.errorType = 'ToolCountLimitError';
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
   * Filter toolkits by category
   */
  protected filterByCategory(toolkits: Toolkit[], category: string): Toolkit[] {
    // Ensure toolkits are loaded
    if (this.toolkits.length === 0) {
      this.toolkits = this.toolkitCollector.getAllToolkits();
    }

    const filtered = this.toolkits.filter((t) => t.category === category);

    if (filtered.length === 0) {
      this.logger.warn(
        `Category '${category}' not found. Available categories: ${this.toolkits
          .map((t) => t.category)
          .filter((v, i, a) => a.indexOf(v) === i)
          .join(', ')}`,
      );
    }

    return filtered;
  }
}
