// Relief: a pale sculpted surface, lit from the upper left. A grid of vertices is
// raised into long soft pleats that flow across the page, and every vertex is shaded
// from its slope, a soft shadow marched toward the light and a little cavity
// darkening. Flat parts come out as the page colour, so the picture has no edge: the
// surface rises out of the white page and sinks back into it. Light and shadow are
// cool grey (little ink, and the same in grayscale). One scene unit is one
// millimetre, the camera is orthographic and looks straight at the page, so a spot
// sits exactly where its CSS box is. No text is drawn here, and nothing is placed
// under body text: the relief lives in the header band, to the right of the name, and
// in a thin ribbon where the content ends.
//
// Spots:
//   head  the header band on page 1: calm white on the left (under the name), the
//         relief rising toward the right edge and dissolving toward the bottom.
//   foot  a thin ribbon at the end of the last page, fading out above and below.

const num = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

const pick = (colors, group, key, fallback) => {
  const value = colors && colors[group] && colors[group][key];
  return typeof value === 'string' && value ? value : fallback;
};

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// The surface height in mm at page position (x, y), for a mask m in 0..1 (0 is flat).
// Three layers: broad swells, pleats whose phase is warped so they bend and fan out,
// and a finer ripple that follows the pleats.
function surface(x, y, seed, ribbon) {
  // ribbon: pleats run along the page (a thin strip); otherwise they run down the page
  const warp = ribbon
    ? 2.4 * Math.sin(0.045 * x + seed) + 1.3 * Math.sin(0.11 * x - 0.2 * y + 1.9 * seed)
    : 3.1 * Math.sin(0.031 * y + 0.017 * x + seed) + 1.7 * Math.sin(0.058 * x - 0.041 * y + 1.9 * seed);
  const phase = ribbon ? 0.85 * y + warp : 0.5 * (x * 0.86 + y * 0.5) + warp;
  const pleat = Math.sin(phase) + 0.38 * Math.sin(2 * phase + 0.9) + 0.12 * Math.sin(3 * phase + 2.0);
  const swell = 0.55 + 0.45 * Math.sin(0.021 * x - 0.033 * y + 2.2 * seed);
  const fine = Math.sin(1.45 * phase + 0.25 * warp + 1.1);
  return (ribbon ? 1.0 : 3.3) * swell * pleat + (ribbon ? 0.2 : 0.5) * fine;
}

// kind 'head' or 'foot'. Returns { scene, camera } for a region W by H mm.
function drawRegion({ THREE, renderer, colors, variables, width, height }, kind) {
  const grid = (variables && variables.layout && variables.layout.grid) || {};
  const W = num(grid.page_width, 210);
  const H = (height / width) * W;
  const seed = kind === 'head' ? 0.6 : 2.4;

  // How much of the surface shows at a point: the calm zone under the name is flat.
  const mask = (x, y) => {
    if (kind === 'head') {
      const across = smooth(98, 156, x);
      const down = 1 - smooth(H * 0.5, H * 0.97, y);
      const top = 0.55 + 0.45 * smooth(0, H * 0.3, y);
      return across * down * top;
    }
    const across = 0.35 + 0.65 * smooth(20, 110, x);
    const band = smooth(0.03 * H, 0.38 * H, y) * (1 - smooth(0.6 * H, 0.97 * H, y));
    return across * band;
  };
  const height_ = (x, y) => surface(x, y, seed, kind === 'foot') * mask(x, y);

  const shadowTint = new THREE.Color(pick(colors, 'theme', 'relief_shadow', '#7F93A6')).getRGB({}, THREE.SRGBColorSpace);
  const lightTint = new THREE.Color(pick(colors, 'theme', 'relief_light', '#FFFFFF')).getRGB({}, THREE.SRGBColorSpace);

  // Light toward the upper left and low, so the pleats throw long soft shadows.
  const L = new THREE.Vector3(-0.62, -0.5, 0.6).normalize();
  const lxy = Math.hypot(L.x, L.y);
  const rise = L.z / lxy;
  const flat = 0.5 + 0.5 * L.z;

  const cols = Math.round(W / 0.55);
  const rows = Math.round(H / 0.55);
  const geo = new THREE.PlaneGeometry(W, H, cols, rows);
  const pos = geo.attributes.position;
  const colorData = new Float32Array(pos.count * 3);
  const e = 0.35;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + W / 2;
    const y = H / 2 - pos.getY(i);
    const m = mask(x, y);
    const h = surface(x, y, seed, kind === 'foot') * m;
    pos.setZ(i, h);

    let r = lightTint.r;
    let g = lightTint.g;
    let b = lightTint.b;
    if (m > 0.002) {
      const hx = (height_(x + e, y) - height_(x - e, y)) / (2 * e);
      const hy = (height_(x, y + e) - height_(x, y - e)) / (2 * e);
      const inv = 1 / Math.hypot(hx, hy, 1);
      const ndl = Math.max(0, (-hx * L.x - hy * L.y + L.z) * inv);

      // soft shadow: march toward the light, track the narrowest gap above the surface
      let open = 1;
      let s = 0.7;
      for (let k = 0; k < 22; k++) {
        const qx = x + (L.x / lxy) * s;
        const qy = y + (L.y / lxy) * s;
        const gap = h + rise * s - height_(qx, qy);
        open = Math.min(open, (7 * gap) / s);
        s *= 1.2;
        if (open <= 0 || s > 70) break;
      }
      open = Math.min(1, Math.max(0, open));

      // cavity: lower than the surroundings, darker
      let around = 0;
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        around += height_(x + Math.cos(a) * 3.6, y + Math.sin(a) * 3.6);
      }
      const cavity = Math.min(1, Math.max(0, (around / 8 - h) / 1.6));

      const sky = 0.5 * (1 - 0.55 * cavity);
      const direct = 0.5 * ndl * (0.18 + 0.82 * open);
      let v = ((sky + direct) / flat) * 0.9;
      v = Math.min(1, v);
      // blend toward the page colour as the mask falls, so no edge shows
      v = 1 - (1 - v) * Math.min(1, m * 1.6);
      const u = Math.pow(Math.min(1, Math.max(0, (v - 0.34) / 0.66)), 0.9);
      r = shadowTint.r + (lightTint.r - shadowTint.r) * u;
      g = shadowTint.g + (lightTint.g - shadowTint.g) * u;
      b = shadowTint.b + (lightTint.b - shadowTint.b) * u;
    }
    colorData[i * 3] = r;
    colorData[i * 3 + 1] = g;
    colorData[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colorData, 3));
  geo.computeVertexNormals();

  // The colours are already display colours, so they go out unchanged.
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(1, 1, 1);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true }));
  mesh.position.set(W / 2, -H / 2, 0);
  scene.add(mesh);

  const camera = new THREE.OrthographicCamera(0, W, 0, -H, 1, 100);
  camera.position.set(0, 0, 50);
  return { scene, camera };
}

// 200 dpi is 7.876 px per mm: the head is 210 by 68 mm, the foot 210 by 16 mm.
export default {
  head: {
    width: 1654,
    height: 536,
    format: 'jpeg',
    as: 'img',
    draw: (args) => drawRegion(args, 'head'),
  },
  foot: {
    width: 1654,
    height: 126,
    format: 'jpeg',
    as: 'img',
    draw: (args) => drawRegion(args, 'foot'),
  },
};
