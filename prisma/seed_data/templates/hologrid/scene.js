// Hologrid: a futuristic game HUD drawn in shaders. One scene unit is one
// millimetre; the camera is orthographic and looks straight at the page, so a HUD
// panel drawn at x 9..138 mm sits exactly under a CSS box at the same place. The
// numbers come from style_variables.layout.grid (the CSS reads them too) and the
// colours from style_variables.colors.scene. No text is drawn here: the CV text is
// real HTML text on the dark panel interiors.
//
// Spots (all at 6 px per mm, 1260 px across a 210 mm page):
//   cover  page 1 in full, as an <img>. A night sky with a distant skyline and a
//          holographic crystal with orbiting rings, over a perspective grid floor that
//          runs to a glowing horizon and fades into the dark; three chamfered
//          holographic panels (player card, career, side) with glowing, chromatic
//          bevelled edges, a hex lattice, scanlines, corner brackets and tick rulers.
//   strip  pages 2 and later, a CSS background that repeats down the page. The same
//          panels as straight columns and the data streams behind them. Everything
//          is periodic in y with a period of exactly one tile (strip_height), and the
//          cover continues it, so no seam shows at the page join or inside a page.
//   foot   the last thing in the page: the bottom of both panels with their chamfers
//          and brackets, ending in the flat void colour that is also the page colour.

const PPM = 6;
const PAGE_W = 210;
const PAGE_H = 297;

const num = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

const hexVec = (THREE, colors, key, fallback) => {
  const v = colors && colors.scene && colors.scene[key];
  const s = typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
  return new THREE.Vector3(
    parseInt(s.slice(1, 3), 16) / 255,
    parseInt(s.slice(3, 5), 16) / 255,
    parseInt(s.slice(5, 7), 16) / 255,
  );
};

const readGrid = (variables) => {
  const g = (variables && variables.layout && variables.layout.grid) || {};
  return {
    inset: num(g.inset, 9),
    gap: num(g.gap, 5),
    headerTop: num(g.header_top, 34),
    headerH: num(g.header_height, 52),
    railW: num(g.rail_width, 58),
    pad: num(g.panel_padding, 7),
    tile: num(g.strip_height, 108),
  };
};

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
      acc += tint * lane * tr * 0.8;
    }
    return acc;
  }

  void main() {
    vec2 p = vP;
    float yy = p.y - uYRef;
    vec3 col = uVoid;
    float sFade = 1.0;

    #if KIND == 0
      float hy = uHorizon;
      if (p.y < hy) {
        float t = hy - p.y;
        float up = clamp(t / hy, 0.0, 1.0);
        col = mix(uSky, uVoid, pow(up, 0.55));
        col += uBlue * 0.26 * exp(-t / 6.0) + uCyan * 0.55 * exp(-t / 1.5);
        float r = length(p - vec2(105.0, hy - 8.0));
        col += uCyan * 0.2 * exp(-r / 9.0) + uBlue * 0.14 * exp(-r / 24.0);
        // stars
        vec2 sc = floor(p / 2.0);
        float hs = h21(sc + 3.7);
        if (hs > 0.955 && t > 3.0) {
          vec2 jit = vec2(h11(hs * 91.0), h11(hs * 53.0));
          float sd = length(fract(p / 2.0) - jit) * 2.0;
          col += vec3(0.72, 0.92, 1.0) * exp(-sd * sd / 0.02) * (hs - 0.955) * 16.0 * smoothstep(3.0, 9.0, t);
        }
        // distant skyline
        float ci = floor(p.x / 2.6);
        float lx = fract(p.x / 2.6);
        float r1 = h11(ci + 3.0);
        float r2 = h11(ci + 9.0);
        float bh = 1.4 + 8.0 * r1 * r1 + (r2 > 0.9 ? 5.0 : 0.0);
        bh *= mix(0.12, 1.0, smoothstep(8.0, 46.0, abs(p.x - 105.0)));
        if (t < bh && lx > 0.1 && lx < 0.9) {
          col = mix(col, vec3(0.004, 0.015, 0.024), 0.94);
          col += uCyan * 0.4 * smoothstep(bh - 0.3, bh, t);
          float wy = floor(t / 0.9);
          if (h21(vec2(ci, wy) + 1.3) > 0.82 && fract(t / 0.9) > 0.35 && lx > 0.3 && lx < 0.7) {
            col += mix(uAmber, uCyan, r2) * 0.5;
          }
        }
      } else {
        float dd = max(p.y - hy, 0.001);
        vec2 g = vec2((p.x - 105.0) / dd / 0.30, 55.0 / dd);
        vec2 w = fwidth(g);
        vec2 a = abs(fract(g - 0.5) - 0.5) / max(w, vec2(1e-4));
        vec2 ln = 1.0 - min(a * 0.8, vec2(1.0));
        float dense = 1.0 - smoothstep(0.3, 0.85, max(w.x, w.y));
        float major = mod(floor(g.x + 0.5), 5.0) < 0.5 ? 1.0 : 0.42;
        float lines = max(ln.x * major, ln.y * 0.8) * dense * exp(-dd / 36.0);
        col = mix(uSky * 0.4, uVoid, smoothstep(0.0, 36.0, dd));
        col += uBlue * 0.2 * exp(-dd / 6.0) + uCyan * 0.4 * exp(-dd / 1.1);
        col += mix(uCyan, uBlue, smoothstep(0.0, 34.0, dd)) * lines * 0.78;
      }
      sFade = smoothstep(55.0, 115.0, p.y);
    #elif KIND == 2
      sFade = smoothstep(0.4, 4.0, p.y) * (1.0 - smoothstep(9.0, 17.0, p.y));
    #endif

    col += streams(p, yy) * sFade;
    // faint guide lines every 10 mm: a function of x only
    float gl = abs(fract(p.x / 10.0 + 0.5) - 0.5) * 10.0;
    col += uCyan * 0.03 * exp(-gl * gl / 0.01) * sFade;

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
      col += mix(uCyan * 0.3, uAmber * 0.7, amber) * lineX * dash * sFade;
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
    add += uCyan * 0.05 * exp(-depth / 3.0) * (0.55 + 0.45 * lit) * inside;
    float bv = 1.0 - smoothstep(0.0, 1.5, depth);
    if (lit > 0.0) add += mix(uCyan, vec3(1.0), 0.35) * 0.2 * lit * bv * inside * m;
    fill *= 1.0 - 0.4 * max(-lit, 0.0) * bv;

    // hex lattice, lit cells, scanlines and a slow sweep, all calm and faint
    float interior = smoothstep(0.6, 1.6, depth) * inside;
    vec4 hx = hexCell(vec2(p.x, yy));
    float hl = 1.0 - smoothstep(px * 0.5, px * 1.7, hx.x);
    float rnd = h21(vec2(floor(hx.z * 2.0 + 0.5), mod(floor(hx.w / 0.8660254 + 0.5), 24.0)));
    float litCell = step(0.9, rnd) * (0.5 + 0.5 * h11(rnd * 77.0));
    add += (uCyan * 0.05 * hl + mix(uBlue, uCyan, 0.4) * 0.04 * litCell * (1.0 - hl)) * interior;
    add += uCyan * 0.014 * (0.5 + 0.5 * sin(yy * TAU / 0.5)) * interior;
    float band = exp(-pow((fract(yy / uT * 2.0 + 0.15) - 0.5) * uT / 2.0 / 14.0, 2.0));
    add += uBlue * 0.035 * band * interior;

    // the frame: a bright core, a magenta fringe outside, a blue one inside, and glow
    float core = 1.0 - smoothstep(0.1 - px * 0.6, 0.1 + px * 0.8, abs(d));
    float fringe = exp(-pow((d - 0.42) / 0.17, 2.0));
    float fringeIn = exp(-pow((d + 0.46) / 0.2, 2.0));
    float outer = exp(-max(d, 0.0) / 1.7) * step(0.0, d);
    float inner = exp(-max(-d, 0.0) / 1.1) * step(d, 0.0);
    float line2 = 1.0 - smoothstep(0.05, 0.05 + px * 1.3, abs(d + 1.5));
    add += (vec3(0.85, 1.0, 0.98) * core + uMagenta * fringe * 0.55 + uBlue * fringeIn * 0.7
            + uCyan * (outer * 0.22 + inner * 0.2 + line2 * 0.2)) * m;

    // short ticks inside the straight vertical edges
    float vert = smoothstep(0.8, 0.98, abs(gr.x));
    float row = floor(yy / 3.0);
    float on = step(0.45, h21(vec2(mod(row, uT / 3.0), sign(gr.x) * 3.0 + float(i))));
    float ty = abs(fract(yy / 3.0) - 0.5) * 3.0;
    float tk = (1.0 - smoothstep(0.07, 0.07 + px * 1.3, ty)) * (1.0 - smoothstep(0.9, 1.0, depth))
             * step(0.35, depth) * vert * on;
    add += uCyan * 0.38 * tk * inside;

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
    add += mix(uCyan, vec3(1.0), 0.3) * br * 0.8;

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

// --------------------------------------------------------------- the holo crystal

const GLOW_FRAG = `
  precision highp float;
  uniform vec3 uCyan; uniform vec3 uBlue; uniform vec2 uBox; uniform float uMode;
  varying vec2 vL;
  void main() {
    float r = length(vL);
    float win = smoothstep(uBox.x, uBox.x * 0.6, abs(vL.x)) * smoothstep(uBox.y, uBox.y * 0.6, abs(vL.y));
    if (uMode < 0.5) win *= 1.0 - smoothstep(9.0, 19.0, r);
    vec3 c;
    if (uMode < 0.5) {
      c = uCyan * (exp(-r / 3.6) * 0.8 + exp(-r / 11.0) * 0.18) + uBlue * exp(-r / 20.0) * 0.1;
    } else {
      c = vec3(0.85, 1.0, 0.98) * exp(-pow(vL.y / 0.26, 2.0)) * exp(-abs(vL.x) / 30.0) * 0.9;
    }
    gl_FragColor = vec4(c * win, 1.0);
  }`;

const RING_FRAG = `
  precision highp float;
  #define TAU 6.2831853
  uniform vec3 uColor; uniform float uCount; uniform float uDuty; uniform float uPhase; uniform float uGain;
  varying vec2 vL;
  void main() {
    float a = atan(vL.y, vL.x) / TAU + 0.5;
    float seg = fract(a * uCount + uPhase);
    float on = smoothstep(0.0, 0.03, seg) * smoothstep(uDuty, uDuty - 0.04, seg);
    float head = 0.3 + 0.7 * (seg / uDuty);
    float v = on * head * uGain;
    gl_FragColor = vec4(uColor * v, 1.0);
  }`;

const CRYSTAL_FRAG = `
  precision highp float;
  uniform vec3 uCyan; uniform vec3 uBlue;
  varying vec3 vN;
  void main() {
    vec3 n = normalize(vN);
    float fres = pow(1.0 - abs(n.z), 2.0);
    float l = 0.5 + 0.5 * dot(n, normalize(vec3(-0.4, 0.6, 0.7)));
    vec3 c = mix(uBlue * 0.18, uCyan, l * l) * 0.75 + uCyan * fres * 0.8;
    gl_FragColor = vec4(c, 0.86);
  }`;

const localVertex = `
  varying vec2 vL;
  void main() { vL = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

function addCrystal(THREE, scene, v, cx, cy, hy) {
  const group = new THREE.Group();
  group.position.set(cx, -cy, 20);
  scene.add(group);

  const additive = (frag, uniforms, geo) => {
    const mat = new THREE.ShaderMaterial({
      vertexShader: localVertex,
      fragmentShader: frag,
      uniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    });
    return new THREE.Mesh(geo, mat);
  };

  // halo around the crystal and a light streak along the horizon
  const halo = additive(GLOW_FRAG, { uCyan: { value: v.cyan }, uBlue: { value: v.blue }, uBox: { value: new THREE.Vector2(20, 20) }, uMode: { value: 0 } }, new THREE.PlaneGeometry(40, 40));
  halo.renderOrder = 1;
  group.add(halo);
  const streak = additive(GLOW_FRAG, { uCyan: { value: v.cyan }, uBlue: { value: v.blue }, uBox: { value: new THREE.Vector2(65, 1.5) }, uMode: { value: 1 } }, new THREE.PlaneGeometry(130, 3));
  streak.position.set(0, -(hy - cy), 0);
  streak.renderOrder = 1;
  group.add(streak);

  // the crystal: flat-shaded facets, bright edges
  const ico = new THREE.IcosahedronGeometry(4.6, 0);
  const body = new THREE.Mesh(
    ico,
    new THREE.ShaderMaterial({
      vertexShader: 'varying vec3 vN; void main() { vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: CRYSTAL_FRAG,
      uniforms: { uCyan: { value: v.cyan }, uBlue: { value: v.blue } },
      transparent: true,
    }),
  );
  body.rotation.set(0.62, 0.5, 0.15);
  body.renderOrder = 2;
  group.add(body);
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(ico),
    new THREE.LineBasicMaterial({ color: 0xc8fff6, transparent: true, opacity: 0.95, depthTest: false }),
  );
  edges.rotation.copy(body.rotation);
  edges.renderOrder = 3;
  group.add(edges);
  const cage = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(7.4, 1)),
    new THREE.LineBasicMaterial({ color: 0x3cf2e0, transparent: true, opacity: 0.28, depthTest: false }),
  );
  cage.rotation.set(-0.3, 0.9, 0.4);
  cage.renderOrder = 3;
  group.add(cage);

  // orbit rings: dashed arcs that brighten towards one end
  const ring = (r, tube, rx, ry, rz, count, duty, phase, gain, color) => {
    const m = additive(
      RING_FRAG,
      { uColor: { value: color }, uCount: { value: count }, uDuty: { value: duty }, uPhase: { value: phase }, uGain: { value: gain } },
      new THREE.RingGeometry(r - tube, r + tube, 200, 1),
    );
    m.rotation.set(rx, ry, rz);
    m.renderOrder = 4;
    group.add(m);
    return m;
  };
  ring(15, 0.13, 1.2, 0.0, -0.1, 3, 0.7, 0.1, 1.0, v.cyan);
  const r2 = ring(23, 0.12, 1.36, 0.0, 0.08, 48, 0.4, 0.0, 0.7, v.blue);
  ring(10, 0.11, 0.55, 0.85, 0.3, 2, 0.8, 0.5, 0.9, v.cyan);

  // two small nodes riding the wide ring
  for (const [ang, col] of [[2.3, 0xffb547], [5.4, 0x3cf2e0]]) {
    const node = new THREE.Mesh(
      new THREE.SphereGeometry(0.5, 12, 8),
      new THREE.MeshBasicMaterial({ color: col, depthTest: false }),
    );
    node.position.set(Math.cos(ang) * 23, Math.sin(ang) * 23, 0);
    node.renderOrder = 5;
    r2.add(node);
  }
}

// ------------------------------------------------------------------- one spot

function drawSpot({ THREE, renderer, colors, variables }, kind, regionH) {
  const grid = readGrid(variables);
  const W = PAGE_W;
  const H = PAGE_H;
  const { inset, gap, headerTop, headerH, railW, pad, tile } = grid;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const v = {
    void: hexVec(THREE, colors, 'void', '#02070C'),
    sky: hexVec(THREE, colors, 'sky', '#072233'),
    panel: hexVec(THREE, colors, 'panel', '#041019'),
    cyan: hexVec(THREE, colors, 'cyan', '#3CF2E0'),
    blue: hexVec(THREE, colors, 'blue', '#4C8DFF'),
    magenta: hexVec(THREE, colors, 'magenta', '#FF4FA3'),
    amber: hexVec(THREE, colors, 'amber', '#FFB547'),
  };
  const base = () => ({
    uPx: { value: 1 / PPM },
    uSize: { value: new THREE.Vector2(W, regionH) },
    uYRef: { value: kind === 'cover' ? H : 0 },
    uT: { value: tile },
    uVoid: { value: v.void },
    uSky: { value: v.sky },
    uPanel: { value: v.panel },
    uCyan: { value: v.cyan },
    uBlue: { value: v.blue },
    uMagenta: { value: v.magenta },
    uAmber: { value: v.amber },
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const quad = () => new THREE.PlaneGeometry(W, regionH);

  const kindId = kind === 'cover' ? 0 : kind === 'strip' ? 1 : 2;
  const horizon = 22;
  const env = new THREE.Mesh(
    quad(),
    new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: ENV_FRAG,
      defines: { KIND: kindId },
      uniforms: { ...base(), uHorizon: { value: horizon } },
    }),
  );
  env.position.set(W / 2, -regionH / 2, 0);
  env.renderOrder = 0;
  scene.add(env);

  if (kind === 'cover') addCrystal(THREE, scene, v, W / 2, 13.5, horizon);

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
    alpha.push(0.8, 0.9, 0.9);
  } else if (kind === 'strip') {
    const top = -100;
    const bottom = regionH + 100;
    rect.push(R(inset, top, mainX1, bottom), R(railX0, top, W - inset, bottom));
    ch.push(R(0, 0, 0, 0), R(0, 0, 0, 0));
    notch.push(none, none);
    tab.push(none, none);
    br.push(none, none);
    alpha.push(0.9, 0.9);
  } else {
    const end = pad;
    rect.push(R(inset, -100, mainX1, end), R(railX0, -100, W - inset, end));
    ch.push(R(0, 0, 5, 2), R(0, 0, 2, 5));
    notch.push(none, none);
    tab.push(none, none);
    br.push(R(0, 0, 1, 1), R(0, 0, 1, 1));
    alpha.push(0.9, 0.9);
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
        ...base(),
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
    height: 648,
    format: 'jpeg',
    as: 'background',
    draw: (args) => drawSpot(args, 'strip', 648 / PPM),
  },
  foot: {
    width: 1260,
    height: 132,
    format: 'jpeg',
    as: 'img',
    draw: (args) => drawSpot(args, 'foot', 132 / PPM),
  },
};
