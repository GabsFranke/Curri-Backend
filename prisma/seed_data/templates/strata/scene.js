// Strata: every page is a 3D picture. Frosted glass slabs with rounded bevels
// float over a lit, deep backdrop and cast soft shadows onto it. One scene unit is
// one millimetre and the camera is orthographic and looks straight at the page, so a
// slab drawn at x 8..70 mm sits exactly under a CSS box at the same place. Every
// number comes from style_variables.layout.grid, the same numbers the CSS reads. No
// text is drawn here; the HTML text sits on the slabs.
//
// Spots:
//   cover  the whole of page 1: header slab, side slab and main slab, as an <img>.
//   strip  the page from page 2 on: backdrop and both column slabs at their page-1
//          positions, as a CSS background that repeats down the page. Below the
//          header everything is a function of x only (lights are directional, the
//          backdrop is one colour, the slab sheen runs across the page), so the
//          picture is a short slice that repeats at its own size: no seam inside a
//          page or at a page join.
//   foot   the last thing on the last page: the bottom caps of both slabs, with
//          their shadows, on the same backdrop. Drawn in the same way as the strip,
//          so it joins it without a visible edge.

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
    footH: num(g.foot_height, 24),
    slabPad: num(g.slab_padding, 8),
  };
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
    positions.push(ix + dx * radius, iy + dy * radius, iz + dz * radius);
    normals.push(dx, dy, dz);
    colorAt(color, ix + dx * radius, iy + dy * radius);
    colors.push(color.r, color.g, color.b);
    return positions.length / 3 - 1;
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

// kind: 'cover' (the page), 'strip' (a slice of the body of any later page) or 'foot'
// (the bottom of the last page). The slice and the foot are `regionH` mm tall.
function drawPage({ THREE, renderer, colors, variables, width, height }, kind) {
  const grid = readGrid(variables);
  const { W, H, inset, gap, headerH, railW, radius, depth, lift, footH, slabPad } = grid;
  const regionH = kind === 'cover' ? H : (height / width) * W;
  const TAU = Math.PI * 2;

  const backdrop = new THREE.Color(pick(colors, 'theme', 'backdrop', '#0A3342'));
  const glow = new THREE.Color(pick(colors, 'theme', 'backdrop_glow', '#0F6E86'));
  const slabHeader = new THREE.Color(pick(colors, 'theme', 'slab_header', '#0D2530'));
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

  // The sheen runs across the page (x only) so it is the same on every page and at every
  // height: that is what lets the strip be a thin slice and the foot join it.
  const sheen = (px) => 0.5 + 0.5 * Math.cos((TAU * px) / (W * 1.3));

  // Backdrop: one colour (it is also the page colour below the foot). Only the top of
  // page 1 gets a soft pool of light, far from where the foot and the strip are.
  const bw = W + 120;
  const bh = regionH + 240;
  const backGeo = new THREE.PlaneGeometry(bw, bh, Math.round(bw / 5), Math.round(bh / 5));
  const bpos = backGeo.attributes.position;
  const bcol = new Float32Array(bpos.count * 3);
  const tmp = new THREE.Color();
  const cx = W / 2;
  const cy = -regionH / 2;
  for (let i = 0; i < bpos.count; i++) {
    const px = bpos.getX(i) + cx;
    const py = -(bpos.getY(i) + cy);
    let s = 0;
    if (kind === 'cover') {
      const along = 0.5 + 0.5 * Math.cos((TAU * (px - 30)) / (W * 1.1));
      s = Math.exp(-Math.pow(py / 95, 2)) * (0.35 + 0.65 * along);
    }
    tmp.copy(backdrop).lerp(glow, 0.85 * s);
    bcol[i * 3] = tmp.r;
    bcol[i * 3 + 1] = tmp.g;
    bcol[i * 3 + 2] = tmp.b;
  }
  backGeo.setAttribute('color', new THREE.BufferAttribute(bcol, 3));
  const backMesh = new THREE.Mesh(backGeo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  backMesh.position.set(cx, cy, 0);
  backMesh.receiveShadow = true;
  scene.add(backMesh);

  const lightMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.38,
    metalness: 0,
  });
  const smokedMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.3,
    metalness: 0.05,
  });

  // Page coordinates (mm, y down) to world (y up): the slab spans x0..x1 and y0..y1.
  const addSlab = (x0, y0, x1, y1, smoked) => {
    const geo = roundedBox(THREE, x1 - x0, y1 - y0, depth, radius, 5, (out, lx) => {
      const g = sheen((x0 + x1) / 2 + lx);
      if (smoked) out.copy(slabHeader).lerp(rim, 0.07 * g);
      else out.copy(slabLight).lerp(slabShade, 0.42 * g);
    });
    const mesh = new THREE.Mesh(geo, smoked ? smokedMaterial : lightMaterial);
    mesh.position.set((x0 + x1) / 2, -(y0 + y1) / 2, lift + depth / 2);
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
  const railX1 = inset + railW;
  const mainX0 = railX1 + gap;
  const mainX1 = W - inset;
  if (kind === 'cover') {
    // The column slabs run off the foot of the page: the strip continues them.
    const bottom = H + 20;
    addSlab(inset, inset, W - inset, inset + headerH, true);
    addSlab(inset, top, railX1, bottom, false);
    addSlab(mainX0, top, mainX1, bottom, false);
    addTab(inset + 10, inset + grid.tabOffset);
    addTab(inset + slabPad, top + grid.tabOffset);
    addTab(mainX0 + slabPad, top + grid.tabOffset);
  } else {
    // Both slabs run past the top of the slice; in the foot they end slabPad below its top
    // (the text ends at the top of the foot), with a rounded bevel and a shadow.
    const end = kind === 'foot' ? slabPad : regionH + 80;
    addSlab(inset, -80, railX1, end, false);
    addSlab(mainX0, -80, mainX1, end, false);
  }

  // Light: a key from the upper left (shadows fall to the lower right), a cool rim
  // from the right and an even fill. All directional, so lighting does not depend on
  // where on the page a point is.
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb8cdd4, 1.35));
  const key = new THREE.DirectionalLight(0xfffcf8, 1.75);
  key.position.set(cx - 90, cy + 120, 190);
  key.target.position.set(cx, cy, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 5;
  key.shadow.blurSamples = 14;
  key.shadow.bias = -0.0004;
  const sc = key.shadow.camera;
  const span = Math.max(W, regionH) * 0.62 + 120;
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

  const camera = new THREE.OrthographicCamera(0, W, 0, -regionH, 1, 400);
  camera.position.set(0, 0, 200);
  return { scene, camera };
}

// 200 dpi is 7.876 px per mm. The strip is a 296 px (37.6 mm) slice of the page body that the CSS
// repeats down the page at its own size; the foot is the 24 mm (189 px) bottom of the last page.
export default {
  cover: {
    width: 1654,
    height: 2339,
    format: 'jpeg',
    as: 'img',
    draw: (args) => drawPage(args, 'cover'),
  },
  strip: {
    width: 1654,
    height: 296,
    format: 'jpeg',
    as: 'background',
    draw: (args) => drawPage(args, 'strip'),
  },
  foot: {
    width: 1654,
    height: 189,
    format: 'jpeg',
    as: 'img',
    draw: (args) => drawPage(args, 'foot'),
  },
};
