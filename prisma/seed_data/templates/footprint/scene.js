// Footprint: two pictures, both in the same tilted orthographic view.
// "chip": a QFP integrated circuit with gull-wing leads, standing on copper pads, the
//   mark beside the name. Transparent PNG.
// "parts": a row of ten surface-mount parts, one per section title (crystal, QFN,
//   SOIC, electrolytic capacitor, resistor, ceramic capacitor, LED, inductor, SOT-23,
//   tactile switch). Transparent PNG; the CSS shows one cell per title.
// Settings: variables.scene.parts (colours) and variables.scene.view (angle, shadow);
// the pad copper follows colors.theme.trace, so the 3D pads match the CSS traces.

const num = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const str = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim() : fallback);

const CELLS = 10;
const CELL_W = 10; // world units per cell (the CSS cell is 5 : 3)
const CELL_H = 6;
const CELL_PX = 150; // 150 x 90 px per cell, 1500 x 90 in all

const settings = (variables, colors) => {
  const s = (variables && variables.scene) || {};
  const p = s.parts || {};
  const v = s.view || {};
  const theme = (colors && colors.theme) || {};
  return {
    body: str(p.body_color, '#24272B'),
    metal: str(p.metal_color, '#C3C7CB'),
    ceramic: str(p.ceramic_color, '#C9A97A'),
    alu: str(p.aluminium_color, '#D4D8DC'),
    sleeve: str(p.sleeve_color, '#2E3F63'),
    led: str(p.led_color, '#E8B34A'),
    copper: str(theme.trace, '#B87333'),
    tilt: (clamp(num(v.tilt, 38), 15, 80) * Math.PI) / 180,
    turn: (clamp(num(v.turn, 28), -60, 60) * Math.PI) / 180,
    shadow: clamp(num(v.shadow, 0.28), 0, 1),
  };
};

const materials = (THREE, s) => {
  const phong = (color, shininess, specular) =>
    new THREE.MeshPhongMaterial({ color: new THREE.Color(color), shininess, specular: new THREE.Color(specular) });
  return {
    body: phong(s.body, 24, 0x2a2a2a),
    metal: phong(s.metal, 70, 0x9a9a9a),
    ceramic: phong(s.ceramic, 18, 0x222222),
    alu: phong(s.alu, 60, 0x777777),
    sleeve: phong(s.sleeve, 30, 0x333333),
    led: phong(s.led, 50, 0x777777),
    copper: phong(s.copper, 60, 0x8a6a4a),
    dot: phong('#6B7076', 10, 0x111111),
  };
};

const addLights = (THREE, scene) => {
  scene.add(new THREE.AmbientLight(0xffffff, 1.25));
  const key = new THREE.DirectionalLight(0xffffff, 1.9);
  key.position.set(-0.5, 1, 0.8);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.45);
  fill.position.set(0.9, 0.35, 0.3);
  scene.add(fill);
};

const box = (THREE, g, mat, w, h, d, x, y, z) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  g.add(m);
  return m;
};

const cyl = (THREE, g, mat, r, h, x, y, z, seg = 40) => {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat);
  m.position.set(x, y, z);
  g.add(m);
  return m;
};

// A soft contact shadow on the ground, w by d, transparent (premultiplied: black).
const shadow = (THREE, g, s, w, d) => {
  if (s.shadow <= 0) return;
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { strength: { value: s.shadow } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader:
      'uniform float strength; varying vec2 vUv; void main(){ vec2 p = (vUv - 0.5) * 2.0; float r = length(p); float a = strength * (1.0 - smoothstep(0.35, 1.0, r)); gl_FragColor = vec4(0.0, 0.0, 0.0, a); }',
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.45, d * 1.45), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.005;
  m.renderOrder = -1;
  m.userData.shadow = true;
  g.add(m);
};

// Two-terminal chip (resistor or capacitor): body with metal end caps on copper pads.
const twoTerminal = (THREE, M, s, bodyMat, h) => {
  const g = new THREE.Group();
  const L = 5.4;
  const W = 2.8;
  shadow(THREE, g, s, L, W);
  box(THREE, g, M.copper, 1.5, 0.06, W + 0.5, -L / 2 + 0.5, 0.03, 0);
  box(THREE, g, M.copper, 1.5, 0.06, W + 0.5, L / 2 - 0.5, 0.03, 0);
  box(THREE, g, bodyMat, L - 1.6, h, W, 0, 0.06 + h / 2, 0);
  box(THREE, g, M.metal, 0.85, h + 0.06, W + 0.06, -L / 2 + 0.42, 0.06 + h / 2, 0);
  box(THREE, g, M.metal, 0.85, h + 0.06, W + 0.06, L / 2 - 0.42, 0.06 + h / 2, 0);
  return g;
};

// Gull-wing lead pointing along +z (rotate the group for other sides), foot at reach.
const gullLead = (THREE, g, M, x, edge, reach, bodyY, side, alongX) => {
  const w = 0.42;
  const t = 0.16;
  const mk = (sx, sy, sz, px, py, pz) =>
    alongX ? box(THREE, g, M.metal, sz, sy, sx, side * pz, py, x) : box(THREE, g, M.metal, sx, sy, sz, x, py, side * pz);
  const out = (reach - edge) * 0.45;
  mk(w, t, out, 0, bodyY, edge + out / 2);
  mk(w, bodyY, t, 0, bodyY / 2 + 0.04, edge + out);
  mk(w, t, reach - edge - out + 0.1, 0, 0.14, edge + out + (reach - edge - out) / 2);
  const pad = alongX
    ? box(THREE, g, M.copper, 1.2, 0.06, w + 0.22, side * (reach - 0.35), 0.03, x)
    : box(THREE, g, M.copper, w + 0.22, 0.06, 1.2, x, 0.03, side * (reach - 0.35));
  return pad;
};

const PARTS = [
  // 0 summary: SMD crystal
  (THREE, M, s) => {
    const g = new THREE.Group();
    shadow(THREE, g, s, 6.6, 3.2);
    box(THREE, g, M.copper, 1.6, 0.06, 3.6, -2.8, 0.03, 0);
    box(THREE, g, M.copper, 1.6, 0.06, 3.6, 2.8, 0.03, 0);
    box(THREE, g, M.body, 7, 0.45, 3.4, 0, 0.29, 0);
    const can = box(THREE, g, M.metal, 6.2, 1.5, 2.7, 0, 1.25, 0);
    can.geometry = new THREE.CapsuleGeometry(1.35, 3.5, 6, 24);
    can.rotation.z = Math.PI / 2;
    can.scale.set(0.55, 1, 1);
    can.position.y = 1.25;
    return g;
  },
  // 1 skills: QFN microcontroller
  (THREE, M, s) => {
    const g = new THREE.Group();
    const B = 5;
    shadow(THREE, g, s, B, B);
    box(THREE, g, M.copper, B + 0.9, 0.04, B + 0.9, 0, 0.02, 0).scale.set(1, 1, 1);
    box(THREE, g, M.body, B, 0.9, B, 0, 0.5, 0);
    for (let i = 0; i < 6; i++) {
      const p = -B / 2 + 0.75 + i * ((B - 1.5) / 5);
      for (const sd of [-1, 1]) {
        box(THREE, g, M.metal, 0.34, 0.24, 0.5, p, 0.17, sd * (B / 2 - 0.18));
        box(THREE, g, M.metal, 0.5, 0.24, 0.34, sd * (B / 2 - 0.18), 0.17, p);
      }
    }
    cyl(THREE, g, M.dot, 0.35, 0.02, -B / 2 + 0.85, 0.96, -B / 2 + 0.85, 20);
    return g;
  },
  // 2 experience: SOIC-8
  (THREE, M, s) => {
    const g = new THREE.Group();
    shadow(THREE, g, s, 5, 6);
    box(THREE, g, M.body, 5, 1.45, 3.9, 0, 0.9, 0);
    for (let i = 0; i < 4; i++) {
      const x = -1.9 + i * 1.27;
      gullLead(THREE, g, M, x, 1.95, 3.05, 0.85, 1, false);
      gullLead(THREE, g, M, x, 1.95, 3.05, 0.85, -1, false);
    }
    cyl(THREE, g, M.dot, 0.32, 0.02, -1.8, 1.64, -1.1, 20);
    return g;
  },
  // 3 projects: SMD electrolytic capacitor
  (THREE, M, s) => {
    const g = new THREE.Group();
    shadow(THREE, g, s, 5.4, 5.4);
    box(THREE, g, M.copper, 1.4, 0.06, 1.0, -2.6, 0.03, 0);
    box(THREE, g, M.copper, 1.4, 0.06, 1.0, 2.6, 0.03, 0);
    box(THREE, g, M.metal, 1.2, 0.12, 0.6, -2.6, 0.12, 0);
    box(THREE, g, M.metal, 1.2, 0.12, 0.6, 2.6, 0.12, 0);
    box(THREE, g, M.body, 5.2, 0.6, 5.2, 0, 0.36, 0);
    cyl(THREE, g, M.alu, 2.35, 3.6, 0, 0.66 + 1.8, 0, 48);
    const mark = new THREE.Mesh(new THREE.CircleGeometry(2.33, 40, Math.PI * 0.62, Math.PI * 0.76), M.sleeve);
    mark.rotation.x = -Math.PI / 2;
    mark.position.y = 0.66 + 3.6 + 0.01;
    g.add(mark);
    return g;
  },
  // 4 education: chip resistor
  (THREE, M, s) => twoTerminal(THREE, M, s, M.body, 0.9),
  // 5 certifications: ceramic capacitor
  (THREE, M, s) => twoTerminal(THREE, M, s, M.ceramic, 1.5),
  // 6 awards: LED
  (THREE, M, s) => {
    const g = new THREE.Group();
    shadow(THREE, g, s, 5, 5);
    for (const sd of [-1, 1]) {
      box(THREE, g, M.copper, 1.2, 0.06, 4.2, sd * 2.7, 0.03, 0);
      box(THREE, g, M.metal, 0.5, 0.9, 3.6, sd * 2.6, 0.5, 0);
    }
    box(THREE, g, M.alu, 5, 1.4, 5, 0, 0.75, 0);
    cyl(THREE, g, M.led, 1.85, 0.08, 0, 1.47, 0, 48);
    box(THREE, g, M.dot, 0.8, 0.04, 0.8, -1.95, 1.47, -1.95).rotation.y = Math.PI / 4;
    return g;
  },
  // 7 publications: shielded power inductor
  (THREE, M, s) => {
    const g = new THREE.Group();
    shadow(THREE, g, s, 5, 5);
    for (const sd of [-1, 1]) {
      box(THREE, g, M.copper, 1.6, 0.06, 3.4, sd * 2.4, 0.03, 0);
      box(THREE, g, M.metal, 0.5, 1.4, 2.6, sd * 2.55, 0.75, 0);
    }
    box(THREE, g, M.body, 5, 2.6, 5, 0, 1.36, 0);
    cyl(THREE, g, M.dot, 1.7, 0.04, 0, 2.68, 0, 48);
    return g;
  },
  // 8 volunteer: SOT-23
  (THREE, M, s) => {
    const g = new THREE.Group();
    shadow(THREE, g, s, 4.4, 4.4);
    box(THREE, g, M.body, 4.4, 1.5, 2.4, 0, 0.95, 0);
    gullLead(THREE, g, M, -1.45, 1.2, 2.4, 0.8, 1, false);
    gullLead(THREE, g, M, 1.45, 1.2, 2.4, 0.8, 1, false);
    gullLead(THREE, g, M, 0, 1.2, 2.4, 0.8, -1, false);
    return g;
  },
  // 9 languages: tactile switch
  (THREE, M, s) => {
    const g = new THREE.Group();
    shadow(THREE, g, s, 6, 6);
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        box(THREE, g, M.copper, 1.5, 0.06, 1.2, x * 3.5, 0.03, z * 2.2);
        box(THREE, g, M.metal, 1.2, 0.14, 0.7, x * 3.3, 0.12, z * 2.2);
      }
    }
    box(THREE, g, M.body, 6, 1.0, 6, 0, 0.55, 0);
    box(THREE, g, M.metal, 6.05, 0.2, 6.05, 0, 1.1, 0);
    cyl(THREE, g, M.body, 1.7, 1.3, 0, 1.85, 0, 40);
    return g;
  },
];

// QFP with n leads per side on copper pads, the mark beside the name.
const buildChip = (THREE, M, s) => {
  const g = new THREE.Group();
  const B = 10;
  const n = 11;
  const pitch = 0.8;
  shadow(THREE, g, s, B + 2.6, B + 2.6);
  box(THREE, g, M.body, B, 1.4, B, 0, 0.85, 0);
  for (let i = 0; i < n; i++) {
    const p = (i - (n - 1) / 2) * pitch;
    for (const sd of [-1, 1]) {
      gullLead(THREE, g, M, p, B / 2, B / 2 + 1.5, 0.8, sd, false);
      gullLead(THREE, g, M, p, B / 2, B / 2 + 1.5, 0.8, sd, true);
    }
  }
  cyl(THREE, g, M.dot, 0.55, 0.02, -B / 2 + 1.3, 1.56, -B / 2 + 1.3, 24);
  return g;
};

// Rotate a part by the turn, then scale and move it so its projected outline is centred
// on (cx, 0) in the view and fits maxW by maxH.
const fit = (THREE, g, s, cx, maxW, maxH, maxScale) => {
  g.rotation.y = s.turn;
  g.updateMatrixWorld(true);
  // fit the part itself; its soft shadow may reach a little beyond
  const bb = new THREE.Box3();
  g.children.forEach((c) => {
    if (!c.userData.shadow) bb.expandByObject(c);
  });
  const ct = Math.cos(s.tilt);
  const st = Math.sin(s.tilt);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const X of [bb.min.x, bb.max.x]) {
    for (const Y of [bb.min.y, bb.max.y]) {
      for (const Z of [bb.min.z, bb.max.z]) {
        const sy = Y * ct - Z * st;
        minX = Math.min(minX, X);
        maxX = Math.max(maxX, X);
        minY = Math.min(minY, sy);
        maxY = Math.max(maxY, sy);
      }
    }
  }
  // the box overstates a rotated part's outline a little; that only adds margin
  const k = Math.min(maxW / (maxX - minX), maxH / (maxY - minY), maxScale);
  g.scale.setScalar(k);
  const mx = ((minX + maxX) / 2) * k;
  const my = ((minY + maxY) / 2) * k;
  g.position.x = cx - mx;
  g.position.z = my / st;
};

const viewCamera = (THREE, s, left, right, halfH) => {
  const camera = new THREE.OrthographicCamera(left, right, halfH, -halfH, -500, 500);
  camera.position.set(0, Math.sin(s.tilt) * 200, Math.cos(s.tilt) * 200);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  return camera;
};

export default {
  chip: {
    width: 360,
    height: 360,
    format: 'png',
    as: 'img',
    draw({ THREE, variables, colors }) {
      const s = settings(variables, colors);
      const M = materials(THREE, s);
      const scene = new THREE.Scene();
      addLights(THREE, scene);
      const chip = buildChip(THREE, M, s);
      fit(THREE, chip, s, 10, 17.6, 17.6, 10);
      scene.add(chip);
      return { scene, camera: viewCamera(THREE, s, 0, 20, 10) };
    },
  },
  parts: {
    width: CELLS * CELL_PX,
    height: Math.round((CELL_PX * CELL_H) / CELL_W),
    format: 'png',
    as: 'background',
    draw({ THREE, variables, colors }) {
      const s = settings(variables, colors);
      const M = materials(THREE, s);
      const scene = new THREE.Scene();
      addLights(THREE, scene);
      PARTS.forEach((make, i) => {
        const part = make(THREE, M, s);
        fit(THREE, part, s, i * CELL_W + CELL_W / 2, CELL_W * 0.8, CELL_H * 0.82, 1.4);
        scene.add(part);
      });
      return { scene, camera: viewCamera(THREE, s, 0, CELLS * CELL_W, CELL_H / 2) };
    },
  },
};
