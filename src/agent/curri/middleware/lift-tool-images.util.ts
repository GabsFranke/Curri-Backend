import {
  HumanMessage,
  ToolMessage,
  type BaseMessage,
} from '@langchain/core/messages';

interface ImageBlock {
  type: 'image';
  mimeType?: string;
  mime_type?: string;
  data: string;
}

const isImageBlock = (block: unknown): block is ImageBlock =>
  typeof block === 'object' &&
  block !== null &&
  (block as ImageBlock).type === 'image' &&
  typeof (block as ImageBlock).data === 'string';

const hasImage = (message: BaseMessage): boolean =>
  message instanceof ToolMessage &&
  Array.isArray(message.content) &&
  message.content.some(isImageBlock);

const NOT_VIEWABLE = '[Image omitted: this model cannot view images.]';
const ATTACHED = '[Image attached in the next message.]';

/**
 * Moves the images a tool returned into a user message for the request.
 *
 * Tools return images as `{ type: 'image', data }` blocks. Some providers
 * (Bedrock) send that block to the model as JSON text, and Gemini keeps tool
 * results as text, so the model never sees the image and pays for the base64.
 * A user message with `image_url` data URLs is read as an image by every
 * provider. The tool result keeps a short text note so it is never empty, and
 * the user message follows the whole run of tool results to keep them next to
 * their AI message. For a model that cannot view images, only the note stays.
 */
export function liftToolImages(
  messages: BaseMessage[],
  supportsMedia: boolean,
): BaseMessage[] {
  if (!messages.some(hasImage)) return messages;

  const out: BaseMessage[] = [];
  let lifted: unknown[] = [];
  const flush = () => {
    if (lifted.length === 0) return;
    out.push(new HumanMessage({ content: lifted as never }));
    lifted = [];
  };

  for (const message of messages) {
    if (!(message instanceof ToolMessage)) {
      flush();
      out.push(message);
      continue;
    }
    if (!hasImage(message)) {
      out.push(message);
      continue;
    }
    const label = `Image returned by tool call ${message.tool_call_id}:`;
    const content = (message.content as unknown[]).map((block) => {
      if (!isImageBlock(block)) return block;
      if (!supportsMedia) return { type: 'text', text: NOT_VIEWABLE };
      const mimeType = block.mimeType ?? block.mime_type ?? 'image/png';
      lifted.push(
        { type: 'text', text: label },
        {
          type: 'image_url',
          image_url: { url: `data:${mimeType};base64,${block.data}` },
        },
      );
      return { type: 'text', text: ATTACHED };
    });
    out.push(
      new ToolMessage({
        content: content as never,
        tool_call_id: message.tool_call_id,
        name: message.name,
        status: message.status,
        artifact: message.artifact as unknown,
        id: message.id,
        additional_kwargs: message.additional_kwargs,
        response_metadata: message.response_metadata,
      }),
    );
  }
  flush();
  return out;
}
