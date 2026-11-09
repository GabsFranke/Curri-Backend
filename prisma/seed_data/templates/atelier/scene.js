// Atelier: a gold-and-pearl sculpture on an ink band across the top of page 1, and a
// small graduated pearl strand at the foot of the last page.
// The band is drawn in page millimetres (orthographic, 1 unit = 1 mm), so the picture
// lines up with the HTML header, and its height follows layout.grid.band_height.
// Every look setting comes from variables.scene (backdrop, sculpture, gold, pearls,
// stardust, strand), read with fallbacks; the band colour is colors.background.band.

const PAGE_W = 210;
const BAND_PX_W = 1600;
const FOOT_W = 84;
const FOOT_H = 12;
const FOOT_PPM = 8;

const num = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const str = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim() : fallback);

// A seeded random: the same numbers every time.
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

const settings = (variables) => {
  const v = variables || {};
  const s = v.scene || {};
  const g = (name) => s[name] || {};
  const colors = v.colors || {};
  const grid = (v.layout && v.layout.grid) || {};
  return {
    bandH: clamp(num(grid.band_height, 64), 30, 120),
    band: str(colors.background && colors.background.band, '#151B2E'),
    top: str(g('backdrop').top_color, '#0A0F1E'),
    glow: str(g('backdrop').glow_color, '#C9A46A'),
    glowK: clamp(num(g('backdrop').glow_strength, 34), 0, 100) / 100,
    linesK: clamp(num(g('backdrop').orbit_lines, 40), 0, 100) / 100,
    size: clamp(num(g('sculpture').size, 100), 40, 160) / 100,
    px: clamp(num(g('sculpture').position_x, 77), 0, 100) / 100,
    py: clamp(num(g('sculpture').position_y, 50), 0, 100) / 100,
    turn: (clamp(num(g('sculpture').turn, 16), -90, 90) * Math.PI) / 180,
    gold: str(g('gold').color, '#C49A55'),
    highlight: str(g('gold').highlight, '#FBEBC4'),
    tilt: (clamp(num(g('gold').ring_tilt, 66), 0, 88) * Math.PI) / 180,
    tube: clamp(num(g('gold').ring_thickness, 2.4), 0.4, 6) / 2,
    pearl: str(g('pearls').color, '#F2EADD'),
    sheen: str(g('pearls').sheen_color, '#C7B6DC'),
    pearlCount: Math.round(clamp(num(g('pearls').count, 9), 0, 24)),
    mainR: clamp(num(g('pearls').main_size, 14), 4, 22) / 2,
    dustCount: Math.round(clamp(num(g('stardust').count, 48), 0, 160)),
    dust: str(g('stardust').color, '#E8C98A'),
    strandN: Math.round(clamp(num(g('strand').pearls, 19), 5, 31)),
    drape: clamp(num(g('strand').drape, 3), 0, 4),
  };
};

// A small studio environment for reflections: a warm key softbox upper left, a glow
// rim on the right and a soft front light, over an ink-to-highlight gradient.
const makeEnvironment = (THREE, renderer, o) => {
  const env = new THREE.Scene();
  const c = (hex) => new THREE.Color(hex);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: c(o.highlight).multiplyScalar(0.5) },
      uMid: { value: c(o.band).lerp(c(o.glow), 0.35) },
      uLow: { value: c(o.top) },
      uKey: { value: c(o.highlight) },
      uRim: { value: c(o.glow) },
    },
    vertexShader:
      'varying vec3 vDir; void main(){ vDir = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uLow; uniform vec3 uKey; uniform vec3 uRim;
      varying vec3 vDir;
      float softbox(vec3 d, vec3 c, float w){
        float a = dot(d, normalize(c));
        return smoothstep(cos(w), cos(w * 0.55), a);
      }
      void main(){
        vec3 d = normalize(vDir);
        vec3 col = mix(uLow, uMid, smoothstep(-0.7, 0.05, d.y));
        col = mix(col, uTop, smoothstep(0.05, 0.95, d.y));
        col += uKey * 3.0 * softbox(d, vec3(-0.55, 0.7, 0.5), 0.5);
        col += uRim * 1.8 * softbox(d, vec3(0.85, 0.2, -0.35), 0.4);
        col += uKey * 0.8 * softbox(d, vec3(0.15, -0.05, 1.0), 0.6);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  env.add(new THREE.Mesh(new THREE.SphereGeometry(40, 48, 24), material));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(env, 0.02);
  return target.texture;
};

const goldMaterial = (THREE, o, envMap) =>
  new THREE.MeshStandardMaterial({
    color: new THREE.Color(o.gold),
    metalness: 1,
    roughness: 0.24,
    envMap,
    envMapIntensity: 1,
  });

const pearlMaterial = (THREE, o, envMap) =>
  new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(o.pearl),
    roughness: 0.3,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
    sheen: 1,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color(o.sheen),
    iridescence: 0.3,
    iridescenceIOR: 1.35,
    envMap,
    envMapIntensity: 1,
  });

const addLights = (THREE, scene, o) => {
  scene.add(new THREE.HemisphereLight(new THREE.Color(o.highlight), new THREE.Color(o.top), 0.6));
  const key = new THREE.DirectionalLight(new THREE.Color(o.highlight), 2.0);
  key.position.set(-60, 80, 100);
  scene.add(key);
  const rim = new THREE.DirectionalLight(new THREE.Color(o.glow), 0.8);
  rim.position.set(90, -20, 40);
  scene.add(rim);
};

// The ink backdrop: a vertical gradient, a soft glow behind the sculpture and fine
// gold orbit lines that echo the ring and fade out before the header text.
const backdrop = (THREE, o, H, cx, cy, mmPerPx) => {
  const material = new THREE.ShaderMaterial({
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(o.top) },
      uBottom: { value: new THREE.Color(o.band) },
      uGlow: { value: new THREE.Color(o.glow) },
      uLine: { value: new THREE.Color(o.gold) },
      uC: { value: new THREE.Vector2(cx, cy) },
      uGlowK: { value: o.glowK },
      uLineK: { value: o.linesK },
      uRot: { value: o.turn },
      uSquash: { value: Math.max(Math.cos(o.tilt), 0.12) },
      uSize: { value: o.size },
      uH: { value: H },
      uPx: { value: mmPerPx },
    },
    vertexShader:
      'varying vec2 vP; void main(){ vP = (modelMatrix * vec4(position, 1.0)).xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform vec3 uTop; uniform vec3 uBottom; uniform vec3 uGlow; uniform vec3 uLine;
      uniform vec2 uC; uniform float uGlowK; uniform float uLineK; uniform float uRot;
      uniform float uSquash; uniform float uSize; uniform float uH; uniform float uPx;
      varying vec2 vP;
      void main(){
        float t = clamp(vP.y / uH, 0.0, 1.0);
        vec3 col = mix(uBottom, uTop, smoothstep(0.0, 1.0, t));
        vec2 q = vP - uC;
        float sg = 34.0 * uSize;
        float g = exp(-dot(q, q) / (2.0 * sg * sg));
        col += uGlow * g * uGlowK * 1.3;
        float cs = cos(uRot);
        float sn = sin(uRot);
        vec2 r = vec2(cs * q.x + sn * q.y, -sn * q.x + cs * q.y);
        float k = uSquash;
        float e = length(vec2(r.x, r.y / k));
        vec2 gr = vec2(r.x, r.y / (k * k)) / max(e, 0.001);
        float gl = max(length(gr), 0.001);
        float lines = 0.0;
        for (int i = 0; i < 3; i++) {
          float R = (31.0 + float(i) * 12.5) * uSize;
          float d = abs(e - R) / gl;
          float w = 0.07 + 0.03 * float(2 - i);
          lines += (1.0 - smoothstep(w, w + uPx * 1.2, d)) * (1.0 - float(i) * 0.25);
        }
        float fade = smoothstep(uC.x - 62.0, uC.x - 25.0, vP.x);
        col = mix(col, uLine, clamp(lines * uLineK * fade, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(PAGE_W + 20, H + 20), material);
  mesh.position.set(PAGE_W / 2, H / 2, -300);
  return mesh;
};

// A large pearl held by a tilted gold ring set with smaller pearls, crossed by a fine
// second orbit with a gold bead.
const sculpture = (THREE, o, cx, cy, envMap) => {
  const group = new THREE.Group();
  group.position.set(cx, cy, 0);
  group.scale.setScalar(o.size);
  group.rotation.z = o.turn;

  const gold = goldMaterial(THREE, o, envMap);
  const pearl = pearlMaterial(THREE, o, envMap);

  group.add(new THREE.Mesh(new THREE.SphereGeometry(o.mainR, 64, 40), pearl));

  const R = 22;
  const ringA = new THREE.Group();
  ringA.rotation.x = -o.tilt;
  ringA.add(new THREE.Mesh(new THREE.TorusGeometry(R, o.tube, 28, 200), gold));
  const rand = rng(41);
  const n = o.pearlCount;
  for (let i = 0; i < n; i++) {
    const a = Math.PI * 0.12 + (i / n) * Math.PI * 2 + (rand() - 0.5) * 0.18;
    const r = Math.max(o.tube * 1.3, 1.25 + rand() * 1.1);
    const p = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 20), pearl);
    p.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
    ringA.add(p);
  }
  group.add(ringA);

  const RB = Math.max(14, o.mainR + 4);
  const ringB = new THREE.Group();
  ringB.rotation.set(0.42, 1.18, 0);
  ringB.add(new THREE.Mesh(new THREE.TorusGeometry(RB, Math.max(o.tube * 0.32, 0.25), 16, 160), gold));
  const bead = new THREE.Mesh(new THREE.SphereGeometry(1.1, 24, 16), gold);
  const ab = Math.PI * 0.3;
  bead.position.set(Math.cos(ab) * RB, Math.sin(ab) * RB, 0);
  ringB.add(bead);
  group.add(ringB);

  return group;
};

const sparkleGeometry = (THREE) => {
  const shape = new THREE.Shape();
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + Math.PI / 2;
    const r = k % 2 === 0 ? 1 : 0.14;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (k === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
};

// Gold dust around the sculpture, some in front of it and some behind, kept off the
// header text on the left, plus a few four-point glints.
const addStardust = (THREE, scene, o, cx, cy, H) => {
  const rand = rng(97);
  const color = new THREE.Color(o.dust);
  const disc = new THREE.CircleGeometry(1, 20);
  for (let i = 0; i < o.dustCount; i++) {
    let x = cx;
    let y = cy;
    for (let tries = 0; tries < 6; tries++) {
      const a = rand() * Math.PI * 2;
      const r = (16 + Math.pow(rand(), 0.8) * 52) * o.size;
      x = cx + Math.cos(a) * r;
      y = cy + Math.sin(a) * r * 0.62;
      if (x > 128 && y > 2 && y < H - 2) break;
    }
    const size = 0.18 + Math.pow(rand(), 2.2) * 0.7;
    const m = new THREE.Mesh(
      disc,
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.25 + rand() * 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    m.scale.setScalar(size);
    m.position.set(x, y, -50 + rand() * 90);
    scene.add(m);
  }

  const glint = sparkleGeometry(THREE);
  const glintMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(o.highlight),
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const spots = [
    [-20, 14, 2.4],
    [26, -10, 1.8],
    [9, 22, 1.5],
    [-8, -20, 1.3],
    [33, 15, 2.0],
  ];
  const count = Math.min(spots.length, Math.ceil(o.dustCount / 10));
  for (let i = 0; i < count; i++) {
    const [dx, dy, s] = spots[i];
    const m = new THREE.Mesh(glint, glintMat);
    m.scale.setScalar(s * o.size);
    m.position.set(cx + dx * o.size, cy + dy * o.size, 60);
    scene.add(m);
  }
};

export default {
  band: {
    width: BAND_PX_W,
    height: ({ variables }) => clamp(Math.round((settings(variables).bandH * BAND_PX_W) / PAGE_W), 16, 2400),
    format: 'jpeg',
    as: 'img',
    draw({ THREE, renderer, variables, width }) {
      const o = settings(variables);
      const H = o.bandH;
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(o.band);
      const envMap = makeEnvironment(THREE, renderer, o);
      const cx = o.px * PAGE_W;
      const cy = H * (1 - o.py);
      scene.add(backdrop(THREE, o, H, cx, cy, PAGE_W / Math.max(width, 16)));
      addLights(THREE, scene, o);
      scene.add(sculpture(THREE, o, cx, cy, envMap));
      addStardust(THREE, scene, o, cx, cy, H);
      const camera = new THREE.OrthographicCamera(0, PAGE_W, H, 0, 1, 1000);
      camera.position.set(0, 0, 400);
      return { scene, camera };
    },
  },

  foot: {
    width: FOOT_W * FOOT_PPM,
    height: FOOT_H * FOOT_PPM,
    format: 'png',
    as: 'img',
    draw({ THREE, renderer, variables }) {
      const o = settings(variables);
      const scene = new THREE.Scene();
      const envMap = makeEnvironment(THREE, renderer, o);
      addLights(THREE, scene, o);
      const gold = goldMaterial(THREE, o, envMap);
      const pearl = pearlMaterial(THREE, o, envMap);

      const n = o.strandN;
      const x0 = 7;
      const x1 = FOOT_W - 7;
      const top = 10;
      const mid = (x0 + x1) / 2;
      const half = (x1 - x0) / 2;
      const yAt = (x) => top - o.drape * (1 - Math.pow((x - mid) / half, 2));
      const step = (x1 - x0) / (n - 1);

      // The gold thread
      const pts = [];
      for (let i = 0; i <= 40; i++) {
        const x = x0 + (i / 40) * (x1 - x0);
        pts.push(new THREE.Vector3(x, yAt(x), -1.5));
      }
      scene.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.14, 6, false), gold));

      // Graduated pearls with gold spacers
      const centre = (n - 1) / 2;
      const rMax = Math.min(1.75, step * 0.42);
      let rCentre = rMax;
      for (let i = 0; i < n; i++) {
        const x = x0 + i * step;
        const t = centre > 0 ? Math.abs(i - centre) / centre : 0;
        const r = rMax * (1 - 0.4 * t * t);
        if (Math.abs(i - centre) < 0.6) rCentre = r;
        const p = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 20), pearl);
        p.position.set(x, yAt(x), 0);
        scene.add(p);
        if (i < n - 1) {
          const xb = x + step / 2;
          const b = new THREE.Mesh(new THREE.SphereGeometry(Math.min(0.42, step * 0.12), 16, 10), gold);
          b.position.set(xb, yAt(xb), 0);
          scene.add(b);
        }
      }

      // Gold end beads
      for (const xe of [x0 - 2.2, x1 + 2.2]) {
        const e = new THREE.Mesh(new THREE.SphereGeometry(0.62, 20, 12), gold);
        e.position.set(xe, yAt(xe), 0);
        scene.add(e);
      }

      // A drop pearl under the centre
      const lowY = yAt(mid);
      const capY = lowY - rCentre - 0.35;
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 10), gold);
      cap.position.set(mid, capY, 0.5);
      scene.add(cap);
      const drop = new THREE.Mesh(new THREE.SphereGeometry(1.35, 32, 20), pearl);
      drop.scale.set(1, 1.18, 1);
      drop.position.set(mid, capY - 0.4 - 1.35 * 1.18, 0.5);
      scene.add(drop);

      const camera = new THREE.OrthographicCamera(0, FOOT_W, FOOT_H, 0, 1, 100);
      camera.position.set(0, 0, 50);
      return { scene, camera };
    },
  },
};
