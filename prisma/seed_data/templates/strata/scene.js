// Strata: the page itself is the 3D picture. Frosted glass slabs with rounded
// bevels float over a lit, deep backdrop and cast soft shadows onto it. One scene
// unit is one millimetre and the camera is orthographic and looks straight at the
// page, so a slab drawn at x 8..70 mm sits exactly under a CSS box at the same
// place. Every number comes from style_variables.layout.grid, the same numbers the
// CSS reads. No text is drawn here; the HTML text sits on the slabs.
//
// Spots:
//   cover  the whole of page 1, a JPEG shown in an <img>.
//   strip  the side-column slab as a vertical strip, one page tall, repeated down
//          the later pages as a CSS background. Everything in it is a function of y
//          with period equal to the page height, and the slab runs past both ends
//          of the tile, so the top and bottom edges meet without a seam.

const num = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

const pick = (colors, group, key, fallback) => {
  const value = colors && colors[group] && colors[group][key];
  return typeof value === 'string' && value ? value : fallback;
};

function readGrid(variables) {
  const g = (variables && variables.layout && variables.layout.grid) || {};
  const grid = {
    W: num(g.page_width, 210),
    H: num(g.page_height, 297),
    inset: num(g.inset, 8),
    gap: num(g.gap, 6),
    headerH: num(g.header_height, 66),
    railW: num(g.rail_width, 62),
    radius: num(g.slab_radius, 3.2),
    depth: num(g.slab_depth, 7),
    lift: num(g.slab_lift, 10),
    tabW: num(g.tab_width, 20),
    tabOffset: num(g.tab_offset, 3.4),
  };
  grid.stripW = grid.inset + grid.railW + grid.gap;
  return grid;
}

// Axis values for a rounded box: a few steps inside each rounded band, none in the middle.
function axisValues(half, radius, steps) {
  const values = [];
  for (let k = 0; k <= steps; k++) values.push(-half + (radius * k) / steps);
  for (let k = 0; k <= steps; k++) values.push(half - radius + (radius * k) / steps);
  return values;
}

// A box whose edges and corners are rounded with one radius, with exact smooth normals.
// colorAt(lx, ly) gives the vertex colour from the vertex position in the box's own space.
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
  const clamp = (v, half) => Math.max(-(half - radius), Math.min(half - radius, v));
  const color = new THREE.Color();

  const addVertex = (bx, by, bz) => {
    const ix = clamp(bx, hx);
    const iy = clamp(by, hy);
    const iz = clamp(bz, hz);
    let dx = bx - ix;
    let dy = by - iy;
    let dz = bz - iz;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len;
    dy /= len;
    dz /= len;
    const px = ix + dx * radius;
    const py = iy + dy * radius;
    const pz = iz + dz * radius;
    positions.push(px, py, pz);
    normals.push(dx, dy, dz);
    colorAt(color, px, py);
    colors.push(color.r, color.g, color.b);
    return positions.length / 3 - 1;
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

function drawPage({ THREE, renderer, colors, variables, width, height }, kind) {
  const grid = readGrid(variables);
  const { W, H, inset, gap, headerH, railW, radius, depth, lift } = grid;
  const regionW = kind === 'strip' ? grid.stripW : W;
  const TAU = Math.PI * 2;

  const backdrop = new THREE.Color(pick(colors, 'theme', 'backdrop', '#071E27'));
  const glow = new THREE.Color(pick(colors, 'theme', 'backdrop_glow', '#15566A'));
  const edge = new THREE.Color(pick(colors, 'theme', 'backdrop_edge', '#04141B'));
  const slabHeader = new THREE.Color(pick(colors, 'theme', 'slab_header', '#14323E'));
  const slabLight = new THREE.Color(pick(colors, 'theme', 'slab_light', '#F0F5F6'));
  const slabShade = new THREE.Color(pick(colors, 'theme', 'slab_shade', '#CBDADF'));
  const accent = new THREE.Color(pick(colors, 'theme', 'accent', '#FF6B4A'));
  const rim = new THREE.Color(pick(colors, 'theme', 'rim', '#A6E6F4'));

  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();
  scene.background = backdrop.clone();

  // Studio reflections: bright panels around a dark room, baked to an environment map
  // so the bevels pick up thin bright edges.
  const studio = new THREE.Scene();
  studio.background = new THREE.Color(0x0a1217);
  const panel = (c, intensity, w, h, x, y, z) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(intensity), side: THREE.DoubleSide }),
    );
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    studio.add(m);
  };
  panel('#ffffff', 5, 16, 6, -8, 10, 8);
  panel(rim, 4, 5, 16, 11, 0, 4);
  panel('#ffffff', 3, 18, 4, 0, -10, 6);
  panel(accent, 1.6, 10, 5, 6, -4, -8);
  panel('#ffffff', 2, 5, 14, -12, -2, 3);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(studio, 0.04).texture;
  pmrem.dispose();

  // Page coordinates (mm, y down) to world (y up); the box centre of a slab.
  const placeSlab = (mesh, x0, y0, x1, y1, z) => {
    mesh.position.set((x0 + x1) / 2, -(y0 + y1) / 2, z);
  };

  // One smooth sheen over the page, periodic in y with the page height so that the
  // strip tiles without a seam. x only tilts it.
  const sheen = (px, py) => 0.5 + 0.5 * Math.cos(TAU * (py / H - px / (W * 1.4)));

  // Backdrop: a deep field with soft pools of light, vertex coloured.
  const bw = regionW + 120;
  const bh = H + 240;
  const backGeo = new THREE.PlaneGeometry(bw, bh, Math.round(bw / 5), Math.round(bh / 5));
  const bpos = backGeo.attributes.position;
  const bcol = new Float32Array(bpos.count * 3);
  const tmp = new THREE.Color();
  const cx = regionW / 2;
  const cy = -H / 2;
  for (let i = 0; i < bpos.count; i++) {
    const px = bpos.getX(i) + cx;
    const py = -(bpos.getY(i) + cy);
    const s = Math.pow(sheen(px * 1.0, py + 40), 1.5);
    tmp.copy(edge).lerp(backdrop, 0.55 + 0.45 * Math.min(1, px / 60)).lerp(glow, 0.9 * s);
    bcol[i * 3] = tmp.r;
    bcol[i * 3 + 1] = tmp.g;
    bcol[i * 3 + 2] = tmp.b;
  }
  backGeo.setAttribute('color', new THREE.BufferAttribute(bcol, 3));
  const backMesh = new THREE.Mesh(backGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }));
  backMesh.position.set(cx, cy, 0);
  backMesh.receiveShadow = true;
  scene.add(backMesh);

  const lightMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.5,
    metalness: 0,
    clearcoat: 0.7,
    clearcoatRoughness: 0.3,
    envMapIntensity: 0.25,
  });
  const smokedMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.28,
    metalness: 0.1,
    clearcoat: 1,
    clearcoatRoughness: 0.18,
    envMapIntensity: 0.9,
  });

  const addSlab = (x0, y0, x1, y1, smoked) => {
    const w = x1 - x0;
    const h = y1 - y0;
    const geo = roundedBox(THREE, w, h, depth, radius, 5, (out, lx, ly) => {
      const px = (x0 + x1) / 2 + lx;
      const py = (y0 + y1) / 2 - ly;
      const g = sheen(px, py);
      if (smoked) out.copy(slabHeader).lerp(rim, 0.07 * g);
      else out.copy(slabLight).lerp(slabShade, 0.42 * g);
    });
    const mesh = new THREE.Mesh(geo, smoked ? smokedMaterial : lightMaterial);
    placeSlab(mesh, x0, y0, x1, y1, lift + depth / 2);
    mesh.castShadow = true;
    scene.add(mesh);
    return mesh;
  };

  // A small coral tab lying on the top edge of a slab, next to where its text starts.
  const addTab = (x, y) => {
    const tabH = 1.3;
    const geo = roundedBox(THREE, grid.tabW, tabH, 0.9, 0.4, 3, (out) => out.copy(accent));
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, emissive: accent, emissiveIntensity: 0.55 }),
    );
    mesh.position.set(x + grid.tabW / 2, -(y + tabH / 2), lift + depth + 0.1);
    scene.add(mesh);
  };

  const top = inset + headerH + gap;
  // Page 1's slabs run off the foot of the page, as the strip continues them, so text
  // that runs past the page break on screen never lands on the backdrop.
  const bottom = H + 20;
  const railX1 = inset + railW;
  const mainX0 = railX1 + gap;
  const mainX1 = W - inset;
  if (kind === 'cover') {
    addSlab(inset, inset, W - inset, inset + headerH, true);
    addSlab(inset, top, railX1, bottom, false);
    addSlab(mainX0, top, mainX1, bottom, false);
    const padH = 10;
    addTab(inset + padH, inset + grid.tabOffset);
    addTab(inset + 8, top + grid.tabOffset);
    addTab(mainX0 + 8, top + grid.tabOffset);
  } else {
    // Runs past both ends of the tile so no end cap is ever in view.
    addSlab(inset, -80, railX1, H + 80, false);
  }

  // Light: a warm key from the upper left (shadows fall to the lower right), a cool
  // rim from the right and an even fill. All are directional, so lighting does not
  // depend on where on the page a point is: the strip stays periodic.
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6f8c96, 0.34));
  const key = new THREE.DirectionalLight(0xfffcf8, 0.85);
  key.position.set(cx - 90, cy + 120, 190);
  key.target.position.set(cx, cy, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 5;
  key.shadow.blurSamples = 14;
  key.shadow.bias = -0.0004;
  const sc = key.shadow.camera;
  const span = Math.max(regionW, H) * 0.62 + 120;
  sc.left = -span;
  sc.right = span;
  sc.top = span;
  sc.bottom = -span;
  sc.near = 20;
  sc.far = 520;
  scene.add(key);
  scene.add(key.target);
  const rimLight = new THREE.DirectionalLight(rim.clone().lerp(new THREE.Color(0xffffff), 0.6), 0.4);
  rimLight.position.set(cx + 150, cy + 30, 60);
  rimLight.target.position.set(cx, cy, 0);
  scene.add(rimLight);
  scene.add(rimLight.target);
  const under = new THREE.DirectionalLight(0xffffff, 0.3);
  under.position.set(cx - 40, cy - 160, 120);
  under.target.position.set(cx, cy, 0);
  scene.add(under);
  scene.add(under.target);

  const camera = new THREE.OrthographicCamera(0, regionW, 0, -H, 1, 400);
  camera.position.set(0, 0, 200);
  return { scene, camera };
}

export default {
  cover: {
    width: 1654,
    height: 2339,
    format: 'jpeg',
    as: 'img',
    draw: (args) => drawPage(args, 'cover'),
  },
  strip: {
    width: 599,
    height: 2339,
    format: 'jpeg',
    as: 'background',
    draw: (args) => drawPage(args, 'strip'),
  },
};
