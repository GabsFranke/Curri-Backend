import sharp from 'sharp';
import { PORTRAIT_SOURCES } from '../sample-cv/portrait-sources';
import {
  PORTRAIT_HEIGHT,
  PORTRAIT_WIDTH,
  parseArgs,
  sizedImageUrl,
  toPortrait,
} from './fetch-persona-portraits';

describe('fetch-persona-portraits', () => {
  it("asks Unsplash's CDN for a JPEG 1600 wide, keeping the photo's own parameters", () => {
    expect(
      sizedImageUrl(
        'https://images.unsplash.com/photo-1494790108377-be9c29b29330?ixid=abc&w=50',
      ),
    ).toBe(
      'https://images.unsplash.com/photo-1494790108377-be9c29b29330?ixid=abc&w=1600&fm=jpg&q=85',
    );
  });

  const photo = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: '#ccc' } })
      .jpeg()
      .toBuffer();
  const sizeOf = async (image: Buffer) => {
    const { format, width, height } = await sharp(image).metadata();
    return { format, width, height };
  };
  const PORTRAIT = {
    format: 'webp',
    width: PORTRAIT_WIDTH,
    height: PORTRAIT_HEIGHT,
  };

  it('crops a landscape photo to a 480 by 600 WebP around its most salient part', async () => {
    expect(await sizeOf(await toPortrait(await photo(1600, 1067)))).toEqual(
      PORTRAIT,
    );
  });

  it('crops where the source says, kept inside the photo even at its edge', async () => {
    const image = await photo(1600, 1067);

    expect(
      await sizeOf(await toPortrait(image, { x: 0.3, y: 0.4, h: 0.7 })),
    ).toEqual(PORTRAIT);
    expect(
      await sizeOf(await toPortrait(image, { x: 0.98, y: 0.02, h: 1.5 })),
    ).toEqual(PORTRAIT);
  });

  describe('parseArgs', () => {
    it('fetches the missing photos by default', () => {
      expect(parseArgs([])).toEqual({ args: { force: false, only: null } });
    });

    it('reads --force and --only', () => {
      const listed = PORTRAIT_SOURCES.slice(0, 2).map(
        (source) => source.persona,
      );
      expect(parseArgs(['--force', '--only', listed.join(',')])).toEqual({
        args: { force: true, only: listed },
      });
    });

    it('refuses an unknown flag, --only without a value and a persona with no photo listed', () => {
      expect(parseArgs(['--fast'])).toEqual({
        error: 'Unknown argument: --fast',
      });
      expect(parseArgs(['--only'])).toEqual({ error: '--only needs a value' });
      expect(parseArgs(['--only', 'nobody'])).toEqual({
        error: 'No photo listed for: nobody',
      });
    });
  });
});
