// Strata: every box on the page is a frosted glass slab over a lit, pleated backdrop.
// Two baked spots, both background spots:
//   slab      one glass slab (bevelled rounded edge, soft shadow, uniform frosted centre) as a
//             transparent PNG. The CSS puts it on every box as a 9-slice border-image, so a
//             box of any size gets real 3D edges. It sits on .cv-container; --scene inherits.
//   backdrop  a pleated backdrop tile, uniform in y, repeated down the page.
// The look is set by style_variables.scene (glass, bevel, shadow, light, backdrop); every
// key has a fallback. One scene unit is one millimetre; the camera is orthographic.
//
// The slab image is 78 x 78 mm at 8 px/mm: a 60 x 60 mm slab at x 4..64, y 3..63, so the
// margins are left 4, top 3, right 14, bottom 15 mm. The CSS slices it at 12, 11, 22 and
// 23 mm from the left, top, right and bottom, which keeps the whole bevel and shadow in the
// slices and only the plain centre stretched.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mm = (value, fallback, lo, hi) => {
  const n = parseFloat(value);
  return clamp(Number.isFinite(n) ? n : fallback, lo, hi);
};
const pct = (value, fallback) => {
  const n = parseFloat(value);
  return clamp((Number.isFinite(n) ? n : fallback) / 100, 0, 1);
};
const rawPct = (value, fallback) => {
  const n = parseFloat(value);
  return (Number.isFinite(n) ? n : fallback) / 100;
};
const hex = (value, fallback) => (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback);

function readScene(variables) {
  const s = (variables && variables.scene) || {};
  const glass = s.glass || {};
  const bevel = s.bevel || {};
  const shadow = s.shadow || {};
  const light = s.light || {};
  const back = s.backdrop || {};
  return {
    tint: hex(glass.tint, '#FBFEFE'),
    opacity: clamp(pct(glass.opacity, 100), 0.4, 1),
    gloss: pct(glass.gloss, 60),
    radius: mm(bevel.radius, 3.2, 1, 6),
    shine: pct(bevel.shine, 40),
    shadowStrength: pct(shadow.strength, 62),
    shadowSoftness: pct(shadow.softness, 50),
    lift: mm(shadow.distance, 10, 4, 11),
    direction: clamp(pct(light.direction, 20), 0, 0.45),
    height: clamp(pct(light.height, 60), 0.3, 1),
    brightness: clamp(pct(light.brightness, 100), 0.5, 1),
    backColor: hex(back.color, '#0A3342'),
    relief: pct(back.relief, 40),
    pleat: mm(back.pleat_width, 38, 15, 90),
    backBrightness: clamp(rawPct(back.brightness, 100), 0.5, 1.5),
  };
}

// Axis values for a rounded box: a few steps inside each rounded band, none in the middle.
function axisValues(half, radius, steps) {
  const values = [];
  for (let k = 0; k <= steps; k++) values.push(-half + (radius * k) / steps);
  for (let k = 0; k <= steps; k++) values.push(half - radius + (radius * k) / steps);
  return values;
}

// A box whose edges and corners are rounded with one radius, with exact smooth normals.
// colorAt(out, lx, ly) sets the vertex colour from the vertex position in the box's own space.
function roundedBox(THREE, w, h, d, radius, steps, colorAt) {
  const hx = w / 2;
  const hy = h / 2;
  const hz = d / 2;
  const xs = axisValues(hx, radius, steps);
  const ys = axisValues(hy, radius, steps);
  const zs = axisValues(hz, radius, steps);
  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];
  const clampTo = (v, half) => Math.max(-(half - radius), Math.min(half - radius, v));
  const color = new THREE.Color();

  const addVertex = (bx, by, bz) => {
    const ix = clampTo(bx, hx);
    const iy = clampTo(by, hy);
    const iz = clampTo(bz, hz);
    let dx = bx - ix;
    let dy = by - iy;
    let dz = bz - iz;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len;
    dy /= len;
    dz /= len;
    positions.push(ix + dx * radius, iy + dy * radius, iz + dz * radius);
    normals.push(dx, dy, dz);
    colorAt(color, ix + dx * radius, iy + dy * radius);
    colors.push(color.r, color.g, color.b);
  };

  // Keep each triangle's winding facing along its vertex normals.
  const pushTriangle = (a, b, c) => {
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const ux = positions[b * 3] - ax, uy = positions[b * 3 + 1] - ay, uz = positions[b * 3 + 2] - az;
    const vx = positions[c * 3] - ax, vy = positions[c * 3 + 1] - ay, vz = positions[c * 3 + 2] - az;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const dot = cx * normals[a * 3] + cy * normals[a * 3 + 1] + cz * normals[a * 3 + 2];
    if (dot >= 0) indices.push(a, b, c);
    else indices.push(a, c, b);
  };

  const addFace = (us, vs, map) => {
    const base = positions.length / 3;
    for (const v of vs) for (const u of us) addVertex(...map(u, v));
    const row = us.length;
    for (let j = 0; j < vs.length - 1; j++) {
      for (let i = 0; i < us.length - 1; i++) {
        const a = base + j * row + i;
        const b = a + 1;
        const c = a + row;
        const e = c + 1;
        pushTriangle(a, b, e);
        pushTriangle(a, e, c);
      }
    }
  };

  addFace(xs, ys, (u, v) => [u, v, hz]);
  addFace(xs, ys, (u, v) => [u, v, -hz]);
  addFace(zs, ys, (u, v) => [hx, v, u]);
  addFace(zs, ys, (u, v) => [-hx, v, u]);
  addFace(xs, zs, (u, v) => [u, hy, v]);
  addFace(xs, zs, (u, v) => [u, -hy, v]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

function setUp(THREE, renderer) {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
}

export default {
  slab: {
    width: 624,
    height: 624,
    format: 'png',
    as: 'background',
    draw({ THREE, renderer, variables }) {
      const o = readScene(variables);
      setUp(THREE, renderer);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.VSMShadowMap;
      const scene = new THREE.Scene();
      const W = 78;
      const H = 78;
      const depth = Math.max(7, o.radius * 2 + 1);
      const tint = new THREE.Color(o.tint);
      const slabGeo = roundedBox(THREE, 60, 60, depth, o.radius, 5, (out) => out.copy(tint));
      const material = new THREE.MeshPhysicalMaterial({
        vertexColors: true,
        roughness: 0.6,
        metalness: 0,
        clearcoat: o.gloss,
        clearcoatRoughness: 0.12,
        transparent: o.opacity < 0.999,
        opacity: o.opacity,
      });
      const slab = new THREE.Mesh(slabGeo, material);
      slab.position.set(34, -33, o.lift + depth / 2);
      slab.castShadow = true;
      scene.add(slab);

      // The shadow lands on a ground with a hole where the slab sits, so a see-through glass
      // does not show a shadow under itself (the centre stays one even colour).
      const shape = new THREE.Shape();
      shape.moveTo(-100, -100);
      shape.lineTo(W + 100, -100);
      shape.lineTo(W + 100, H + 100);
      shape.lineTo(-100, H + 100);
      shape.lineTo(-100, -100);
      const r = o.radius;
      const x0 = 5;
      const x1 = 63;
      const y0 = 4;
      const y1 = 62;
      const hole = new THREE.Path();
      hole.moveTo(x0 + r, y0);
      hole.lineTo(x1 - r, y0);
      hole.quadraticCurveTo(x1, y0, x1, y0 + r);
      hole.lineTo(x1, y1 - r);
      hole.quadraticCurveTo(x1, y1, x1 - r, y1);
      hole.lineTo(x0 + r, y1);
      hole.quadraticCurveTo(x0, y1, x0, y1 - r);
      hole.lineTo(x0, y0 + r);
      hole.quadraticCurveTo(x0, y0, x0 + r, y0);
      shape.holes.push(hole);
      const ground = new THREE.Mesh(
        new THREE.ShapeGeometry(shape),
        new THREE.ShadowMaterial({ opacity: o.shadowStrength, color: 0x021016, side: THREE.DoubleSide }),
      );
      ground.scale.set(1, -1, 1);
      ground.receiveShadow = true;
      scene.add(ground);

      const cx = W / 2;
      const cy = -H / 2;
      scene.add(new THREE.HemisphereLight(0xffffff, 0xb8cdd4, 1.35 * o.brightness));
      const key = new THREE.DirectionalLight(0xfffcf8, 1.75 * o.brightness);
      key.position.set(cx - 150 + 300 * o.direction, cy + 40 + 133 * o.height, 190);
      key.target.position.set(cx, cy, 0);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.radius = 1 + 8 * o.shadowSoftness;
      key.shadow.blurSamples = 14;
      key.shadow.bias = -0.0004;
      const sc = key.shadow.camera;
      sc.left = -260;
      sc.right = 260;
      sc.top = 260;
      sc.bottom = -260;
      sc.near = 20;
      sc.far = 520;
      scene.add(key);
      scene.add(key.target);
      const rim = new THREE.DirectionalLight(0xe8f6fb, 1.1 * o.shine * o.brightness);
      rim.position.set(cx + 150, cy + 30, 60);
      rim.target.position.set(cx, cy, 0);
      scene.add(rim);
      scene.add(rim.target);

      const camera = new THREE.OrthographicCamera(0, W, 0, -H, 1, 400);
      camera.position.set(0, 0, 200);
      return { scene, camera };
    },
  },
  // 210 x 37.6 mm (1654 x 296 px) and uniform in y: the CSS repeats it down the page.
  backdrop: {
    width: 1654,
    height: 296,
    format: 'jpeg',
    as: 'background',
    draw({ THREE, renderer, variables }) {
      const o = readScene(variables);
      setUp(THREE, renderer);
      renderer.shadowMap.enabled = false;
      const scene = new THREE.Scene();
      const W = 210;
      const H = (296 / 1654) * 210;
      scene.background = new THREE.Color(o.backColor);
      const geo = new THREE.PlaneGeometry(W + 20, H + 20, 420, 4);
      const pos = geo.attributes.position;
      const tri = (t) => Math.abs((((t % 1) + 1) % 1) - 0.5) * 2;
      const amp = 7.5 * o.relief;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i) + W / 2;
        pos.setZ(i, 0.75 * amp * tri(x / o.pleat) + 0.25 * amp * tri(x / (o.pleat / 3) + 0.3));
      }
      geo.computeVertexNormals();
      const base = new THREE.Color(o.backColor).multiplyScalar(1.08);
      const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: base, flatShading: true }));
      mesh.position.set(W / 2, -H / 2, 0);
      scene.add(mesh);
      scene.add(new THREE.HemisphereLight(0xffffff, 0xb8cdd4, 1.3 * o.backBrightness));
      const key = new THREE.DirectionalLight(0xfff4e8, 1.3 * o.backBrightness);
      key.position.set(-150 + 300 * o.direction, 40 + 133 * o.height, 90);
      key.target.position.set(W / 2, -H / 2, 0);
      scene.add(key);
      scene.add(key.target);
      const camera = new THREE.OrthographicCamera(0, W, 0, -H, 1, 400);
      camera.position.set(0, 0, 200);
      return { scene, camera };
    },
  },
};
