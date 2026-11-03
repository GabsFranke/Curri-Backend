import { createCanvas, loadImage } from '@napi-rs/canvas';

const PREVIEW_WIDTH = 480;
const JPEG_QUALITY = 75;

export interface ImageBlock {
  type: 'image';
  data: string;
}

/** The image blocks of a tool output, which is an array when a file is an image. */
export function imageBlocks(output: unknown): ImageBlock[] {
  if (!Array.isArray(output)) {
    return [];
  }
  return output.filter(
    (block): block is ImageBlock =>
      typeof block === 'object' &&
      block !== null &&
      (block as { type?: unknown }).type === 'image' &&
      typeof (block as { data?: unknown }).data === 'string',
  );
}

/** One base64 page image as a JPEG data URL, at most 480px wide. */
async function toPreviewImage(base64: string): Promise<string> {
  const image = await loadImage(Buffer.from(base64, 'base64'));
  const width = Math.min(PREVIEW_WIDTH, image.width);
  const height = Math.round((image.height * width) / image.width);
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  // A JPEG has no transparency
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  const jpeg = await canvas.encode('jpeg', JPEG_QUALITY);
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

/**
 * Data URLs for the pages of a preview read. A page that cannot be converted
 * is left out and reported to `onError`.
 */
export async function toPreviewImages(
  blocks: ImageBlock[],
  onError: (error: unknown, page: number) => void,
): Promise<string[]> {
  const urls: string[] = [];
  for (const [page, block] of blocks.entries()) {
    try {
      urls.push(await toPreviewImage(block.data));
    } catch (error) {
      onError(error, page + 1);
    }
  }
  return urls;
}
