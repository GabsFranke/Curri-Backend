/** One baked spot: its picture as a data URL, and how the page uses it. */
export type BakedScenes = Record<
  string,
  {
    url: string;
    as: 'img' | 'background';
    // Pixels actually drawn: the declared size times scale, at least 16
    width: number;
    height: number;
  }
>;

/** The sum of all spots' data URL lengths. A bake over this rejects. */
export const MAX_BAKED_BYTES = 900 * 1024;

// Room for the JSON around the pictures: names, sizes and quotes
const JSON_SLACK = 4096;

/** The longest result text Node reads from the page. */
export const MAX_RESULT_CHARS = MAX_BAKED_BYTES + JSON_SLACK;

const SPOT_NAME = /^[a-z0-9-]+$/;
const DATA_URL = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_ERROR_CHARS = 1000;

const kb = (bytes: number) => `${Math.ceil(bytes / 1024)} KB`;

const TOO_LARGE_HINT =
  "Use format: 'jpeg' for large spots, or draw them smaller.";

/** The message for a result that is over the cap before it is even parsed. */
export function resultTooLargeMessage(chars: number): string {
  return `The scene's pictures are too large: about ${kb(chars)} in total, over the ${kb(MAX_BAKED_BYTES)} limit. ${TOO_LARGE_HINT}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Checks the text the page wrote, which is whatever the scene's code made it,
 * and returns clean baked spots. Everything is checked here, so nothing the
 * page returned is used as it came.
 */
export function parseSceneResult(text: string, scale: number): BakedScenes {
  const wrong = (why: string) =>
    new Error(
      `The scene returned a result the bake cannot use: ${why}. Draw with the spot's draw() and return { scene, camera }, and do not change canvas or global methods.`,
    );
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw wrong('it is not valid JSON');
  }
  if (!isRecord(parsed)) throw wrong('it is not an object');

  if (parsed.error !== undefined) {
    throw new Error(
      (typeof parsed.error === 'string' && parsed.error
        ? parsed.error
        : 'The scene failed without a message'
      ).slice(0, MAX_ERROR_CHARS),
    );
  }

  const { images, spots } = parsed;
  if (!isRecord(images) || !isRecord(spots)) {
    throw wrong('images or spots are missing');
  }
  const names = Object.keys(spots);
  if (names.length < 1 || names.length > 4) {
    throw wrong(`it has ${names.length} spots, it must have 1 to 4`);
  }
  const imageNames = Object.keys(images);
  if (
    imageNames.length !== names.length ||
    !names.every((name) => Object.hasOwn(images, name))
  ) {
    throw wrong('the pictures and the spots do not have the same names');
  }

  const maxSide = Math.ceil(2400 * scale);
  let total = 0;
  const sizes: string[] = [];
  const baked: BakedScenes = {};
  for (const name of names) {
    if (!SPOT_NAME.test(name)) {
      throw wrong(
        `the spot name "${name.slice(0, 40)}" must use only a-z, 0-9 and -`,
      );
    }
    const url = images[name];
    const spot = spots[name];
    if (typeof url !== 'string' || !DATA_URL.test(url)) {
      throw wrong(`the picture of "${name}" is not a PNG or JPEG data URL`);
    }
    if (!isRecord(spot)) throw wrong(`the spot "${name}" has no details`);
    const { as, width, height } = spot;
    if (as !== 'img' && as !== 'background') {
      throw wrong(`"${name}": as must be img or background`);
    }
    for (const side of [width, height]) {
      if (
        typeof side !== 'number' ||
        !Number.isInteger(side) ||
        side < 16 ||
        side > maxSide
      ) {
        throw wrong(
          `"${name}": width and height must be whole numbers from 16 to ${maxSide}`,
        );
      }
    }
    total += url.length;
    sizes.push(`${name} ${kb(url.length)}`);
    baked[name] = { url, as, width: width as number, height: height as number };
  }
  if (total > MAX_BAKED_BYTES) {
    throw new Error(
      `The scene's pictures are too large: ${kb(total)} in total, over the ${kb(MAX_BAKED_BYTES)} limit. ${TOO_LARGE_HINT}\nSizes: ${sizes.join(', ')}.`,
    );
  }
  return baked;
}
