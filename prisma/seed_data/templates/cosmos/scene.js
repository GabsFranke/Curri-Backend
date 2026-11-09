// Cosmos: deep space, built in shaders. Three spots share one set of numbers
// (layout.grid for the foot height, the "3D" group variables.scene for every look setting,
// and colors.background.page as the void, in style-variables.json, which the CSS reads too):
//   cover  page 1, opaque JPEG: a domain-warped nebula with dark dust lanes, a star
//          field of every colour temperature, a few bright stars with diffraction
//          spikes, and a banded gas giant with rings, a soft terminator and a
//          ray-marched atmosphere. The nebula is dimmed behind the header text.
//   strip  pages 2 and later, a full-page tile that repeats down the page: the same
//          space, fainter, with a nebula and stars that are periodic in y with a
//          period of exactly one tile, so the tile's top meets its bottom and the
//          cover's calm foot meets the strip's calm head.
//   foot   a PNG with alpha at the end of the content: the dark limb of a planet
//          rising along the bottom, with a thin glowing atmosphere line. It fades
//          in over whatever star field is under it and ends in the page colour.
// Everything is orthographic, in millimetres of the A4 page.

const PAGE_W = 210;
const PAGE_H = 297;

const num = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

const pick = (colors, group, key, fallback) => {
  const v = colors && colors[group] && colors[group][key];
  return typeof v === 'string' && v ? v : fallback;
};

const grid = (variables) => {
  const g = (variables && variables.layout && variables.layout.grid) || {};
  return { footH: num(g.foot_height, 28) };
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// The "3D" settings (variables.scene), each with a fallback, in the shape the builders below
// read: colours as colors.scene.<key>. The void is the page colour, which the foot ends in.
const adapt = (variables) => {
  const s = (variables && variables.scene) || {};
  const g = (name) => s[name] || {};
  const c = (name, key, fallback) => {
    const v = g(name)[key];
    return typeof v === 'string' && v.trim() ? v.trim() : fallback;
  };
  const page = variables && variables.colors && variables.colors.background && variables.colors.background.page;
  return {
    scene: {
      void: typeof page === 'string' && page ? page : '#04050D',
      violet: c('nebula', 'violet', '#5B2A9E'),
      magenta: c('nebula', 'magenta', '#B3338F'),
      teal: c('nebula', 'teal', '#1F8FA6'),
      gold: c('nebula', 'gold', '#E8893A'),
      planet_light: c('planet', 'light_color', '#F0D9AE'),
      planet_mid: c('planet', 'mid_color', '#C58B5A'),
      planet_dark: c('planet', 'dark_color', '#6E3F33'),
      atmosphere: c('planet', 'atmosphere_color', '#69C9FF'),
      atmosphere_warm: c('planet', 'sunset_color', '#FF9A63'),
      ring: c('planet', 'ring_color', '#D7BC8E'),
      star_cool: c('stars', 'cool_color', '#A9C4FF'),
      star_warm: c('stars', 'warm_color', '#FFD2A0'),
    },
  };
};

// The numeric and on/off settings: nebula brightness, planet size, rings, star density.
const options = (variables) => {
  const s = (variables && variables.scene) || {};
  const g = (name) => s[name] || {};
  const ringsValue = g('planet').rings;
  return {
    brightness: clamp(num(g('nebula').brightness, 80) / 100, 0, 1.5),
    planetSize: clamp(num(g('planet').size, 35), 4, 80),
    rings: !(ringsValue === false || ringsValue === 'false'),
    density: clamp(num(g('stars').density, 60) / 100, 0, 1.2) / 0.6,
  };
};

const rng = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const VERTEX_PAGE = `
  varying vec2 vP;
  varying vec2 vUv;
  varying vec3 vW;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vW = wp.xyz;
    vP = vec2(wp.x, ${PAGE_H.toFixed(1)} - wp.y);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

// Value noise on a lattice that wraps in y after `per` cells, so a field built from
// it repeats exactly when y moves by per cells.
const NOISE = `
  float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p, float per) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    float y0 = mod(i.y, per); float y1 = mod(i.y + 1.0, per);
    float a = hash21(vec2(i.x, y0)); float b = hash21(vec2(i.x + 1.0, y0));
    float c = hash21(vec2(i.x, y1)); float d = hash21(vec2(i.x + 1.0, y1));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float fbm(vec2 p, float per) {
    float v = 0.0; float a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * vnoise(p, per); p = p * 2.0 + vec2(3.1, 1.7); per *= 2.0; a *= 0.5; }
    return v / 0.96875;
  }`;

const NEBULA_FRAG = `
  precision highp float;
  uniform float uScale; uniform float uPer; uniform float uStrength;
  uniform vec4 uCalm; uniform float uCalmAmt;
  uniform float uSeam; uniform float uFoot;
  uniform vec3 uVoid; uniform vec3 uViolet; uniform vec3 uMagenta; uniform vec3 uTeal; uniform vec3 uGold;
  varying vec2 vP;
  ${NOISE}
  void main() {
    vec2 p = vP / uScale;
    vec2 q = vec2(fbm(p, uPer), fbm(p + vec2(5.2, 1.3), uPer));
    float f = fbm(p + 2.6 * q + vec2(1.7, 9.2), uPer);
    float d = smoothstep(0.30, 0.86, f);
    float body = d * d * (1.6 - 0.6 * d);
    vec3 hue = mix(uViolet, uMagenta, smoothstep(0.35, 0.75, q.x));
    vec3 neb = hue * body * 1.25;
    neb += uTeal * smoothstep(0.45, 0.9, q.y) * d * 0.85;
    neb += uGold * smoothstep(0.55, 0.95, f * q.y * 1.9) * d * 0.95;
    float lane = smoothstep(0.46, 0.64, fbm(p * 2.0 + vec2(-4.1, 6.6) + 1.5 * q, uPer * 2.0));
    neb *= 1.0 - 0.82 * lane * smoothstep(0.05, 0.45, d + 0.15);
    // dim the nebula behind the header text
    vec2 e = smoothstep(vec2(0.0), vec2(26.0), min(vP - uCalm.xy, uCalm.zw - vP));
    neb *= 1.0 - uCalmAmt * e.x * e.y;
    // the strip fades to nothing at its seam so it meets the cover's calm foot
    float s = sin(3.14159265 * vP.y / ${PAGE_H.toFixed(1)});
    neb *= mix(1.0, s * s, uSeam);
    // the cover fades out towards its foot
    neb *= mix(1.0, 1.0 - smoothstep(0.42, 0.9, vP.y / ${PAGE_H.toFixed(1)}), uFoot);
    vec3 col = uVoid + neb * uStrength;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`;

const buildNebula = (THREE, colors, o) => {
  const c = (key, fallback) => new THREE.Color(pick(colors, 'scene', key, fallback));
  const material = new THREE.ShaderMaterial({
    depthWrite: false,
    fog: false,
    vertexShader: VERTEX_PAGE,
    fragmentShader: NEBULA_FRAG,
    uniforms: {
      uScale: { value: PAGE_H / 4 },
      uPer: { value: o.per },
      uStrength: { value: o.strength },
      uCalm: { value: new THREE.Vector4(0, 4, 126, 80) },
      uCalmAmt: { value: o.calm },
      uSeam: { value: o.seam },
      uFoot: { value: o.foot },
      uVoid: { value: c('void', '#04050D') },
      uViolet: { value: c('violet', '#5B2A9E') },
      uMagenta: { value: c('magenta', '#B3338F') },
      uTeal: { value: c('teal', '#1F8FA6') },
      uGold: { value: c('gold', '#E8893A') },
    },
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(PAGE_W, PAGE_H), material);
  mesh.position.set(PAGE_W / 2, PAGE_H / 2, -100);
  return mesh;
};

// ------------------------------------------------------------------- stars

const starColor = (THREE, colors, rand) => {
  const cool = new THREE.Color(pick(colors, 'scene', 'star_cool', '#A9C4FF'));
  const warm = new THREE.Color(pick(colors, 'scene', 'star_warm', '#FFD2A0'));
  const white = new THREE.Color('#FFFFFF');
  const t = rand();
  const c = new THREE.Color();
  if (t < 0.28) c.copy(cool).lerp(white, rand() * 0.5);
  else if (t < 0.7) c.copy(white).lerp(rand() < 0.5 ? cool : warm, rand() * 0.25);
  else c.copy(warm).lerp(white, rand() * 0.35);
  return c;
};

// tiers: [count, minPx, maxPx, minBright, maxBright, sizePower]. A star is kept with
// a probability that follows a soft diagonal band, like the plane of a galaxy.
// With wrapY, stars near the top or bottom edge are copied to the other side, so the
// field repeats at the tile height.
const buildStars = (THREE, colors, { seed, tiers, wrapY, pxScale = 1, density = 1, avoid = [], band = [0.55, 0.45] }) => {
  const rand = rng(seed);
  const pos = [];
  const size = [];
  const col = [];
  const margin = 4;
  const bandDensity = (x, y) => {
    const u = (x / PAGE_W - 0.5) * 0.9 + (y / PAGE_H - 0.5) * 0.45;
    const d = Math.abs(u + 0.05);
    return band[0] + band[1] * Math.exp(-d * d * 14);
  };
  const add = (x, y, px, bright, c) => {
    pos.push(x, PAGE_H - y, -50);
    size.push(px * pxScale);
    col.push(c.r * bright, c.g * bright, c.b * bright);
  };
  for (const [baseCount, minPx, maxPx, minB, maxB, pw] of tiers) {
    const count = Math.round(baseCount * density);
    let placed = 0;
    let guard = 0;
    while (placed < count && guard++ < count * 40) {
      const x = rand() * PAGE_W;
      const y = rand() * PAGE_H;
      if (rand() > bandDensity(x, y)) continue;
      if (avoid.some(([ax, ay, ar]) => (x - ax) ** 2 + (y - ay) ** 2 < ar * ar)) continue;
      const k = Math.pow(rand(), pw);
      const px = minPx + (maxPx - minPx) * k;
      const bright = minB + (maxB - minB) * (0.35 + 0.65 * k) * (0.6 + 0.4 * rand());
      const c = starColor(THREE, colors, rand);
      add(x, y, px, bright, c);
      if (wrapY && y < margin) add(x, y + PAGE_H, px, bright, c);
      if (wrapY && y > PAGE_H - margin) add(x, y - PAGE_H, px, bright, c);
      placed++;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
  geometry.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    vertexShader: `
      attribute float aSize; attribute vec3 aColor; varying vec3 vC;
      void main() {
        vC = aColor; gl_PointSize = aSize;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec3 vC;
      void main() {
        vec2 c = gl_PointCoord - 0.5; float r = length(c) * 2.0;
        float core = exp(-r * r * 7.0);
        float halo = exp(-r * 3.4) * 0.22 * (1.0 - smoothstep(0.7, 1.0, r));
        gl_FragColor = vec4(vC * (core + halo), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Points(geometry, material);
};

// A bright star: a soft glow with long cross spikes and short diagonal ones.
const spikeStar = (THREE, colors, x, y, sizeMm, tint) => {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    uniforms: { uTint: { value: new THREE.Color(tint) } },
    vertexShader: VERTEX_PAGE,
    fragmentShader: `
      uniform vec3 uTint; varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0; float r = length(p);
        float glow = 0.38 / (1.0 + r * r * 170.0) + 0.06 * exp(-r * 9.0);
        float sh = exp(-abs(p.y) * 90.0) * exp(-abs(p.x) * 4.5) + exp(-abs(p.x) * 90.0) * exp(-abs(p.y) * 4.5);
        vec2 q = vec2(p.x + p.y, p.x - p.y) * 0.7071;
        float sh2 = 0.3 * (exp(-abs(q.y) * 110.0) * exp(-abs(q.x) * 10.0) + exp(-abs(q.x) * 110.0) * exp(-abs(q.y) * 10.0));
        float fade = 1.0 - smoothstep(0.3, 0.95, r);
        vec3 c = uTint * (glow + sh + sh2) * fade + vec3(1.0) * 0.9 / (1.0 + r * r * 900.0);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(sizeMm, sizeMm), material);
  mesh.position.set(x, PAGE_H - y, -45);
  return mesh;
};

// ------------------------------------------------------------------- planet

const NOISE3 = `
  float hash31(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
  float vnoise3(vec3 p) {
    vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm3(vec3 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 5; i++) { v += a * vnoise3(p); p = p * 2.07 + 11.1; a *= 0.5; } return v / 0.96875; }`;

const buildPlanet = (THREE, colors, o) => {
  const c = (key, fallback) => new THREE.Color(pick(colors, 'scene', key, fallback));
  const group = new THREE.Group();
  const center = new THREE.Vector3(o.x, PAGE_H - o.y, 0);
  const sun = o.sun.clone().normalize();

  const planet = new THREE.Mesh(
    new THREE.SphereGeometry(1, 96, 64),
    new THREE.ShaderMaterial({
      fog: false,
      uniforms: {
        uSun: { value: sun },
        uLight: { value: c('planet_light', '#F0D9AE') },
        uMid: { value: c('planet_mid', '#C58B5A') },
        uDark: { value: c('planet_dark', '#6E3F33') },
        uWarm: { value: c('atmosphere_warm', '#FF9A63') },
      },
      vertexShader: `
        varying vec3 vObj; varying vec3 vN;
        void main() {
          vObj = position;
          vN = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uSun; uniform vec3 uLight; uniform vec3 uMid; uniform vec3 uDark; uniform vec3 uWarm;
        varying vec3 vObj; varying vec3 vN;
        ${NOISE3}
        void main() {
          vec3 n = normalize(vN); vec3 o = normalize(vObj);
          float warp = fbm3(o * vec3(2.5, 11.0, 2.5) + vec3(0.0, 0.0, 1.3));
          float band = sin(o.y * 15.0 + warp * 3.4 + 0.6 * sin(o.y * 33.0)) * 0.5 + 0.5;
          float fine = fbm3(o * vec3(5.0, 38.0, 5.0));
          vec3 col = mix(uDark, uMid, smoothstep(0.2, 0.8, band));
          col = mix(col, uLight, smoothstep(0.62, 1.0, band * 0.7 + fine * 0.5) * 0.5);
          col *= 0.8 + 0.4 * fine;
          float storm = distance(o, normalize(vec3(0.35, -0.28, 0.9)));
          col = mix(col, uDark * 1.3, smoothstep(0.2, 0.06, storm) * 0.55);
          float ndl = dot(n, uSun);
          float lit = smoothstep(-0.1, 0.55, ndl);
          vec3 c = col * lit * 0.8;
          c += uWarm * exp(-pow(ndl / 0.13, 2.0)) * 0.2 * col;
          c += col * 0.03 * vec3(0.55, 0.65, 1.0);
          c *= 0.5 + 0.5 * pow(max(n.z, 0.0), 0.35);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    }),
  );
  planet.scale.setScalar(o.r);
  planet.rotation.z = 0.28;
  planet.position.copy(center);
  group.add(planet);

  // Rings: banded, with a gap, lit from the sun side, and cut by the planet's shadow.
  const ringRot = new THREE.Euler(1.3, 0, -0.2);
  const ringNormal = new THREE.Vector3(0, 0, 1).applyEuler(ringRot);
  const inner = o.r * 1.38;
  const outer = o.r * 1.85;
  const ringMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
    uniforms: {
      uSun: { value: sun },
      uCenter: { value: center },
      uR: { value: o.r },
      uInner: { value: inner },
      uOuter: { value: outer },
      uNormal: { value: ringNormal },
      uColor: { value: c('ring', '#D7BC8E') },
    },
    vertexShader: `
      varying vec3 vL; varying vec3 vWp;
      void main() {
        vL = position;
        vWp = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWp, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uSun; uniform vec3 uCenter; uniform float uR; uniform float uInner; uniform float uOuter;
      uniform vec3 uNormal; uniform vec3 uColor;
      varying vec3 vL; varying vec3 vWp;
      float h1(float x) { return fract(sin(x * 91.3458) * 47453.5453); }
      float n1(float x) { float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
      void main() {
        float t = (length(vL.xy) - uInner) / (uOuter - uInner);
        float dens = 0.35 + 0.65 * (0.55 * n1(t * 46.0) + 0.3 * n1(t * 150.0) + 0.15 * n1(t * 420.0));
        dens *= 1.0 - 0.92 * smoothstep(0.03, 0.0, abs(t - 0.64));
        dens *= 1.0 - 0.5 * smoothstep(0.02, 0.0, abs(t - 0.3));
        dens *= smoothstep(0.0, 0.06, t) * smoothstep(1.0, 0.9, t);
        float tt = dot(uCenter - vWp, uSun);
        vec3 closest = vWp + uSun * tt - uCenter;
        float shadow = tt > 0.0 ? smoothstep(uR * 0.97, uR * 1.05, length(closest)) : 1.0;
        float lit = 0.4 + 0.6 * abs(dot(uNormal, uSun));
        vec3 col = uColor * (0.55 + 0.6 * dens) * lit * (0.1 + 0.9 * shadow);
        gl_FragColor = vec4(col, dens * 0.92);
        #include <colorspace_fragment>
      }`,
  });
  if (o.rings) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 160, 1), ringMat);
    ring.position.copy(center);
    ring.rotation.copy(ringRot);
    group.add(ring);
  }

  // Atmosphere: a ray march through a thin shell with exponential density, added on
  // top. It brightens on the sun side, goes warm near the terminator, and glows
  // beyond the limb as well as inside it.
  const shell = 1.2;
  const atmosphere = new THREE.Mesh(
    new THREE.PlaneGeometry(o.r * shell * 2.2, o.r * shell * 2.2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      uniforms: {
        uSun: { value: sun },
        uCenter: { value: center },
        uR: { value: o.r },
        uAtm: { value: c('atmosphere', '#69C9FF') },
        uWarm: { value: c('atmosphere_warm', '#FF9A63') },
      },
      vertexShader: VERTEX_PAGE,
      fragmentShader: `
        uniform vec3 uSun; uniform vec3 uCenter; uniform float uR; uniform vec3 uAtm; uniform vec3 uWarm;
        varying vec3 vW;
        void main() {
          vec2 rel = (vW.xy - uCenter.xy) / uR;
          float d = length(rel);
          float Ra = ${shell.toFixed(3)};
          if (d >= Ra) discard;
          float zs = sqrt(Ra * Ra - d * d);
          float zEnd = d < 1.0 ? sqrt(1.0 - d * d) : -zs;
          float len = zs - zEnd;
          vec3 acc = vec3(0.0);
          for (int i = 0; i < 14; i++) {
            float t = (float(i) + 0.5) / 14.0;
            vec3 p = vec3(rel, zs - len * t);
            float h = max(length(p) - 1.0, 0.0);
            float dens = exp(-h / 0.04);
            vec3 up = normalize(p);
            float s = dot(up, uSun);
            float sunT = smoothstep(-0.3, 0.7, s);
            vec3 sc = mix(uAtm, uWarm, exp(-pow(s / 0.25, 2.0)) * 0.85);
            acc += sc * dens * sunT * (len / 14.0) * 3.4;
          }
          gl_FragColor = vec4(acc, 1.0);
          #include <colorspace_fragment>
        }`,
    }),
  );
  atmosphere.position.set(center.x, center.y, 60);
  atmosphere.renderOrder = 10;
  group.add(atmosphere);
  return group;
};

// ------------------------------------------------------------------- glass panels

// Parses #hex or rgba(r, g, b, a) into a THREE.Color and an alpha.
const parseColor = (THREE, text, fallback) => {
  const s = typeof text === 'string' ? text.trim() : '';
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(s);
  if (m) {
    const color = new THREE.Color().setRGB(+m[1] / 255, +m[2] / 255, +m[3] / 255, THREE.SRGBColorSpace);
    return { color, alpha: m[4] === undefined ? 1 : Math.min(1, +m[4]) };
  }
  if (/^#[0-9a-f]{3,8}$/i.test(s)) return { color: new THREE.Color(s.slice(0, 7)), alpha: 1 };
  return parseColor(THREE, fallback, '#000000');
};

// The two dark glass panels of a page (a wide one and a narrow one), as rounded boxes with a thin
// edge, in the same positions the CSS lays the text on: layout.grid inset, gap, rail width,
// panel radius, foot height, and, on page 1, the header height. Both panels run from the same top
// to the same bottom, whatever the content, so every page shows equal panels down to the foot.
const buildPanels = (THREE, variables, firstPage, mmPerPx) => {
  const g = (variables && variables.layout && variables.layout.grid) || {};
  const inset = num(g.inset, 9);
  const gap = num(g.gap, 6);
  const rail = num(g.rail_width, 60);
  const radius = num(g.panel_radius, 3);
  const footH = num(g.foot_height, 28);
  const header = num(g.header_height, 72);
  const bg = (variables && variables.colors && variables.colors.background) || {};
  const theme = (variables && variables.colors && variables.colors.theme) || {};
  const fill = parseColor(THREE, bg.panel, 'rgba(6, 8, 22, 0.8)');
  const edge = parseColor(THREE, theme.panel_edge, 'rgba(143, 220, 255, 0.28)');
  const top = firstPage ? header + inset : inset;
  const bottom = PAGE_H - footH;
  const mainX0 = inset;
  const mainX1 = PAGE_W - inset - rail - gap;
  const sideX0 = PAGE_W - inset - rail;
  const sideX1 = PAGE_W - inset;
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    fog: false,
    uniforms: {
      uFill: { value: new THREE.Vector4(fill.color.r, fill.color.g, fill.color.b, fill.alpha) },
      uEdge: { value: new THREE.Vector4(edge.color.r, edge.color.g, edge.color.b, edge.alpha) },
      uBox1: { value: new THREE.Vector4(mainX0, top, mainX1, bottom) },
      uBox2: { value: new THREE.Vector4(sideX0, top, sideX1, bottom) },
      uRadius: { value: radius },
      uPx: { value: mmPerPx },
    },
    vertexShader: VERTEX_PAGE,
    fragmentShader: `
      uniform vec4 uFill; uniform vec4 uEdge; uniform vec4 uBox1; uniform vec4 uBox2;
      uniform float uRadius; uniform float uPx;
      varying vec2 vP;
      float sdBox(vec2 p, vec4 b, float r) {
        vec2 c = (b.xy + b.zw) * 0.5; vec2 h = (b.zw - b.xy) * 0.5;
        vec2 q = abs(p - c) - h + r;
        return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
      }
      void main() {
        float d = min(sdBox(vP, uBox1, uRadius), sdBox(vP, uBox2, uRadius));
        float aa = uPx;
        float inside = 1.0 - smoothstep(-aa, 0.0, d);
        float rim = (1.0 - smoothstep(0.0, aa * 1.6, abs(d + 0.13))) ;
        vec4 col = vec4(uFill.rgb, uFill.a * inside);
        float ea = clamp(uEdge.a * rim * step(d, 0.05), 0.0, 1.0);
        vec3 rgb = mix(col.rgb, uEdge.rgb, ea / max(ea + col.a * (1.0 - ea), 0.0001));
        float a = ea + col.a * (1.0 - ea);
        gl_FragColor = vec4(rgb, a);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(PAGE_W, PAGE_H), material);
  mesh.position.set(PAGE_W / 2, PAGE_H / 2, 20);
  mesh.renderOrder = 5;
  return mesh;
};

// ------------------------------------------------------------------- the foot

const buildFoot = (THREE, colors, footH) => {
  const c = (key, fallback) => new THREE.Color(pick(colors, 'scene', key, fallback));
  const material = new THREE.ShaderMaterial({
    blending: THREE.NoBlending,
    fog: false,
    uniforms: {
      uVoid: { value: c('void', '#04050D') },
      uAtm: { value: c('atmosphere', '#69C9FF') },
      uWarm: { value: c('atmosphere_warm', '#FF9A63') },
      uViolet: { value: c('violet', '#5B2A9E') },
      uH: { value: footH },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 uVoid; uniform vec3 uAtm; uniform vec3 uWarm; uniform vec3 uViolet; uniform float uH;
      varying vec2 vUv;
      void main() {
        float W = ${PAGE_W.toFixed(1)};
        vec2 p = vec2(vUv.x * W, (1.0 - vUv.y) * uH);   // mm, y down from the foot's top
        // The limb of a very large planet: a circle whose top sits a third of the way down.
        float Rf = 520.0;
        vec2 ctr = vec2(W * 0.5, uH * 0.32 + Rf);
        float dd = length(p - ctr) - Rf;                  // above the arc > 0, inside the planet < 0
        float arcY = ctr.y - sqrt(Rf * Rf - (p.x - ctr.x) * (p.x - ctr.x));
        // The sun-lit stretch of the limb
        float sunx = exp(-pow((p.x - W * 0.34) / (W * 0.3), 2.0));
        float lit = 0.22 + 0.78 * sunx;
        float outside = max(dd, 0.0);
        float glow = exp(-outside / 1.1) * 0.9 + exp(-outside / 5.5) * 0.4;
        float line = exp(-pow(dd / 0.28, 2.0));
        vec3 glowCol = mix(uAtm, uWarm, smoothstep(0.55, 1.0, sunx) * 0.55);
        float inner = exp(-max(-dd, 0.0) / 2.6) * 0.5;
        vec3 body = uVoid + glowCol * inner * lit * 0.22 + uViolet * 0.05 * exp(-max(-dd, 0.0) / 9.0);
        // everything settles into the page colour over the last 7 mm, so the foot ends with no edge
        float endF = smoothstep(uH - 7.0, uH - 0.3, p.y);
        body = mix(body, uVoid, endF);
        float aSpace = 0.82 * smoothstep(0.0, 1.0, p.y / max(arcY, 1.0));
        float aBody = 1.0;
        float onBody = smoothstep(0.12, -0.12, dd);
        float a = mix(aSpace, aBody, onBody);
        a = mix(a, 1.0, endF);
        vec3 base = mix(uVoid, body, onBody);
        base = mix(base, uVoid, endF);
        float gA = clamp((glow * 0.55 + line * 1.2) * lit, 0.0, 1.0) * smoothstep(-0.4, 0.05, dd + 0.2) * (1.0 - endF);
        vec3 gC = mix(glowCol, vec3(1.0), line * 0.55);
        float A = gA + a * (1.0 - gA);
        vec3 C = A > 0.0001 ? (gC * gA + base * a * (1.0 - gA)) / A : base;
        gl_FragColor = vec4(C, 1.0);
        #include <colorspace_fragment>
        gl_FragColor = vec4(gl_FragColor.rgb * A, A);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(PAGE_W, footH), material);
  mesh.position.set(PAGE_W / 2, footH / 2, 0);
  return mesh;
};

// ------------------------------------------------------------------- the spots

const orthoPage = (THREE, w, h) => {
  const camera = new THREE.OrthographicCamera(0, w, h, 0, 1, 700);
  camera.position.set(0, 0, 200);
  return camera;
};

export default {
  cover: {
    width: 1240,
    height: 1754,
    format: 'jpeg',
    as: 'img',
    draw({ THREE, variables, width }) {
      const colors = adapt(variables);
      const opt = options(variables);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(pick(colors, 'scene', 'void', '#04050D'));

      scene.add(buildNebula(THREE, colors, { per: 1000, strength: opt.brightness, calm: 0.8, seam: 0, foot: 1 }));

      const keepClear = [[58, 38, 60]];
      scene.add(
        buildStars(THREE, colors, {
          seed: 11,
          wrapY: false,
          pxScale: width / 1654,
          density: opt.density,
          avoid: keepClear,
          tiers: [
            [5200, 1.4, 2.6, 0.18, 0.6, 1.6],
            [900, 2.4, 4.6, 0.35, 0.85, 1.8],
            [70, 4.4, 8.5, 0.6, 1.1, 1.5],
          ],
        }),
      );
      const bright = [
        [196, 90, 22, '#CFE0FF'],
        [96, 74, 13, '#FFE6C8'],
        [14, 122, 12, '#BFD4FF'],
        [182, 160, 15, '#FFD9B0'],
        [58, 204, 11, '#C9DCFF'],
        [199, 236, 17, '#E2ECFF'],
        [26, 262, 10, '#FFDDBA'],
      ];
      for (const [x, y, s, tint] of bright) scene.add(spikeStar(THREE, colors, x, y, s, tint));

      scene.add(buildPlanet(THREE, colors, { x: 176, y: 42, r: opt.planetSize, rings: opt.rings, sun: new THREE.Vector3(-0.8, 0.28, 0.52) }));
      scene.add(buildPanels(THREE, variables, true, PAGE_W / width));

      return { scene, camera: orthoPage(THREE, PAGE_W, PAGE_H) };
    },
  },

  strip: {
    width: 1240,
    height: 1754,
    format: 'jpeg',
    as: 'background',
    draw({ THREE, variables, width }) {
      const colors = adapt(variables);
      const opt = options(variables);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(pick(colors, 'scene', 'void', '#04050D'));
      scene.add(buildNebula(THREE, colors, { per: 4, strength: opt.brightness * 0.775, calm: 0, seam: 1, foot: 0 }));
      scene.add(
        buildStars(THREE, colors, {
          seed: 29,
          wrapY: true,
          pxScale: width / 1654,
          density: opt.density,
          tiers: [
            [5200, 1.4, 2.6, 0.18, 0.6, 1.6],
            [900, 2.4, 4.6, 0.35, 0.85, 1.8],
            [40, 4.4, 8.0, 0.6, 1.0, 1.5],
          ],
        }),
      );
      for (const [x, y, s, tint] of [
        [40, 64, 12, '#CFE0FF'],
        [172, 138, 15, '#FFDDB8'],
        [94, 214, 10, '#C9DCFF'],
        [196, 256, 9, '#E4EEFF'],
      ]) {
        scene.add(spikeStar(THREE, colors, x, y, s, tint));
      }
      scene.add(buildPanels(THREE, variables, false, PAGE_W / width));
      return { scene, camera: orthoPage(THREE, PAGE_W, PAGE_H) };
    },
  },

  foot: {
    width: 840,
    // 4 pixels per mm, as tall as layout.grid.foot_height
    height: ({ variables }) => clamp(Math.round(grid(variables).footH * 4), 16, 2400),
    format: 'png',
    as: 'img',
    draw({ THREE, variables }) {
      const colors = adapt(variables);
      const { footH } = grid(variables);
      const scene = new THREE.Scene();
      scene.add(buildFoot(THREE, colors, footH));
      return { scene, camera: orthoPage(THREE, PAGE_W, footH) };
    },
  },
};
