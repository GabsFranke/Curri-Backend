// Hologrid: a futuristic game HUD drawn in shaders. One scene unit is one
// millimetre; the camera is orthographic and looks straight at the page, so a HUD
// panel drawn at x 9..138 mm sits exactly under a CSS box at the same place. The
// numbers come from style_variables.layout.grid (the CSS reads them too) and the
// settings from style_variables.scene. No text is drawn here: the CV text is
// real HTML text on the dark panel interiors.
//
// Spots (all at 6 px per mm, 1260 px across a 210 mm page):
//   cover  page 1 in full, as an <img>. A perspective grid floor that runs back to a
//          horizon above the page and fades into the dark, behind three chamfered
//          holographic panels (player card, career, side) with glowing, chromatic
//          bevelled edges, a hex lattice, scanlines, corner brackets and a tick ruler.
//   strip  pages 2 and later, a CSS background that repeats down the page. The same
//          panels as straight columns and the data streams behind them. Everything
//          is periodic in y with a period of exactly one tile (strip_height), and the
//          cover continues it, so no seam shows at the page join or inside a page.
//   foot   pinned to the bottom of the last page: the bottom of both panels with their
//          chamfers and brackets, ending in the flat void colour.
//
// The 3D settings come from style_variables.scene (the Design tab shows them as "3D"):
//   glow     color, strength     the light on the panel frames
//   fringe   outer, inner        the chromatic fringe on the frames
//   grid     color, strength     the floor grid, the data streams and the guide rails
//   panels   tint, opacity, accent
//   pattern  hex, scanlines      the lattice and the scanlines inside the panels

const PPM = 6;
const PAGE_W = 210;
const PAGE_H = 297;

const num = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

const hexVec = (THREE, value, fallback) => {
  let t = typeof value === 'string' ? value.trim() : '';
  if (/^#[0-9a-f]{3}$/i.test(t)) t = '#' + t[1] + t[1] + t[2] + t[2] + t[3] + t[3];
  const s = /^#[0-9a-f]{6}$/i.test(t) ? t : fallback;
  return new THREE.Vector3(
    parseInt(s.slice(1, 3), 16) / 255,
    parseInt(s.slice(3, 5), 16) / 255,
    parseInt(s.slice(5, 7), 16) / 255,
  );
};

// "70%" or 0.7 as 0.7, never below 0
const pct = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? Math.max(0, n) / 100 : fallback;
};

const flag = (value, fallback) => (value === undefined || value === null ? fallback : value === true || value === 'true');

const readGrid = (variables) => {
  const g = (variables && variables.layout && variables.layout.grid) || {};
  return {
    inset: num(g.inset, 9),
    gap: num(g.gap, 5),
    headerTop: num(g.header_top, 9),
    headerH: num(g.header_height, 52),
    railW: num(g.rail_width, 58),
    pad: num(g.panel_padding, 7),
    tile: num(g.strip_height, 108),
    footH: num(g.foot_height, 22),
  };
};

// The strip and the foot follow their layout heights, so a box a setting resizes
// keeps its picture's proportions (and the strip stays one period of its pattern)
const px = (mm) => Math.min(2400, Math.max(16, Math.round(mm * PPM)));

const COMMON = `
  precision highp float;
  #define TAU 6.2831853
  #define HK 5.1961524
  uniform float uPx;
  uniform vec2 uSize;
  uniform float uYRef;
  uniform float uT;
  uniform vec3 uVoid; uniform vec3 uSky; uniform vec3 uPanel;
  uniform vec3 uCyan; uniform vec3 uBlue; uniform vec3 uMagenta; uniform vec3 uAmber;
  uniform float uK; uniform float uHex; uniform float uScan;
  varying vec2 vP;
  float h11(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float sdBox(vec2 p, vec2 h) { vec2 a = abs(p) - h; return length(max(a, 0.0)) + min(max(a.x, a.y), 0.0); }
`;

const VERTEX = `
  varying vec2 vP;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vP = vec2(wp.x, -wp.y);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

// ------------------------------------------------------------------ environment

const ENV_FRAG = `
  ${COMMON}
  uniform float uHorizon;

  // Falling streaks of light in thin vertical lanes, periodic in y with period uT.
  vec3 streams(vec2 p, float yy) {
    vec3 acc = vec3(0.0);
    float c = floor(p.x / 2.0);
    float fx = (fract(p.x / 2.0) - 0.5) * 2.0;
    if (h11(c + 11.0) < 0.3) return acc;
    for (int k = 0; k < 2; k++) {
      float seed = c * 1.37 + float(k) * 17.3;
      float len = mix(7.0, 38.0, h11(seed + 5.0));
      float dd = mod(h11(seed + 3.0) * uT - yy, uT);
      float front = smoothstep(uT, uT - 1.2, dd);
      float tr = exp(-dd / len) * front + 0.9 * exp(-dd * dd / 0.6);
      float lane = exp(-fx * fx / 0.0064);
      float hue = h11(seed + 9.0);
      vec3 tint = hue > 0.93 ? uMagenta : mix(uCyan, uBlue, hue);
      acc += tint * lane * tr * 0.8 * uK;
    }
    return acc;
  }

  void main() {
    vec2 p = vP;
    float yy = p.y - uYRef;
    vec3 col = uVoid;
    float sFade = 1.0;

    #if KIND == 0
      // the floor runs back to a horizon above the top of the page
      float hy = uHorizon;
      float dd = max(p.y - hy, 0.001);
      vec2 g = vec2((p.x - 105.0) / dd / 0.30, 55.0 / dd);
      vec2 w = fwidth(g);
      vec2 a = abs(fract(g - 0.5) - 0.5) / max(w, vec2(1e-4));
      vec2 ln = 1.0 - min(a * 0.8, vec2(1.0));
      float dense = 1.0 - smoothstep(0.3, 0.85, max(w.x, w.y));
      float major = mod(floor(g.x + 0.5), 5.0) < 0.5 ? 1.0 : 0.42;
      float lines = max(ln.x * major, ln.y * 0.8) * dense * exp(-dd / 40.0);
      col = mix(uSky * 0.5, uVoid, smoothstep(0.0, 40.0, dd));
      col += uBlue * 0.18 * exp(-dd / 9.0) + uCyan * 0.12 * exp(-dd / 3.0) * uK;
      col += mix(uCyan, uBlue, smoothstep(0.0, 34.0, dd)) * lines * 0.9 * uK;
      sFade = smoothstep(55.0, 115.0, p.y);
    #elif KIND == 2
      sFade = smoothstep(0.4, 4.0, p.y) * (1.0 - smoothstep(9.0, 17.0, p.y));
    #endif

    col += streams(p, yy) * sFade;
    // faint guide lines every 10 mm: a function of x only
    float gl = abs(fract(p.x / 10.0 + 0.5) - 0.5) * 10.0;
    col += uCyan * 0.03 * exp(-gl * gl / 0.01) * sFade * uK;

    // guide rails in the page margins: thin dashed lines with an odd amber segment
    for (int s = 0; s < 2; s++) {
      float rx = s == 0 ? 4.4 : 205.6;
      float dx = abs(p.x - rx);
      float row = floor(yy / 3.0);
      float rw = mod(row, uT / 3.0);
      float hr = h21(vec2(rw, float(s) + 40.0));
      float within = abs(fract(yy / 3.0) - 0.5) * 3.0;
      float dash = step(0.3, hr) * (1.0 - smoothstep(1.2, 1.35, within));
      float amber = step(0.93, hr);
      float lineX = exp(-dx * dx / 0.011);
      col += mix(uCyan * 0.3 * uK, uAmber * 0.7, amber) * lineX * dash * sFade;
    }

    gl_FragColor = vec4(col, 1.0);
  }`;

// ------------------------------------------------------------------ HUD panels

const UI_FRAG = `
  ${COMMON}
  uniform vec4 uRect[3];
  uniform vec4 uCh[3];
  uniform vec4 uNotch[3];
  uniform vec4 uTab[3];
  uniform vec4 uBr[3];
  uniform float uAlpha[3];
  uniform vec4 uTick;
  uniform vec4 uHaz;
  uniform float uN;

  vec4 hexCell(vec2 q) {
    vec2 uv = q / HK;
    vec2 r = vec2(1.0, 1.7320508);
    vec2 h = r * 0.5;
    vec2 a = mod(uv, r) - h;
    vec2 b = mod(uv - h, r) - h;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    vec2 id = uv - gv;
    float hd = max(dot(abs(gv), normalize(vec2(1.0, 1.7320508))), abs(gv).x);
    return vec4((0.5 - hd) * HK, 0.0, id);
  }

  float sdPanel(vec2 p, vec4 r, vec4 ch, vec4 nt) {
    vec2 c = (r.xy + r.zw) * 0.5;
    vec2 h = (r.zw - r.xy) * 0.5;
    vec2 q = p - c;
    vec2 a = abs(q) - h;
    float d = length(max(a, 0.0)) + min(max(a.x, a.y), 0.0);
    const float S = 0.70710678;
    d = max(d, (ch.x - ((q.x + h.x) + (q.y + h.y))) * S);
    d = max(d, (ch.y - ((h.x - q.x) + (q.y + h.y))) * S);
    d = max(d, (ch.z - ((h.x - q.x) + (h.y - q.y))) * S);
    d = max(d, (ch.w - ((q.x + h.x) + (h.y - q.y))) * S);
    if (nt.z > 0.0) d = max(d, -sdBox(p - nt.xy, nt.zw));
    return d;
  }

  vec4 layer(int i, vec2 p, float yy) {
    vec4 r = uRect[i];
    vec4 ch = uCh[i];
    vec4 nt = uNotch[i];
    float px = uPx;
    float d = sdPanel(p, r, ch, nt);
    float depth = -d;
    float inside = 1.0 - smoothstep(-px, px, d);
    vec2 e = vec2(0.12, 0.0);
    vec2 gr = vec2(sdPanel(p + e.xy, r, ch, nt) - sdPanel(p - e.xy, r, ch, nt),
                   sdPanel(p + e.yx, r, ch, nt) - sdPanel(p - e.yx, r, ch, nt));
    gr = gr / max(length(gr), 1e-4);
    float lit = dot(gr, normalize(vec2(-0.55, -0.85)));
    float m = 0.8 + 0.2 * sin(yy * TAU * 3.0 / uT + p.x * 0.35 + float(i) * 2.1);

    vec3 add = vec3(0.0);
    vec3 fill = uPanel;

    // inner glow and bevel, lit from the upper left
    add += uCyan * 0.05 * uK * exp(-depth / 3.0) * (0.55 + 0.45 * lit) * inside;
    float bv = 1.0 - smoothstep(0.0, 1.5, depth);
    if (lit > 0.0) add += mix(uCyan, vec3(1.0), 0.35) * 0.2 * uK * lit * bv * inside * m;
    fill *= 1.0 - 0.4 * max(-lit, 0.0) * bv;

    // hex lattice, lit cells, scanlines and a slow sweep, all calm and faint
    float interior = smoothstep(0.6, 1.6, depth) * inside;
    vec4 hx = hexCell(vec2(p.x, yy));
    float hl = 1.0 - smoothstep(px * 0.5, px * 1.7, hx.x);
    float rnd = h21(vec2(floor(hx.z * 2.0 + 0.5), mod(floor(hx.w / 0.8660254 + 0.5), 24.0)));
    float litCell = step(0.9, rnd) * (0.5 + 0.5 * h11(rnd * 77.0));
    add += (uCyan * 0.05 * hl + mix(uBlue, uCyan, 0.4) * 0.04 * litCell * (1.0 - hl)) * interior * uHex;
    add += uCyan * 0.014 * (uScan / 0.3) * (0.5 + 0.5 * sin(yy * TAU / 0.5)) * interior;
    float band = exp(-pow((fract(yy / uT * 2.0 + 0.15) - 0.5) * uT / 2.0 / 14.0, 2.0));
    add += uBlue * 0.035 * band * interior;

    // the frame: a bright core, a magenta fringe outside, a blue one inside, and glow
    float core = 1.0 - smoothstep(0.1 - px * 0.6, 0.1 + px * 0.8, abs(d));
    float fringe = exp(-pow((d - 0.42) / 0.17, 2.0));
    float fringeIn = exp(-pow((d + 0.46) / 0.2, 2.0));
    float outer = exp(-max(d, 0.0) / 1.7) * step(0.0, d);
    float inner = exp(-max(-d, 0.0) / 1.1) * step(d, 0.0);
    float line2 = 1.0 - smoothstep(0.05, 0.05 + px * 1.3, abs(d + 1.5));
    vec3 coreCol = mix(vec3(1.0), uCyan, 0.25);
    add += (coreCol * core + (uMagenta * fringe * 0.55 + uBlue * fringeIn * 0.7
            + uCyan * (outer * 0.22 + inner * 0.2 + line2 * 0.2)) * uK) * m;

    // short ticks inside the straight vertical edges
    float vert = smoothstep(0.8, 0.98, abs(gr.x));
    float row = floor(yy / 3.0);
    float on = step(0.45, h21(vec2(mod(row, uT / 3.0), sign(gr.x) * 3.0 + float(i))));
    float ty = abs(fract(yy / 3.0) - 0.5) * 3.0;
    float tk = (1.0 - smoothstep(0.07, 0.07 + px * 1.3, ty)) * (1.0 - smoothstep(0.9, 1.0, depth))
             * step(0.35, depth) * vert * on;
    add += uCyan * 0.38 * uK * tk * inside;

    // corner brackets, set off the corners
    float br = 0.0;
    for (int k = 0; k < 4; k++) {
      float onk = k == 0 ? uBr[i].x : (k == 1 ? uBr[i].y : (k == 2 ? uBr[i].z : uBr[i].w));
      if (onk < 0.5) continue;
      vec2 C = k == 0 ? r.xy : (k == 1 ? vec2(r.z, r.y) : (k == 2 ? r.zw : vec2(r.x, r.w)));
      vec2 S = k == 0 ? vec2(1.0, 1.0) : (k == 1 ? vec2(-1.0, 1.0) : (k == 2 ? vec2(-1.0, -1.0) : vec2(1.0, -1.0)));
      vec2 q = (p - C) * S;
      float off = 1.9; float len = 5.5; float t = 0.11;
      float d1 = sdBox(q - vec2(-off, -off + len * 0.5), vec2(t, len * 0.5 + t));
      float d2 = sdBox(q - vec2(-off + len * 0.5, -off), vec2(len * 0.5 + t, t));
      br = max(br, 1.0 - smoothstep(0.0, px * 1.3, min(d1, d2)));
    }
    add += mix(uCyan, vec3(1.0), 0.3) * br * 0.8 * min(uK, 1.0);

    // the amber tab on the notch
    vec4 tb = uTab[i];
    if (tb.z > 0.0) {
      float dt = sdBox(p - tb.xy, tb.zw);
      add += uAmber * (1.0 - smoothstep(0.0, px * 1.2, dt)) * 0.95 + uAmber * 0.22 * exp(-max(dt, 0.0) / 1.1);
    }

    // a ruler of ticks along the inner top edge of the first panel
    if (i == 0 && uTick.y > uTick.x) {
      float tx = (p.x - uTick.x) / 1.5;
      float ix = floor(tx + 0.5);
      float fx = abs(tx - ix) * 1.5;
      float tl = mod(ix, 5.0) < 0.5 ? 1.8 : 0.9;
      float inr = step(uTick.x, p.x) * step(p.x, uTick.y) * step(uTick.z, p.y) * step(p.y, uTick.z + tl);
      add += uCyan * 0.5 * (1.0 - smoothstep(0.06, 0.06 + px * 1.2, fx)) * inr * inside;
    }

    float fa = uAlpha[i] * inside;
    return vec4(fill * fa + add, fa);
  }

  void main() {
    vec2 p = vP;
    float yy = p.y - uYRef;
    vec4 acc = vec4(0.0);
    for (int i = 0; i < 3; i++) {
      if (float(i) >= uN) break;
      vec4 l = layer(i, p, yy);
      acc = l + acc * (1.0 - l.a);
    }
    // a small hazard-striped block (decoration only)
    if (uHaz.z > 0.0) {
      vec2 q = p - uHaz.xy;
      float db = sdBox(q - uHaz.zw * 0.5, uHaz.zw * 0.5);
      float stripes = step(0.5, fract((p.x + p.y) / 1.5));
      float inb = 1.0 - smoothstep(-uPx, uPx, db);
      float edge = 1.0 - smoothstep(0.0, uPx * 1.4, abs(db + 0.1));
      acc.rgb += uAmber * (0.5 * stripes * inb + 0.7 * edge);
    }
    gl_FragColor = vec4(acc.rgb, acc.a);
  }`;

// ------------------------------------------------------------------- one spot

function drawSpot({ THREE, renderer, colors, variables }, kind, regionH) {
  const grid = readGrid(variables);
  const W = PAGE_W;
  const H = PAGE_H;
  const { inset, gap, headerTop, headerH, railW, pad, tile } = grid;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const S = (variables && variables.scene) || {};
  const sect = (name) => S[name] || {};
  const glowK = pct(sect('glow').strength, 0.7) / 0.7;
  const gridK = pct(sect('grid').strength, 0.7) / 0.7;
  const v = {
    void: hexVec(THREE, '#02070C', '#02070C'),
    sky: hexVec(THREE, '#041824', '#041824'),
    blue: hexVec(THREE, '#4C8DFF', '#4C8DFF'),
    glow: hexVec(THREE, sect('glow').color, '#3CF2E0'),
    fringeOut: hexVec(THREE, sect('fringe').outer, '#FF4FA3'),
    fringeIn: hexVec(THREE, sect('fringe').inner, '#4C8DFF'),
    grid: hexVec(THREE, sect('grid').color, '#3CF2E0'),
    tint: hexVec(THREE, sect('panels').tint, '#041019'),
    accent: hexVec(THREE, sect('panels').accent, '#FFB547'),
  };
  const opacity = Math.min(1, pct(sect('panels').opacity, 0.9));
  // env draws the floor, streams and rails; ui draws the panels
  const base = (cyan, magenta, blue, amber, k) => ({
    uPx: { value: 1 / PPM },
    uSize: { value: new THREE.Vector2(W, regionH) },
    uYRef: { value: kind === 'cover' ? H : 0 },
    uT: { value: tile },
    uVoid: { value: v.void },
    uSky: { value: v.sky },
    uPanel: { value: v.tint },
    uCyan: { value: cyan },
    uBlue: { value: blue },
    uMagenta: { value: magenta },
    uAmber: { value: amber },
    uK: { value: k },
    uHex: { value: flag(sect('pattern').hex, true) ? 1 : 0 },
    uScan: { value: pct(sect('pattern').scanlines, 0.3) },
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const quad = () => new THREE.PlaneGeometry(W, regionH);

  const kindId = kind === 'cover' ? 0 : kind === 'strip' ? 1 : 2;
  const horizon = -14;
  const env = new THREE.Mesh(
    quad(),
    new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: ENV_FRAG,
      defines: { KIND: kindId },
      uniforms: { ...base(v.grid, v.fringeOut, v.blue, v.accent, gridK), uHorizon: { value: horizon } },
    }),
  );
  env.position.set(W / 2, -regionH / 2, 0);
  env.renderOrder = 0;
  scene.add(env);

  // panels (page-local mm, y down)
  const railX0 = W - inset - railW;
  const mainX1 = railX0 - gap;
  const bodyTop = headerTop + headerH + gap;
  const R = (a, b, c, d) => new THREE.Vector4(a, b, c, d);
  const rect = [];
  const ch = [];
  const notch = [];
  const tab = [];
  const br = [];
  const alpha = [];
  const none = R(0, 0, 0, 0);
  const noteNotch = (x0, y0, off, hw) => {
    notch.push(R(x0 + off + hw, y0, hw, 1.9));
    tab.push(R(x0 + off + hw, y0 + 1.9, hw, 0.26));
  };

  if (kind === 'cover') {
    const hdr = [inset, headerTop, W - inset, headerTop + headerH];
    const bottom = H + 40;
    rect.push(R(...hdr), R(inset, bodyTop, mainX1, bottom), R(railX0, bodyTop, W - inset, bottom));
    ch.push(R(8, 3, 8, 3), R(6, 2.5, 0, 0), R(2.5, 6, 0, 0));
    noteNotch(hdr[0], hdr[1], 10, 13);
    noteNotch(inset, bodyTop, 7, 9);
    noteNotch(railX0, bodyTop, 7, 9);
    br.push(R(1, 1, 1, 1), R(1, 1, 0, 0), R(1, 1, 0, 0));
    alpha.push(opacity * 0.89, opacity, opacity);
  } else if (kind === 'strip') {
    const top = -100;
    const bottom = regionH + 100;
    rect.push(R(inset, top, mainX1, bottom), R(railX0, top, W - inset, bottom));
    ch.push(R(0, 0, 0, 0), R(0, 0, 0, 0));
    notch.push(none, none);
    tab.push(none, none);
    br.push(none, none);
    alpha.push(opacity, opacity);
  } else {
    const end = pad;
    rect.push(R(inset, -100, mainX1, end), R(railX0, -100, W - inset, end));
    ch.push(R(0, 0, 5, 2), R(0, 0, 2, 5));
    notch.push(none, none);
    tab.push(none, none);
    br.push(R(0, 0, 1, 1), R(0, 0, 1, 1));
    alpha.push(opacity, opacity);
  }
  while (rect.length < 3) {
    rect.push(none); ch.push(none); notch.push(none); tab.push(none); br.push(none); alpha.push(0);
  }
  while (notch.length < 3) notch.push(none);
  while (tab.length < 3) tab.push(none);

  const hdrX1 = W - inset;
  const ui = new THREE.Mesh(
    quad(),
    new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: UI_FRAG,
      uniforms: {
        ...base(v.glow, v.fringeOut, v.fringeIn, v.accent, glowK),
        uRect: { value: rect },
        uCh: { value: ch },
        uNotch: { value: notch },
        uTab: { value: tab },
        uBr: { value: br },
        uAlpha: { value: alpha },
        uN: { value: kind === 'cover' ? 3 : 2 },
        uTick: { value: kind === 'cover' ? R(hdrX1 - 74, hdrX1 - 13, headerTop + 3.2, 0) : none },
        uHaz: { value: kind === 'cover' ? R(inset + 8, headerTop + headerH - 6.2, 12, 1.7) : none },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    }),
  );
  ui.position.set(W / 2, -regionH / 2, 1);
  ui.renderOrder = 10;
  scene.add(ui);

  const camera = new THREE.OrthographicCamera(0, W, 0, -regionH, 1, 400);
  camera.position.set(0, 0, 200);
  return { scene, camera };
}

export default {
  cover: {
    width: 1260,
    height: 1782,
    format: 'jpeg',
    as: 'img',
    draw: (args) => drawSpot(args, 'cover', PAGE_H),
  },
  strip: {
    width: 1260,
    height: ({ variables }) => px(readGrid(variables).tile),
    format: 'jpeg',
    as: 'background',
    draw: (args) => drawSpot(args, 'strip', px(readGrid(args.variables).tile) / PPM),
  },
  foot: {
    width: 1260,
    height: ({ variables }) => px(readGrid(variables).footH),
    format: 'jpeg',
    as: 'img',
    draw: (args) => drawSpot(args, 'foot', px(readGrid(args.variables).footH) / PPM),
  },
};
