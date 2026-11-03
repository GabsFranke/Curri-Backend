import {
  AIMessage,
  HumanMessage,
  ToolMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { liftToolImages } from './lift-tool-images.util';

const image = { type: 'image', mimeType: 'image/png', data: 'QUJD' };
const readFile = (id: string) =>
  new AIMessage({
    content: '',
    tool_calls: [{ id, name: 'read_file', args: {} }],
  });

describe('liftToolImages', () => {
  it('moves one image into a user message after the tool result', () => {
    const history = [
      new HumanMessage('look'),
      readFile('c1'),
      new ToolMessage({ content: [image] as never, tool_call_id: 'c1' }),
    ];

    const out = liftToolImages(history, true);

    expect(out.map((m) => m.getType())).toEqual([
      'human',
      'ai',
      'tool',
      'human',
    ]);
    expect(out[2].content).toEqual([
      { type: 'text', text: '[Image attached in the next message.]' },
    ]);
    expect((out[2] as ToolMessage).tool_call_id).toBe('c1');
    expect(out[3].content).toEqual([
      { type: 'text', text: 'Image returned by tool call c1:' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } },
    ]);
    expect(JSON.stringify(history[2].content)).toContain('QUJD');
  });

  it('puts the image after the whole run of tool results when only one has an image', () => {
    const history: BaseMessage[] = [
      new AIMessage({
        content: '',
        tool_calls: [
          { id: 'c1', name: 'read_file', args: {} },
          { id: 'c2', name: 'read_file', args: {} },
        ],
      }),
      new ToolMessage({ content: 'plain text', tool_call_id: 'c1' }),
      new ToolMessage({ content: [image] as never, tool_call_id: 'c2' }),
      new AIMessage('done'),
    ];

    const out = liftToolImages(history, true);

    expect(out.map((m) => m.getType())).toEqual([
      'ai',
      'tool',
      'tool',
      'human',
      'ai',
    ]);
    expect(out[1]).toBe(history[1]);
    expect(JSON.stringify(out[3].content)).toContain('tool call c2');
  });

  it('keeps text next to the image and never leaves a tool result empty', () => {
    const history = [
      readFile('c1'),
      new ToolMessage({
        content: [{ type: 'text', text: 'rendered' }, image] as never,
        tool_call_id: 'c1',
      }),
    ];

    const out = liftToolImages(history, true);

    expect(out[1].content).toEqual([
      { type: 'text', text: 'rendered' },
      { type: 'text', text: '[Image attached in the next message.]' },
    ]);
  });

  it('answers with a note and adds no message when the model cannot view images', () => {
    const history = [
      readFile('c1'),
      new ToolMessage({ content: [image] as never, tool_call_id: 'c1' }),
    ];

    const out = liftToolImages(history, false);

    expect(out).toHaveLength(2);
    expect(out[1].content).toEqual([
      {
        type: 'text',
        text: '[Image omitted: this model cannot view images.]',
      },
    ]);
  });

  it('returns the same array when no tool result holds an image', () => {
    const history = [
      new HumanMessage('hi'),
      readFile('c1'),
      new ToolMessage({
        content: [{ type: 'text', text: 'ok' }] as never,
        tool_call_id: 'c1',
      }),
    ];

    expect(liftToolImages(history, true)).toBe(history);
    expect(liftToolImages(history, false)).toBe(history);
  });

  it('gives the same output for the same input', () => {
    const history = [
      readFile('c1'),
      new ToolMessage({ content: [image] as never, tool_call_id: 'c1' }),
    ];

    expect(JSON.stringify(liftToolImages(history, true))).toBe(
      JSON.stringify(liftToolImages(history, true)),
    );
  });
});
