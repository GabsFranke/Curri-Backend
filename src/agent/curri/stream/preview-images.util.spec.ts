import { createCanvas, loadImage } from '@napi-rs/canvas';
import { imageBlocks, toPreviewImages } from './preview-images.util';

async function pngBase64(width: number, height: number): Promise<string> {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  context.fillStyle = '#3366cc';
  context.fillRect(0, 0, width, height);
  return (await canvas.encode('png')).toString('base64');
}

describe('preview-images.util', () => {
  describe('imageBlocks', () => {
    it('keeps only the image blocks of an array output', () => {
      const image = { type: 'image', mimeType: 'image/png', data: 'abc' };
      expect(imageBlocks([{ type: 'text', text: 'x' }, image])).toEqual([
        image,
      ]);
    });

    it('returns nothing for a string or an image block without data', () => {
      expect(imageBlocks('text')).toEqual([]);
      expect(imageBlocks([{ type: 'image' }])).toEqual([]);
    });
  });

  describe('toPreviewImages', () => {
    it('shrinks a page to a 480px wide JPEG data URL', async () => {
      const onError = jest.fn();
      const data = await pngBase64(960, 1200);

      const [url] = await toPreviewImages([{ type: 'image', data }], onError);

      expect(url.startsWith('data:image/jpeg;base64,')).toBe(true);
      const image = await loadImage(
        Buffer.from(url.slice('data:image/jpeg;base64,'.length), 'base64'),
      );
      expect(image.width).toBe(480);
      expect(image.height).toBe(600);
      expect(onError).not.toHaveBeenCalled();
    });

    it('does not enlarge a page narrower than 480px', async () => {
      const data = await pngBase64(100, 140);

      const [url] = await toPreviewImages([{ type: 'image', data }], jest.fn());

      const image = await loadImage(
        Buffer.from(url.slice('data:image/jpeg;base64,'.length), 'base64'),
      );
      expect(image.width).toBe(100);
      expect(image.height).toBe(140);
    });

    it('leaves out a page that cannot be converted and reports it', async () => {
      const onError = jest.fn();
      const good = await pngBase64(50, 50);

      const urls = await toPreviewImages(
        [
          { type: 'image', data: 'not an image' },
          { type: 'image', data: good },
        ],
        onError,
      );

      expect(urls).toHaveLength(1);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(expect.anything(), 1);
    });
  });
});
