// Relief: a pale sculpted surface, lit from one side. A grid of vertices is raised into
// long soft pleats that flow across the page (and, in the header, an embossed seal of
// concentric rings that the pleats run around), and every vertex is shaded from its
// slope, a soft shadow marched toward the light and a little cavity darkening. Flat
// parts come out as the page colour, so a picture has no edge: the surface rises out of
// the white page and sinks back into it. One scene unit is one millimetre, the camera is
// orthographic and looks straight at the page, so a spot sits exactly where its CSS box
// is. No text is drawn here, and nothing is placed under body text.
//
// Spots:
//   head  the header band of page 1: calm white on the left (under the name and the
//         contact details), the relief rising toward the right edge and dissolving
//         toward the bottom.
//   foot  the bottom of the last page: soft dunes that rise from the bottom edge of the
//         sheet and fade out upward, so the design ends where the page ends.
//
// Settings, all in the template's style variables under `scene` (the Design tab shows
// them as the "3D" section):
//   relief.color, relief.highlight   shadow colour and light colour of the surface
//   relief.depth, relief.fold_width, relief.waviness   height, spacing and bend of the pleats
//   light.direction (% of a turn, clockwise from the top, where the light comes from),
//   light.height (% of 90 degrees), light.shadow_strength
//   pieces.header, pieces.footer, pieces.seal   which pictures are drawn

const num = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

const flag = (value, fallback) => {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return fallback;
};

const hex = (value, fallback) => (typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value.trim()) ? value.trim() : fallback);

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function readSettings(variables) {
  const scene = (variables && variables.scene) || {};
  const relief = scene.relief || {};
  const light = scene.light || {};
  const pieces = scene.pieces || {};
  const grid = (variables && variables.layout && variables.layout.grid) || {};
  return {
    pageW: num(grid.page_width, 210),
    textEnd: num(grid.side_padding, 18) + num(grid.header_text_width, 94),
    color: hex(relief.color, '#7F93A6'),
    highlight: hex(relief.highlight, '#FFFFFF'),
    depth: clamp(num(relief.depth, 3.3), 0, 12),
    fold: clamp(num(relief.fold_width, 11), 4, 40),
    waviness: clamp(num(relief.waviness, 3), 0, 10),
    direction: num(light.direction, 88),
    height: num(light.height, 42),
    shadow: clamp(num(light.shadow_strength, 100), 0, 100) / 100,
    header: flag(pieces.header, true),
    footer: flag(pieces.footer, true),
    seal: flag(pieces.seal, true),
  };
}

// Pleats whose phase is warped so they bend and fan out. `ribbon` runs them along the
// page (the foot); otherwise they run down the page at a slant (the header).
function pleats(x, y, cfg, seed, ribbon) {
  const k = (Math.PI * 2) / (ribbon ? cfg.fold * 0.8 : cfg.fold);
  const w = cfg.waviness;
  const warp = ribbon
    ? w * (0.9 * Math.sin(0.045 * x + seed) + 0.45 * Math.sin(0.11 * x - 0.2 * y + 1.9 * seed))
    : w * (1.0 * Math.sin(0.031 * y + 0.017 * x + seed) + 0.55 * Math.sin(0.058 * x - 0.041 * y + 1.9 * seed));
  const phase = ribbon ? k * 0.9 * y + warp : k * (x * 0.86 + y * 0.5) + warp;
  const pleat = Math.sin(phase) + 0.38 * Math.sin(2 * phase + 0.9) + 0.12 * Math.sin(3 * phase + 2.0);
  const swell = 0.55 + 0.45 * Math.sin(0.021 * x - 0.033 * y + 2.2 * seed);
  const fine = Math.sin(1.45 * phase + 0.25 * warp + 1.1);
  return cfg.depth * (ribbon ? 0.34 : 1) * swell * pleat + cfg.depth * (ribbon ? 0.06 : 0.15) * fine;
}

// An embossed seal: a dome with two raised rings around it, centred at (cx, cy).
function seal(x, y, cx, cy, cfg) {
  const r = Math.hypot(x - cx, y - cy);
  const ring = (radius, width, height) => height * Math.exp(-Math.pow((r - radius) / width, 2));
  const body = 0.7 * Math.exp(-Math.pow(r / 10, 2)) + ring(16, 2.2, 0.7) + ring(23.5, 2.6, 0.85) + ring(31, 2.2, 0.55);
  return cfg.depth * 1.1 * body * (1 - smooth(32, 40, r));
}

// kind 'head' or 'foot'. Returns { scene, camera } for a region W by H mm.
function drawRegion({ THREE, renderer, variables, width, height }, kind) {
  const cfg = readSettings(variables);
  const W = cfg.pageW;
  const H = (height / width) * W;
  const isHead = kind === 'head';
  const on = isHead ? cfg.header : cfg.footer;
  const seed = isHead ? 0.6 : 2.4;
  const sealX = W - 38;
  const sealY = H * 0.4;

  // How much of the surface shows at a point.
  const mask = (x, y) => {
    if (!on) return 0;
    if (isHead) {
      // flat from the left edge to past the text, then rising to the right
      const across = smooth(cfg.textEnd + 2, cfg.textEnd + 58, x);
      const down = 1 - smooth(H * 0.52, H * 0.98, y);
      const top = 0.55 + 0.45 * smooth(0, H * 0.3, y);
      return across * down * top;
    }
    // strongest at the bottom edge of the sheet, gone toward the top; calmer on the left
    const across = 0.42 + 0.58 * smooth(10, 120, x);
    return across * smooth(0.02 * H, 0.9 * H, y);
  };

  const surface = (x, y) => {
    const m = mask(x, y);
    if (m <= 0) return 0;
    if (isHead) {
      const down = 1 - smooth(H * 0.5, H * 0.93, y);
      const s = cfg.seal ? seal(x, y, sealX, sealY, cfg) * down * smooth(cfg.textEnd + 4, cfg.textEnd + 36, x) : 0;
      // the pleats calm down inside the seal, so its rings read, and flow on outside it
      const calm = cfg.seal ? 0.22 + 0.78 * smooth(26, 50, Math.hypot(x - sealX, y - sealY)) : 1;
      return pleats(x, y, cfg, seed, false) * m * calm + s;
    }
    // a broad low swell under the dunes gives the whole piece a body
    const hill = cfg.depth * 0.85 * Math.exp(-Math.pow((x - W * 0.7) / (W * 0.3), 2));
    return (pleats(x, y, cfg, seed, true) + hill * smooth(0, H, y)) * m;
  };

  const shadowTint = new THREE.Color(cfg.color).getRGB({}, THREE.SRGBColorSpace);
  const lightTint = new THREE.Color(cfg.highlight).getRGB({}, THREE.SRGBColorSpace);

  // Where the light comes from: an angle clockwise from the top, and a height above the page.
  const az = (cfg.direction / 100) * Math.PI * 2;
  const el = (clamp(cfg.height * 0.9, 10, 80) * Math.PI) / 180;
  const L = new THREE.Vector3(Math.sin(az) * Math.cos(el), -Math.cos(az) * Math.cos(el), Math.sin(el));
  const lxy = Math.hypot(L.x, L.y);
  const rise = L.z / lxy;
  const flat = 0.5 + 0.5 * L.z;
  const strength = cfg.shadow;

  const step = isHead ? 0.55 : 0.5;
  const cols = Math.round(W / step);
  const rows = Math.round(H / step);
  const geo = new THREE.PlaneGeometry(W, H, cols, rows);
  const pos = geo.attributes.position;
  const colorData = new Float32Array(pos.count * 3);
  const e = 0.35;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + W / 2;
    const y = H / 2 - pos.getY(i);
    const m = on ? Math.max(mask(x, y), isHead && cfg.seal ? 0.0 : 0) : 0;
    const h = on ? surface(x, y) : 0;
    pos.setZ(i, h);

    let r = 1;
    let g = 1;
    let b = 1;
    // the seal is also a source of relief where the pleat mask is zero
    const nearSeal = isHead && cfg.seal && on && Math.hypot(x - sealX, y - sealY) < 44;
    if (m > 0.002 || nearSeal) {
      const hx = (surface(x + e, y) - surface(x - e, y)) / (2 * e);
      const hy = (surface(x, y + e) - surface(x, y - e)) / (2 * e);
      const inv = 1 / Math.hypot(hx, hy, 1);
      const ndl = Math.max(0, (-hx * L.x - hy * L.y + L.z) * inv);

      // soft shadow: march toward the light, track the narrowest gap above the surface
      let open = 1;
      let s = 0.7;
      for (let k = 0; k < 22; k++) {
        const gap = h + rise * s - surface(x + (L.x / lxy) * s, y + (L.y / lxy) * s);
        open = Math.min(open, (7 * gap) / s);
        s *= 1.2;
        if (open <= 0 || s > 70) break;
      }
      open = clamp(open, 0, 1);

      // cavity: lower than the surroundings, darker
      let around = 0;
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        around += surface(x + Math.cos(a) * 3.6, y + Math.sin(a) * 3.6);
      }
      const cavity = clamp((around / 8 - h) / Math.max(0.4, cfg.depth * 0.5), 0, 1);

      const sky = 0.5 * (1 - 0.55 * cavity * strength);
      const direct = 0.5 * ndl * (1 - strength * 0.82 * (1 - open));
      const v = Math.min(1, ((sky + direct) / flat) * 0.9);
      const u = Math.pow(clamp((v - 0.34) / 0.66, 0, 1), 0.9);
      const cr = shadowTint.r + (lightTint.r - shadowTint.r) * u;
      const cg = shadowTint.g + (lightTint.g - shadowTint.g) * u;
      const cb = shadowTint.b + (lightTint.b - shadowTint.b) * u;
      // where the relief fades out the colour goes to the page colour, so no edge shows
      const edge = nearSeal ? Math.max(m, 1 - smooth(31, 44, Math.hypot(x - sealX, y - sealY))) : m;
      const w = clamp(edge * 1.7, 0, 1) * (isHead ? 1 - smooth(H * 0.74, H * 0.98, y) : 1);
      r = 1 + (cr - 1) * w;
      g = 1 + (cg - 1) * w;
      b = 1 + (cb - 1) * w;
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

// 200 dpi is 7.876 px per mm: the head is 210 by 68 mm, the foot 210 by 26 mm.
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
    height: 205,
    format: 'jpeg',
    as: 'img',
    draw: (args) => drawRegion(args, 'foot'),
  },
};
