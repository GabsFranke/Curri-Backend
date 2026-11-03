/** A raw event of a model call's stream (LangChain's ChatModelStream). */
export interface RawStreamEvent {
  event: string;
  index?: number;
  content?: unknown;
  delta?: unknown;
}

export type BlockKind = 'thinking' | 'text' | 'tool_call';

export interface BlockAgent {
  name: string;
  parentToolCallId: string | null;
}

export type EmitBlockEvent = (
  event: 'block_start' | 'block_delta' | 'block_end',
  data: Record<string, unknown>,
) => void;

interface OpenBlock {
  index: number;
  kind: BlockKind;
  /** Thinking and text: `<callId>:<index>`. Tool call: its id, once known. */
  key?: string;
  toolName?: string;
  /** The tool input as streamed, a JSON text in fragments. */
  args: string;
  started: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The kind of a content block, or undefined for blocks the chat does not show. */
function kindOf(content: Record<string, unknown>): BlockKind | undefined {
  switch (content.type) {
    case 'reasoning':
    case 'thinking':
      return 'thinking';
    case 'text':
      return 'text';
    case 'tool_call_chunk':
    case 'tool_call':
    case 'tool_use':
      return 'tool_call';
    default:
      return undefined;
  }
}

/** The text a block's start event or delta event carries, if any. */
function textOf(source: Record<string, unknown>): string | undefined {
  return str(source.text) ?? str(source.reasoning) ?? str(source.thinking);
}

/**
 * Turns the raw events of one model call into block events.
 *
 * A block is complete at the first of: the next block start in the call, its
 * own `content-block-finish`, or the end of the call's stream. Bedrock sends
 * every finish only at the very end, so the next start is what completes the
 * tool calls before the last.
 */
export class CallBlocks {
  private readonly open = new Map<number, OpenBlock>();
  /** Tool call id to the index of its block, for the rows saved later. */
  readonly toolCalls = new Map<string, number>();

  constructor(
    private readonly callId: string,
    private readonly agent: BlockAgent,
    /** Only Curri's own text is shown; a started Curri's text is its report. */
    private readonly showText: boolean,
    private readonly emit: EmitBlockEvent,
  ) {}

  feed(event: RawStreamEvent): void {
    if (typeof event.index !== 'number') {
      return;
    }
    if (event.event === 'content-block-start') {
      this.start(event.index, event.content);
    } else if (event.event === 'content-block-delta') {
      this.delta(event.index, event.delta ?? event.content);
    } else if (event.event === 'content-block-finish') {
      this.finish(event.index, event.content);
    }
  }

  /** The call's stream ended: whatever is still open is complete. */
  end(): void {
    this.endAll();
  }

  private start(index: number, content: unknown): void {
    this.endAll();
    if (!isRecord(content)) {
      return;
    }
    const kind = kindOf(content);
    if (!kind || (kind === 'text' && !this.showText)) {
      return;
    }
    const block: OpenBlock = {
      index,
      kind,
      key: kind === 'tool_call' ? str(content.id) : `${this.callId}:${index}`,
      toolName: kind === 'tool_call' ? str(content.name) : undefined,
      args: typeof content.args === 'string' ? content.args : '',
      started: false,
    };
    this.open.set(index, block);
    this.begin(block);
    const initial = kind === 'tool_call' ? undefined : textOf(content);
    if (initial && block.started) {
      this.emit('block_delta', { key: block.key, text: initial });
    }
  }

  /** Sends block_start once the block has its key. */
  private begin(block: OpenBlock): void {
    if (block.started || !block.key) {
      return;
    }
    block.started = true;
    if (block.kind === 'tool_call') {
      this.toolCalls.set(block.key, block.index);
    }
    this.emit('block_start', {
      key: block.key,
      callId: this.callId,
      blockIndex: block.index,
      kind: block.kind,
      agent: this.agent,
      ...(block.kind === 'tool_call' && {
        toolName: block.toolName,
        toolCallId: block.key,
      }),
    });
  }

  private delta(index: number, delta: unknown): void {
    const block = this.open.get(index);
    if (!block || !isRecord(delta)) {
      return;
    }
    if (block.kind === 'tool_call') {
      // Tool input is not sent as it is written, only when it is complete
      if (typeof delta.args === 'string') {
        block.args += delta.args;
      }
      return;
    }
    const text = textOf(delta);
    if (text && block.started) {
      this.emit('block_delta', { key: block.key, text });
    }
  }

  private finish(index: number, content: unknown): void {
    const block = this.open.get(index);
    if (!block) {
      return;
    }
    if (block.kind === 'tool_call' && isRecord(content)) {
      block.key ??= str(content.id);
      block.toolName ??= str(content.name);
      this.begin(block);
    }
    this.close(block, content);
  }

  private endAll(): void {
    for (const block of [...this.open.values()]) {
      this.close(block);
    }
  }

  private close(block: OpenBlock, finished?: unknown): void {
    this.open.delete(block.index);
    if (!block.started) {
      return;
    }
    if (block.kind !== 'tool_call') {
      this.emit('block_end', { key: block.key });
      return;
    }
    const input = this.toolInput(block, finished);
    this.emit(
      'block_end',
      input === undefined
        ? { key: block.key, input: null, invalid: true }
        : { key: block.key, input },
    );
  }

  /** The parsed input: `{}` when empty, undefined when it cannot be parsed. */
  private toolInput(
    block: OpenBlock,
    finished: unknown,
  ): Record<string, unknown> | undefined {
    if (isRecord(finished) && isRecord(finished.args)) {
      return finished.args;
    }
    if (block.args.trim() === '') {
      return {};
    }
    try {
      const parsed: unknown = JSON.parse(block.args);
      return isRecord(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
}
