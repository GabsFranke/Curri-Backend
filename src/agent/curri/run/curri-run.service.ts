import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import {
  HumanMessage,
  isAIMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { TokenUsage } from 'src/billing/dto/token-usage.dto';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { LoggerService } from 'src/logger/logger.service';
import type { ModelGroup } from 'src/models-config/types';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { LangGraphCheckpointerService } from '../../services/langgraph-checkpointer.service';
import { extractTextContent } from '../../utils/tool-call-detection.util';
import { AgentUsageBillingService } from '../billing/agent-usage-billing';
import { BillingCallbackHandler } from '../billing/billing-callback-handler';
import { CurriAgentService } from '../curri-agent.service';
import type { CurriContext } from '../curri-context';

export interface RunCurriOptions {
  userId: string;
  /** What Curri is asked to do. */
  task: string;
  context?: Partial<CurriContext>;
  /** Names the run: same id, same thread, so a crashed run continues. */
  runId: string;
  signal?: AbortSignal;
  modelGroup?: ModelGroup;
  provider?: string;
}

export interface RunCurriResult {
  /** Curri's last reply. */
  output: string;
  /** One entry per model call billed in this call, started Curris included. */
  usage: TokenUsage[];
}

/** The part of the compiled agent a headless run uses. */
interface InvokableAgent {
  getState(config: Record<string, unknown>): Promise<{ next?: string[] }>;
  invoke(
    input: unknown,
    config: Record<string, unknown>,
  ): Promise<{ messages?: BaseMessage[] }>;
}

/** Curri with no chat and no stream: a headless run on its own thread. */
@Injectable()
export class CurriRunService {
  constructor(
    private readonly curriAgent: CurriAgentService,
    private readonly usageBilling: AgentUsageBillingService,
    private readonly llmProxy: LlmProxyService,
    private readonly logger: LoggerService,
    private readonly checkpointer: LangGraphCheckpointerService,
  ) {}

  async runCurri(options: RunCurriOptions): Promise<RunCurriResult> {
    const { userId, task, runId, signal } = options;
    const threadId = `run:${runId}`;
    const usage: TokenUsage[] = [];
    const billed = new Set<string>();

    const modelGroup = options.modelGroup ?? 'quality';
    // Bedrock messages carry no model name; the configured model prices them
    const model = this.llmProxy.getChatModel(modelGroup, options.provider) as {
      model?: string;
      modelName?: string;
    };
    const modelName = model.modelName || model.model || undefined;

    // The summarization model gets no hook here: it runs inside the graph, so
    // the invoke-level handler below already sees its calls
    const agent = (await this.curriAgent.createAgent({
      userId,
      sessionId: threadId,
      modelGroup,
      provider: options.provider,
      onJobAnalysisUsage: async (jobUsage) => {
        // analyze_job's extraction runs without the handler below
        const before = billed.size;
        await this.usageBilling.billUsage({
          usage: jobUsage,
          callId: `job-analysis:${randomUUID()}`,
          userId,
          sessionId: threadId,
          runKey: runId,
          agentType: 'curri',
          billed,
        });
        if (billed.size > before) {
          usage.push(jobUsage);
        }
      },
    })) as unknown as InvokableAgent;

    const handler = new BillingCallbackHandler(async (message) => {
      const before = billed.size;
      await this.usageBilling.billMessage({
        message,
        userId,
        sessionId: threadId,
        runKey: runId,
        agentType: 'curri',
        fallbackModelName: modelName,
        billed,
      });
      const callUsage = this.usageBilling.extractUsage(message, modelName);
      if (callUsage && billed.size > before) {
        usage.push(callUsage);
      }
    });

    const config = {
      signal,
      callbacks: [handler],
      configurable: { thread_id: threadId },
      context: { ...options.context, userId, sessionId: threadId },
    };

    let result: { messages?: BaseMessage[] };
    try {
      // A run cut off mid-way has pending work: continue it, do not start over
      const saved = await agent.getState(config);
      const resuming = (saved.next?.length ?? 0) > 0;
      if (resuming) {
        this.logger.log(`Resuming Curri run ${runId} from its checkpoint`);
      }
      result = await agent.invoke(
        resuming ? null : { messages: [new HumanMessage(task)] },
        config,
      );
    } finally {
      // In the background: it never delays or fails the end of the run, and
      // a resume needs only the latest checkpoint, which it keeps
      this.checkpointer.pruneThread(threadId).catch((error: unknown) => {
        this.logger.error(
          `Could not prune the checkpoints of thread ${threadId}: ${getErrorMessage(error)}`,
        );
      });
    }

    const lastReply = [...(result.messages ?? [])]
      .reverse()
      .find((message) => isAIMessage(message) && extractTextContent(message));
    return {
      output: lastReply ? extractTextContent(lastReply) : '',
      usage,
    };
  }
}
