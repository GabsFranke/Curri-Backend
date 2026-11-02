import {
  AIMessage,
  BaseMessage,
  ToolMessage,
  type ToolCall,
} from '@langchain/core/messages';
import { toJsonSchema } from '@langchain/core/utils/json_schema';
import {
  detectToolCalls,
  removeReasoningTags,
  toolCallMarkupStart,
  type ExtractedToolCall,
} from '../../utils/tool-call-detection.util';
import {
  isValidToolName,
  MALFORMED_TOOL_CALL_NAME,
} from '../../utils/tool-error-handler.util';

/** Formats where detectToolCalls found tool calls in the reply text */
const TEXT_TOOL_CALL_FORMATS = [
  'content.functionCall',
  'content.xml.tool_call',
  'content.string.functionCall',
];

/** Bedrock's toolUseId constraint */
const VALID_TOOL_CALL_ID = /^[a-zA-Z0-9_.:-]{1,64}$/;

type InvalidToolCall = NonNullable<AIMessage['invalid_tool_calls']>[number];

/**
 * Makes the copy of the history sent to the model one the provider accepts:
 * valid tool names, and every tool call paired with exactly one result.
 *
 * - Every tool call and tool result whose name the provider would reject is
 *   renamed `malformed_tool_call`. A model can return a tool call with a
 *   broken name (e.g. GLM markup leaking into it: `data</arg_key>...`); the
 *   tool node answers it with an error, but the name stays in history, and
 *   Bedrock rejects any request whose history holds it, so every later turn
 *   would fail.
 * - A tool result with no matching tool call in the reply before it gets one
 *   added to that reply. Replies stored before tool calls written as text
 *   were moved into `tool_calls` hold such results.
 * - A tool call with no result (e.g. the run was cancelled while the tool
 *   ran) gets an error result, so the next turn is not rejected.
 * - Raw provider tool calls left in `additional_kwargs` of a reply whose
 *   `tool_calls` is empty are dropped: ChatOpenAI would send them, unanswered.
 *
 * Messages that need no repair are returned as the same objects; the stored
 * history is never changed.
 */
export function repairToolCallHistory(messages: BaseMessage[]): BaseMessage[] {
  const repaired: BaseMessage[] = [];
  // The reply the tool results that follow it answer, and the ids answered
  let replyIndex = -1;
  const answeredIds = new Set<string>();

  const answerUnansweredCalls = () => {
    if (replyIndex === -1) {
      return;
    }
    for (const call of (repaired[replyIndex] as AIMessage).tool_calls ?? []) {
      if (call.id && !answeredIds.has(call.id)) {
        repaired.push(
          new ToolMessage({
            content:
              'Error: This tool call has no result: it was interrupted before it finished, so it may not have run.',
            name: call.name,
            tool_call_id: call.id,
            status: 'error',
          }),
        );
      }
    }
  };

  for (const message of messages) {
    if (message.getType() === 'tool') {
      const toolMessage = withValidToolMessageName(message as ToolMessage);
      if (replyIndex !== -1) {
        const reply = repaired[replyIndex] as AIMessage;
        const toolCalls = reply.tool_calls ?? [];
        if (!toolCalls.some((call) => call.id === toolMessage.tool_call_id)) {
          repaired[replyIndex] = withToolCalls(reply, reply.content, [
            ...toolCalls,
            {
              id: toolMessage.tool_call_id,
              name: isValidToolName(toolMessage.name ?? '')
                ? toolMessage.name!
                : MALFORMED_TOOL_CALL_NAME,
              args: {},
            },
          ]);
        }
        answeredIds.add(toolMessage.tool_call_id);
      }
      repaired.push(toolMessage);
      continue;
    }

    answerUnansweredCalls();
    answeredIds.clear();
    if (message.getType() === 'ai') {
      repaired.push(repairReply(message as AIMessage));
      replyIndex = repaired.length - 1;
    } else {
      repaired.push(message);
      replyIndex = -1;
    }
  }
  answerUnansweredCalls();

  return repaired;
}

function repairReply(stored: AIMessage): AIMessage {
  // A stored reply can hold a call only as an invalid block (it never ran):
  // as a tool call it gets the error result added below, and Bedrock does
  // not see an empty reply
  const reply = withEmptyReplyFilled(readInvalidToolCallBlocks(stored));
  const hasInvalidName = reply.tool_calls?.some(
    (call) => !isValidToolName(call.name),
  );
  const { tool_calls: rawToolCalls, ...otherKwargs } =
    reply.additional_kwargs ?? {};
  const hasStrayRawCalls =
    !reply.tool_calls?.length &&
    Array.isArray(rawToolCalls) &&
    rawToolCalls.length > 0;
  if (!hasInvalidName && !hasStrayRawCalls) {
    return reply;
  }

  const repairedReply = withToolCalls(
    reply,
    reply.content,
    (reply.tool_calls ?? []).map((call) =>
      isValidToolName(call.name)
        ? call
        : { ...call, name: MALFORMED_TOOL_CALL_NAME },
    ),
  );
  if (hasStrayRawCalls) {
    repairedReply.additional_kwargs = otherKwargs;
  }
  return repairedReply;
}

function withValidToolMessageName(toolMessage: ToolMessage): ToolMessage {
  if (!toolMessage.name || isValidToolName(toolMessage.name)) {
    return toolMessage;
  }
  return new ToolMessage({
    content: toolMessage.content,
    tool_call_id: toolMessage.tool_call_id,
    name: MALFORMED_TOOL_CALL_NAME,
    status: toolMessage.status,
    artifact: toolMessage.artifact as unknown,
    additional_kwargs: toolMessage.additional_kwargs,
    response_metadata: toolMessage.response_metadata,
    id: toolMessage.id,
  });
}

/**
 * Makes every tool call in a reply one the tool node can answer, so a broken
 * call gets an error the model can act on instead of ending the turn.
 *
 * - Calls found in the reply text (JSON or GLM markup) move to `tool_calls`,
 *   typed from the tool's schema, and leave the text, so each result pairs
 *   with its call in the history the provider checks.
 * - A call whose arguments are not a JSON object becomes a
 *   `malformed_tool_call` holding what was sent: LangChain puts such a call
 *   in `invalid_tool_calls`, and detectToolCalls makes the one written as
 *   text a `malformed_tool_call` itself.
 * - Tool-call markup that cannot be parsed becomes one `malformed_tool_call`
 *   holding the text, instead of ending the turn as a final answer. Markup
 *   inside reasoning tags does not count.
 *
 * A reply that needs none of this is returned as the same object.
 */
export function normalizeToolCalls(
  reply: AIMessage,
  tools: unknown[] = [],
): AIMessage {
  const response = readInvalidToolCallBlocks(reply);
  if (response !== reply) {
    return response;
  }
  const detection = detectToolCalls(response);
  const brokenCalls = (response.invalid_tool_calls ?? []).map(asMalformedCall);

  if (detection.formats.some((f) => TEXT_TOOL_CALL_FORMATS.includes(f))) {
    return withToolCalls(response, detection.textContent, [
      ...detection.toolCalls.map((toolCall) => ({
        ...toolCall,
        args: typeArgsFromSchema(toolCall, tools),
      })),
      ...brokenCalls,
    ]);
  }

  if (detection.hasToolCalls) {
    return brokenCalls.length > 0 && detection.formats.includes('tool_calls')
      ? withToolCalls(response, response.content, [
          ...detection.toolCalls,
          ...brokenCalls,
        ])
      : response;
  }

  const visibleText = removeReasoningTags(detection.textContent);
  const markupStart = toolCallMarkupStart(visibleText);
  if (markupStart !== -1) {
    return withToolCalls(response, visibleText.slice(0, markupStart).trim(), [
      {
        id: `malformed_tool_call_${Date.now()}`,
        name: MALFORMED_TOOL_CALL_NAME,
        args: { text: detection.textContent },
      },
      ...brokenCalls,
    ]);
  }

  return brokenCalls.length > 0
    ? withToolCalls(response, response.content, brokenCalls)
    : response;
}

interface InvalidToolCallBlock {
  type: 'invalid_tool_call';
  id?: string;
  name?: string;
  args?: unknown;
  error?: string;
}

function isInvalidToolCallBlock(block: unknown): block is InvalidToolCallBlock {
  return (
    typeof block === 'object' &&
    block !== null &&
    (block as { type?: unknown }).type === 'invalid_tool_call'
  );
}

/**
 * LangChain's streamed (v1) output keeps a call whose arguments do not parse
 * only as an `invalid_tool_call` content block, with `tool_calls` and
 * `invalid_tool_calls` empty, so the agent ends the turn without running it.
 * Bedrock streams no argument text for a call with no arguments, so every
 * such call arrives this way. Empty arguments become `{}`, text that is a
 * JSON object is parsed, and anything else becomes a `malformed_tool_call`
 * holding what was sent. Each block becomes a `tool_call` block.
 */
function readInvalidToolCallBlocks(reply: AIMessage): AIMessage {
  if (
    !Array.isArray(reply.content) ||
    !reply.content.some(isInvalidToolCallBlock)
  ) {
    return reply;
  }
  const calls: Array<Pick<ToolCall, 'id' | 'name' | 'args'>> = [];
  const content = reply.content.map((block, index) => {
    if (!isInvalidToolCallBlock(block)) {
      return block;
    }
    const call = toolCallFromBlock(block, index);
    calls.push(call);
    return { type: 'tool_call', ...call };
  });
  return withToolCalls(reply, content, [...(reply.tool_calls ?? []), ...calls]);
}

function toolCallFromBlock(
  block: InvalidToolCallBlock,
  index: number,
): Pick<ToolCall, 'id' | 'name' | 'args'> {
  const id =
    block.id && VALID_TOOL_CALL_ID.test(block.id)
      ? block.id
      : `malformed_tool_call_${index}_${Date.now()}`;
  const args = parseToolArgs(block.args);
  if (block.name && isValidToolName(block.name) && args) {
    return { id, name: block.name, args };
  }
  return {
    id,
    name: MALFORMED_TOOL_CALL_NAME,
    args: { name: block.name, args: block.args, error: block.error },
  };
}

/** The arguments as an object; empty means none. Undefined when they are not an object. */
function parseToolArgs(raw: unknown): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) {
    return {};
  }
  if (typeof raw === 'object') {
    return Array.isArray(raw) ? undefined : (raw as Record<string, unknown>);
  }
  if (typeof raw !== 'string') {
    return undefined;
  }
  if (raw.trim() === '') {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** A reply with no content and no tool call: Bedrock and Anthropic reject it. */
function withEmptyReplyFilled(reply: AIMessage): AIMessage {
  const empty = Array.isArray(reply.content)
    ? reply.content.length === 0
    : !reply.content;
  if (!empty || (reply.tool_calls?.length ?? 0) > 0) {
    return reply;
  }
  return withToolCalls(reply, '(no reply)', []);
}

function asMalformedCall(
  call: InvalidToolCall,
  index: number,
): ExtractedToolCall {
  return {
    id:
      call.id && VALID_TOOL_CALL_ID.test(call.id)
        ? call.id
        : `malformed_tool_call_${index}_${Date.now()}`,
    name: MALFORMED_TOOL_CALL_NAME,
    args: { name: call.name, args: call.args, error: call.error },
  };
}

function withToolCalls(
  response: AIMessage,
  content: AIMessage['content'],
  toolCalls: Array<Pick<ToolCall, 'id' | 'name' | 'args'>>,
): AIMessage {
  return new AIMessage({
    content,
    additional_kwargs: response.additional_kwargs,
    response_metadata: response.response_metadata,
    tool_calls: toolCalls.map((toolCall): ToolCall => ({
      ...toolCall,
      type: 'tool_call',
    })),
    usage_metadata: response.usage_metadata,
    id: response.id,
    name: response.name,
  });
}

/**
 * Parses each string argument as JSON when the tool's schema does not accept
 * a string for it (GLM writes non-string values as JSON).
 */
function typeArgsFromSchema(
  toolCall: ExtractedToolCall,
  tools: unknown[],
): Record<string, unknown> {
  const tool = tools.find(
    (candidate) => (candidate as { name?: string }).name === toolCall.name,
  ) as { schema?: unknown } | undefined;
  const schema = tool?.schema ? jsonSchemaOf(tool.schema) : undefined;
  const properties = schema?.properties;
  const args: unknown = toolCall.args;
  if (
    !properties ||
    typeof args !== 'object' ||
    args === null ||
    Array.isArray(args)
  ) {
    return toolCall.args;
  }

  return Object.fromEntries(
    Object.entries(toolCall.args).map(([key, value]) => {
      if (
        typeof value !== 'string' ||
        !(key in properties) ||
        acceptsString(properties[key], schema)
      ) {
        return [key, value];
      }
      try {
        return [key, JSON.parse(value) as unknown];
      } catch {
        return [key, value];
      }
    }),
  );
}

interface JsonSchemaNode {
  type?: string | string[];
  anyOf?: unknown[];
  oneOf?: unknown[];
  $ref?: string;
  properties?: Record<string, unknown>;
}

function jsonSchemaOf(schema: unknown): JsonSchemaNode | undefined {
  try {
    return toJsonSchema(
      schema as Parameters<typeof toJsonSchema>[0],
    ) as JsonSchemaNode;
  } catch {
    return undefined;
  }
}

/** Whether a property accepts a string: directly, nullable, or in a union */
function acceptsString(
  property: unknown,
  root: unknown,
  seenRefs = new Set<string>(),
): boolean {
  if (!property || typeof property !== 'object') {
    return false;
  }
  const node = property as JsonSchemaNode;

  if (node.$ref) {
    if (seenRefs.has(node.$ref)) {
      return false;
    }
    seenRefs.add(node.$ref);
    return acceptsString(resolveLocalRef(node.$ref, root), root, seenRefs);
  }

  const types = Array.isArray(node.type) ? node.type : [node.type];
  return (
    types.includes('string') ||
    [...(node.anyOf ?? []), ...(node.oneOf ?? [])].some((branch) =>
      acceptsString(branch, root, seenRefs),
    )
  );
}

function resolveLocalRef(ref: string, root: unknown): unknown {
  if (!ref.startsWith('#/')) {
    return undefined;
  }
  return ref
    .slice(2)
    .split('/')
    .reduce<unknown>(
      (node, key) =>
        node && typeof node === 'object'
          ? (node as Record<string, unknown>)[key]
          : undefined,
      root,
    );
}
