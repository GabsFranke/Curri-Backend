// Horizon: a dawn landscape across the top of page 1, one opaque JPEG.
// A gradient sky with a low sun, layers of faceted mountains fading into fog, and a
// last veil of fog that turns into the paper colour at the foot of the picture, so
// the rest of the page is plain paper. Everything is orthographic and front-on, like
// layers of relief. The "3D" settings of the template (variables.scene: sky, sun,
// mountains, fog) and layout.sizing.landscape_height are all read here, with
// fallbacks; the paper colour is colors.background.page, which the CSS paints too.

const PAGE_W = 210;
const PAGE_H = 297;
const HORIZON = 77;

const num = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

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

// The template's settings, each with a fallback: a missing one never breaks the picture.
const settings = (variables) => {
  const s = (variables && variables.scene) || {};
  const group = (name) => s[name] || {};
  const color = (name, key, fallback) => {
    const v = group(name)[key];
    return typeof v === 'string' && v.trim() ? v.trim() : fallback;
  };
  const length = (name, key, fallback) => num(group(name)[key], fallback);
  const percent = (name, key, fallback) => num(group(name)[key], fallback) / 100;
  const layout = (variables && variables.layout && variables.layout.sizing) || {};
  const colors = (variables && variables.colors) || {};
  return {
    paper: (colors.background && colors.background.page) || '#F6F2EE',
    landscapeH: num(layout.landscape_height, 116),
    sky: [
      color('sky', 'top', '#16294A'),
      color('sky', 'upper', '#27476C'),
      color('sky', 'middle', '#4E7290'),
      color('sky', 'low', '#D99A86'),
      color('sky', 'horizon', '#F6C9A0'),
    ],
    sunColor: color('sun', 'color', '#FFE0B2'),
    sunGlow: color('sun', 'glow_color', '#FF8C38'),
    sunX: clamp(percent('sun', 'position_x', 0.71), 0, 1) * PAGE_W,
    sunY: clamp(length('sun', 'position_y', 67), 0, 160),
    sunSize: clamp(length('sun', 'size', 9), 0, 40),
    far: color('mountains', 'far_color', '#9A9CB4'),
    near: color('mountains', 'near_color', '#1A3550'),
    front: color('mountains', 'front_color', '#102338'),
    snow: color('mountains', 'snow_color', '#F4E4DA'),
    layers: clamp(Math.round(num(group('mountains').layers, 6)), 2, 12),
    peakScale: clamp(percent('mountains', 'peak_height', 0.6), 0.05, 1.2) / 0.6,
    fogColor: color('fog', 'color', '#EBC4AC'),
    fogHeight: clamp(length('fog', 'height', 28), 4, 110),
    fogDensity: clamp(percent('fog', 'density', 0.36), 0, 1),
  };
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

const buildSky = (THREE, o) => {
  const positions = [0, 26, 52, 65, 73, 100];
  const stops = [...o.sky, o.fogColor];
  const material = new THREE.ShaderMaterial({
    fog: false,
    uniforms: {
      uPos: { value: positions },
      uCol: { value: stops.map((c) => new THREE.Color(c)) },
      uSun: { value: new THREE.Color(o.sunColor) },
      uGlow: { value: new THREE.Color(o.sunGlow) },
      uSunAt: { value: new THREE.Vector2(o.sunX, o.sunY) },
      uSunR: { value: Math.max(o.sunSize, 0.001) },
    },
    vertexShader: 'varying vec2 vP; void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vP = vec2(wp.x, ' + PAGE_H.toFixed(1) + ' - wp.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform float uPos[6]; uniform vec3 uCol[6]; uniform vec3 uSun; uniform vec3 uGlow;
      uniform vec2 uSunAt; uniform float uSunR;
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
        float haloR = uSunR * 7.8;
        float halo = pow(max(0.0, 1.0 - d / haloR), 2.2) * 0.5;
        float disc = smoothstep(uSunR, uSunR * 0.83, d);
        col = col + uGlow * halo * 0.55;
        col = mix(col, uSun, clamp(disc, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(PAGE_W + 40, PAGE_H + 40), material);
  mesh.position.set(PAGE_W / 2, PAGE_H / 2, -450);
  return mesh;
};

export default {
  cover: {
    width: 1654,
    // As tall as layout.sizing.landscape_height, at the same pixels per mm as the width
    height: ({ variables }) =>
      clamp(Math.round((settings(variables).landscapeH * 1654) / PAGE_W), 16, 2400),
    format: 'jpeg',
    as: 'img',
    draw({ THREE, variables }) {
      const o = settings(variables);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(o.paper);
      scene.fog = new THREE.Fog(o.fogColor, 100 + (1 - o.fogDensity) * 62.5, 300 + (1 - o.fogDensity) * 250);
      addLights(THREE, scene);
      scene.add(buildSky(THREE, o));

      // Layers run from the far, pale ridge to the near, dark one. The peaks on the left
      // stay low so the header text keeps quiet sky; the tall ones stand on the right.
      const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);
      const n = o.layers;
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0 : i / (n - 1);
        const r = rng(100 + i * 7);
        const peaks = [];
        for (let cx = -10 + r() * 20; cx < PAGE_W + 30; cx += 42 + r() * 22) {
          const right = cx > 168;
          const h = (right ? 18 + r() * 12 : 4 + r() * 8) * (1 - 0.45 * t) * o.peakScale;
          peaks.push([cx, h, 30 + r() * 14]);
        }
        const color = t < 0.72 ? mix(o.far, o.near, (t / 0.72) * 0.7) : mix(o.near, o.front, ((t - 0.72) / 0.28) * 0.7);
        const z = -215 + t * 190;
        const baseY = HORIZON - 2 + t * 30;
        scene.add(
          buildRidge(THREE, {
            peaks,
            baseY,
            bottomY: o.landscapeH + 4,
            z,
            run: 26 + t * 15,
            seed: 11 + i * 17,
            color,
            tipColor: o.snow,
            step: 3.2 + t * 2.5,
            noise: 1.2 + t * 2,
          }),
        );
        // Mist in the valley in front of this layer.
        scene.add(
          fadePlane(THREE, {
            x0: -5,
            x1: PAGE_W + 5,
            yTop: baseY - 12,
            yBottom: baseY + 20,
            alphaTop: 0,
            alphaBottom: o.fogDensity,
            color: o.fogColor,
            z: z + 3,
          }),
        );
      }

      // The landscape dissolves into the paper colour over the fog height.
      scene.add(
        fadePlane(THREE, {
          x0: -5,
          x1: PAGE_W + 5,
          yTop: o.landscapeH - o.fogHeight,
          yBottom: o.landscapeH,
          alphaTop: 0,
          alphaBottom: 1,
          color: o.paper,
          z: 30,
        }),
      );

      // Only the top of the page is drawn: the picture ends in paper, so the rest of the page is plain.
      const camera = new THREE.OrthographicCamera(0, PAGE_W, PAGE_H, PAGE_H - o.landscapeH, 1, 700);
      camera.position.set(0, 0, 100);
      return { scene, camera };
    },
  },
};
