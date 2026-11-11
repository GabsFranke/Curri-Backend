// Draws a scene's spots. The bake page on the server and the editor's Worker in
// the browser both run this file, so a spot is checked and drawn the same way
// in both. It has no imports: the caller hands in three and the two helpers.

/**
 * Draws each spot of a scene.js default export at its size times `scale`.
 * `newCanvas(w, h)` makes the canvas to draw on, and `encode(canvas, format)`
 * turns it into a data URL, for 'png' or 'jpeg'.
 */
export async function drawSpots({ THREE, spots, variables, scale, newCanvas, encode }) {
  const colors = variables.colors ?? {};
  if (!spots || typeof spots !== 'object') throw new Error('scene.js must export default an object of spots');
  const names = Object.keys(spots);
  if (names.length === 0 || names.length > 4) throw new Error('scene.js must have 1 to 4 spots');
  const images = {};
  const spotInfo = {};
  for (const name of names) {
    if (!/^[a-z0-9-]+$/.test(name)) throw new Error('bad spot name ' + name);
    const spot = spots[name];
    const { draw, format = 'png', as = 'img' } = spot;
    // A size can follow the settings, so a box a setting resizes keeps its picture's proportions
    const sizeOf = (v) => (typeof v === 'function' ? v({ variables, colors }) : v);
    const width = sizeOf(spot.width);
    const height = sizeOf(spot.height);
    for (const v of [width, height]) if (!Number.isInteger(v) || v < 16 || v > 2400) throw new Error(name + ': width and height must be whole numbers from 16 to 2400');
    if (typeof draw !== 'function') throw new Error(name + ': draw must be a function');
    if (format !== 'png' && format !== 'jpeg') throw new Error(name + ': format must be png or jpeg');
    if (as !== 'img' && as !== 'background') throw new Error(name + ': as must be img or background');
    const w = Math.max(16, Math.round(width * scale));
    const h = Math.max(16, Math.round(height * scale));
    const canvas = newCanvas(w, h);
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    const { scene, camera } = await draw({ THREE, renderer, colors, variables, width: w, height: h, scale });
    renderer.render(scene, camera);
    images[name] = await encode(canvas, format);
    spotInfo[name] = { as, width: w, height: h };
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return { images, spots: spotInfo };
}
