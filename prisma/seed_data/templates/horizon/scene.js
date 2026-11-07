// Horizon: a dawn landscape. Two spots share one set of numbers (layout.sizing and
// colors.scene in style-variables.json, which the CSS reads too):
//   cover  page 1, opaque JPEG. A gradient sky with a low sun, six layers of faceted
//          mountains fading into fog, and a rock wall down the left edge that
//          emerges from the mist under the landscape.
//   strip  the same rock wall as a tile that repeats without a seam, for pages 2 and on.
// Everything is orthographic and front-on, like layers of relief, so the wall in
// the cover and the strip are literally the same geometry under the same lights.
// The wall is periodic in y with a period of exactly one page, so the tile's top
// meets its bottom, and the cover's bottom meets the strip's top.

const PX_PER_MM = 1654 / 210;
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

const sizing = (variables) => {
  const s = (variables && variables.layout && variables.layout.sizing) || {};
  return {
    bandWidth: num(s.band_width, 16),
    stripWidth: num(s.strip_width, 22),
    horizon: num(s.horizon, 70),
    fadeStart: num(s.fade_start, 80),
    landscapeHeight: num(s.landscape_height, 114),
    bandMist: num(s.band_mist, 26),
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

// A deterministic hash in [0, 1) of two integers, used so the wall repeats exactly.
const hash2 = (a, b, seed = 0) => {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(seed | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

const flatMaterial = (THREE, extra = {}) =>
  new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0, ...extra });

// A plane that fades one colour in y (page millimetres, y down). alpha runs from
// alphaTop at yTop to alphaBottom at yBottom, smoothly.
const fadePlane = (THREE, { x0, x1, yTop, yBottom, alphaTop, alphaBottom, color, z }) => {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uTop: { value: yTop },
      uBottom: { value: yBottom },
      uA0: { value: alphaTop },
      uA1: { value: alphaBottom },
    },
    vertexShader: 'varying float vY; void main(){ vY = (modelMatrix * vec4(position,1.0)).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform vec3 uColor; uniform float uTop; uniform float uBottom; uniform float uA0; uniform float uA1;
      varying float vY;
      void main(){
        float py = ${PAGE_H.toFixed(1)} - vY;
        float t = smoothstep(0.0, 1.0, clamp((py - uTop) / (uBottom - uTop), 0.0, 1.0));
        gl_FragColor = vec4(uColor, mix(uA0, uA1, t));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, yBottom - yTop), material);
  mesh.position.set((x0 + x1) / 2, PAGE_H - (yTop + yBottom) / 2, z);
  return mesh;
};

const addLights = (THREE, scene) => {
  scene.add(new THREE.HemisphereLight(0xb7c8dc, 0x4a3b42, 1.15));
  const sun = new THREE.DirectionalLight(0xffd9b0, 2.7);
  sun.position.set(90, 45, 70);
  scene.add(sun);
  const cool = new THREE.DirectionalLight(0x7f9fc4, 0.7);
  cool.position.set(-80, 30, 60);
  scene.add(cool);
};

// ---------------------------------------------------------------- the rock wall

// Rows are 3 mm; 99 of them make exactly one page. Every random value comes from
// hash2(row mod 99, ...), so the tile repeats.
const ROWS = 99;
const ROW_H = PAGE_H / ROWS;

const buildWall = (THREE, colors, bandWidth, clipPlanes) => {
  const dark = new THREE.Color(pick(colors, 'scene', 'rock_dark', '#1B2D45'));
  const mid = new THREE.Color(pick(colors, 'scene', 'rock_mid', '#2F4A63'));
  const light = new THREE.Color(pick(colors, 'scene', 'rock_light', '#4C6A80'));
  const warm = new THREE.Color(pick(colors, 'scene', 'rock_warm', '#7A5A55'));
  const ember = new THREE.Color(pick(colors, 'scene', 'rock_ember', '#E27B3E'));
  const palette = [dark, mid, light, mid, warm, dark, light, mid, dark];

  // Strata: runs of rows of varying thickness that add up to exactly ROWS.
  const rand = rng(7);
  const strata = [];
  let used = 0;
  let k = 0;
  while (used < ROWS) {
    const left = ROWS - used;
    const thick = left <= 9 ? left : 3 + Math.floor(rand() * 6);
    strata.push({
      start: used,
      end: used + thick,
      color: palette[k % palette.length].clone(),
      z: (rand() - 0.5) * 7,
      ember: false,
    });
    used += thick;
    k++;
  }
  // One thin ember seam, lit like a layer the dawn has caught.
  const seam = strata[Math.floor(strata.length * 0.55)];
  seam.color = ember.clone().lerp(dark, 0.45);
  seam.ember = true;
  seam.z += 1.5;

  const stratumOf = (row) => {
    const r = ((row % ROWS) + ROWS) % ROWS;
    return strata.find((s) => r >= s.start && r < s.end);
  };

  const COLS = 7;
  const nodeCache = new Map();
  const node = (row, col) => {
    const key = row * 16 + col;
    if (nodeCache.has(key)) return nodeCache.get(key);
    const r = ((row % ROWS) + ROWS) % ROWS;
    const s = stratumOf(r);
    const edge = bandWidth * (0.82 + 0.42 * hash2(r, 91, 1));
    const t = col / (COLS - 1);
    const jitter = col === 0 || col === COLS - 1 ? 0 : (hash2(r, col, 2) - 0.5) * (edge / COLS) * 0.9;
    const x = -4 + (edge + 4) * t + jitter;
    let z = 50 + s.z + (hash2(r, col, 3) - 0.5) * 3.2;
    if (col === COLS - 1) z -= 7;
    if (col === 0) z += 2;
    const y = row * ROW_H + (col === 0 || col === COLS - 1 ? 0 : (hash2(r, col, 4) - 0.5) * ROW_H * 0.5);
    const out = { x, y, z };
    nodeCache.set(key, out);
    return out;
  };

  const positions = [];
  const cols = [];
  const c = new THREE.Color();
  const push = (a, b, d, color, shade) => {
    for (const p of [a, b, d]) positions.push(p.x, p.y, p.z);
    c.copy(color).multiplyScalar(shade);
    for (let i = 0; i < 3; i++) cols.push(c.r, c.g, c.b);
  };
  for (let row = -3; row < ROWS + 3; row++) {
    const r = ((row % ROWS) + ROWS) % ROWS;
    const s = stratumOf(r);
    for (let col = 0; col < COLS - 1; col++) {
      const a = node(row, col);
      const b = node(row, col + 1);
      const d = node(row + 1, col);
      const e = node(row + 1, col + 1);
      const sa = 0.88 + hash2(r, col, 5) * 0.24;
      const sb = 0.88 + hash2(r, col, 6) * 0.24;
      if (hash2(r, col, 7) > 0.5) {
        push(a, d, b, s.color, sa);
        push(b, d, e, s.color, sb);
      } else {
        push(a, d, e, s.color, sa);
        push(a, e, b, s.color, sb);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, flatMaterial(THREE, { side: THREE.DoubleSide, ...(clipPlanes ? { clippingPlanes: clipPlanes } : {}) }));
  return mesh;
};

// ---------------------------------------------------------------- the mountains

// One ridge as a faceted relief sheet. peaks are [centreX, height, halfWidth].
const buildRidge = (THREE, { peaks, baseY, bottomY, z, run, seed, color, tipColor, step = 3.6, noise = 1.6 }) => {
  const rand = rng(seed);
  const xs = [];
  for (let x = -12; x <= PAGE_W + 12; x += step) xs.push(x + (rand() - 0.5) * step * 0.5);
  const ridge = (x) => {
    let h = 0;
    for (const [cx, ph, w] of peaks) h = Math.max(h, ph * Math.max(0, 1 - Math.abs(x - cx) / w));
    return baseY - h;
  };
  const K = 5;
  const grid = [];
  for (let i = 0; i < xs.length; i++) {
    const col = [];
    const top = ridge(xs[i]) + (rand() - 0.5) * noise * 1.4;
    const height = baseY - top;
    for (let kk = 0; kk <= K; kk++) {
      const v = kk / K;
      const edge = kk === 0 || kk === K;
      col.push({
        x: xs[i] + (edge ? 0 : (rand() - 0.5) * step * 0.7),
        y: top + (bottomY - top) * v + (edge ? 0 : (rand() - 0.5) * noise * 2),
        z: z - height * 0.18 + v * run + (edge ? 0 : (rand() - 0.5) * run * 0.35),
        h: height * (1 - v),
      });
    }
    grid.push(col);
  }
  const base = new THREE.Color(color);
  const tip = new THREE.Color(tipColor);
  const positions = [];
  const cols = [];
  const c = new THREE.Color();
  const push = (a, b, d) => {
    const hmean = (a.h + b.h + d.h) / 3;
    const t = Math.max(0, Math.min(1, hmean / 34));
    c.copy(base).lerp(tip, Math.pow(t, 2.2) * 0.55);
    c.multiplyScalar(0.94 + rand() * 0.12);
    for (const p of [a, b, d]) positions.push(p.x, PAGE_H - p.y, p.z);
    for (let i = 0; i < 3; i++) cols.push(c.r, c.g, c.b);
  };
  for (let i = 0; i < xs.length - 1; i++) {
    for (let kk = 0; kk < K; kk++) {
      const a = grid[i][kk];
      const b = grid[i + 1][kk];
      const d = grid[i][kk + 1];
      const e = grid[i + 1][kk + 1];
      if (rand() > 0.5) {
        push(a, d, b);
        push(b, d, e);
      } else {
        push(a, d, e);
        push(a, e, b);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, flatMaterial(THREE));
};

const buildSky = (THREE, colors, sunX, sunY) => {
  const stops = [
    [0, pick(colors, 'scene', 'sky_top', '#16294A')],
    [28, pick(colors, 'scene', 'sky_upper', '#27476C')],
    [54, pick(colors, 'scene', 'sky_mid', '#587C98')],
    [71, pick(colors, 'scene', 'sky_low', '#D99A86')],
    [82, pick(colors, 'scene', 'sky_horizon', '#F6C9A0')],
    [100, pick(colors, 'scene', 'haze', '#EBC4AC')],
  ];
  const material = new THREE.ShaderMaterial({
    fog: false,
    uniforms: {
      uPos: { value: stops.map((s) => s[0]) },
      uCol: { value: stops.map((s) => new THREE.Color(s[1])) },
      uSun: { value: new THREE.Color(pick(colors, 'scene', 'sun', '#FFE0B2')) },
      uSunAt: { value: new THREE.Vector2(sunX, sunY) },
    },
    vertexShader: 'varying vec2 vP; void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vP = vec2(wp.x, ' + PAGE_H.toFixed(1) + ' - wp.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform float uPos[6]; uniform vec3 uCol[6]; uniform vec3 uSun; uniform vec2 uSunAt;
      varying vec2 vP;
      void main(){
        vec3 col = uCol[0];
        for (int i = 0; i < 5; i++) {
          if (vP.y >= uPos[i]) {
            float t = smoothstep(0.0, 1.0, clamp((vP.y - uPos[i]) / (uPos[i+1] - uPos[i]), 0.0, 1.0));
            col = mix(uCol[i], uCol[i+1], t);
          }
        }
        float d = distance(vP, uSunAt);
        float halo = pow(max(0.0, 1.0 - d / 70.0), 2.2) * 0.5;
        float disc = smoothstep(9.0, 7.5, d);
        col = col + vec3(1.0, 0.55, 0.22) * halo * 0.55;
        col = mix(col, uSun, clamp(disc, 0.0, 1.0));
        col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(PAGE_W + 40, PAGE_H + 40), material);
  mesh.position.set(PAGE_W / 2, PAGE_H / 2, -450);
  return mesh;
};

// ---------------------------------------------------------------- the spots

export default {
  cover: {
    width: 1654,
    height: 2339,
    format: 'jpeg',
    as: 'img',
    draw({ THREE, renderer, colors, variables, width, height }) {
      const s = sizing(variables);
      const paper = pick(colors, 'background', 'page', '#F6F2EE');
      const haze = pick(colors, 'scene', 'haze', '#EBC4AC');
      renderer.localClippingEnabled = true;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(paper);
      scene.fog = new THREE.Fog(haze, 140, 460);
      addLights(THREE, scene);

      const sunX = 150;
      scene.add(buildSky(THREE, colors, sunX, s.horizon - 4));

      const far = pick(colors, 'scene', 'ridge_far', '#8E94A8');
      const near = pick(colors, 'scene', 'ridge_near', '#1F3C52');
      const front = pick(colors, 'scene', 'ridge_front', '#142B40');
      const snow = pick(colors, 'scene', 'snow', '#F4E4DA');
      const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);

      // [z, baseY, bottomY, run, colour, peaks]. Peaks on the left stay low so the
      // header text has quiet sky; the tall ones stand on the right.
      const layers = [
        { z: -215, baseY: s.horizon - 2, color: mix(far, near, 0.0), peaks: [[35, 5, 40], [90, 6, 34], [140, 7, 30], [196, 26, 42]] },
        { z: -170, baseY: s.horizon + 5, color: mix(far, near, 0.18), peaks: [[18, 5, 30], [75, 7, 36], [130, 9, 34], [190, 30, 44]] },
        { z: -125, baseY: s.horizon + 13, color: mix(far, near, 0.4), peaks: [[30, 5, 34], [88, 8, 38], [140, 12, 40], [198, 26, 42]] },
        { z: -85, baseY: s.horizon + 23, color: mix(far, near, 0.65), peaks: [[10, 7, 36], [66, 8, 40], [120, 14, 40], [178, 20, 46]] },
        { z: -50, baseY: s.horizon + 34, color: mix(near, front, 0.2), peaks: [[40, 8, 44], [110, 9, 40], [170, 14, 40], [215, 16, 40]] },
        { z: -25, baseY: s.horizon + 46, color: mix(near, front, 0.7), peaks: [[8, 11, 40], [74, 8, 40], [132, 11, 42], [196, 9, 36]] },
      ];
      layers.forEach((layer, i) => {
        scene.add(
          buildRidge(THREE, {
            peaks: layer.peaks,
            baseY: layer.baseY,
            bottomY: s.landscapeHeight + 4,
            z: layer.z,
            run: 26 + i * 3,
            seed: 11 + i * 17,
            color: layer.color,
            tipColor: snow,
            step: 3.2 + i * 0.5,
            noise: 1.2 + i * 0.4,
          }),
        );
        // Mist in the valley in front of this layer.
        scene.add(
          fadePlane(THREE, {
            x0: -5,
            x1: PAGE_W + 5,
            yTop: layer.baseY - 12,
            yBottom: layer.baseY + 20,
            alphaTop: 0,
            alphaBottom: 0.36,
            color: haze,
            z: layer.z + 3,
          }),
        );
      });

      // The landscape dissolves into the paper colour.
      scene.add(
        fadePlane(THREE, {
          x0: -5,
          x1: PAGE_W + 5,
          yTop: s.fadeStart,
          yBottom: s.landscapeHeight,
          alphaTop: 0,
          alphaBottom: 1,
          color: paper,
          z: 30,
        }),
      );
      // Plain paper below the landscape, behind the wall.
      const paperFloor = new THREE.Mesh(
        new THREE.PlaneGeometry(PAGE_W + 20, PAGE_H),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(paper), fog: false }),
      );
      paperFloor.position.set(PAGE_W / 2, PAGE_H - s.landscapeHeight - PAGE_H / 2, 29);
      scene.add(paperFloor);

      // The rock wall, from the foot of the landscape down, rising out of mist.
      const clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), PAGE_H - s.landscapeHeight);
      scene.add(buildWall(THREE, colors, s.bandWidth, [clip]));
      scene.add(
        fadePlane(THREE, {
          x0: -5,
          x1: s.stripWidth + 6,
          yTop: s.landscapeHeight - 1,
          yBottom: s.landscapeHeight + s.bandMist,
          alphaTop: 1,
          alphaBottom: 0,
          color: paper,
          z: 70,
        }),
      );

      const camera = new THREE.OrthographicCamera(0, PAGE_W, PAGE_H, 0, 1, 700);
      camera.position.set(0, 0, 100);
      return { scene, camera };
    },
  },

  strip: {
    width: 173,
    height: 2339,
    format: 'jpeg',
    as: 'background',
    draw({ THREE, colors, variables }) {
      const s = sizing(variables);
      const paper = pick(colors, 'background', 'page', '#F6F2EE');
      const haze = pick(colors, 'scene', 'haze', '#EBC4AC');
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(paper);
      scene.fog = new THREE.Fog(haze, 140, 460);
      addLights(THREE, scene);
      scene.add(buildWall(THREE, colors, s.bandWidth, null));
      const camera = new THREE.OrthographicCamera(0, s.stripWidth, PAGE_H, 0, 1, 700);
      camera.position.set(0, 0, 100);
      return { scene, camera };
    },
  },
};
