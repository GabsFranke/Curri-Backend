// Storey: two pictures.
// "model": an exploded axonometric of a small building, seen in true isometric. Each
// storey (slab, columns, core, glazing, a duct and a pipe run under the slab) floats
// a gap above the one below, joined by dashed guide lines, like a coordination model
// pulled apart floor by floor. Transparent PNG, floated at the top right of page 1.
// "slab": one floor slab in the same view, the marker in front of every section title.
// Settings: variables.scene.building, .services and .marker; sizes from layout.grid.

const num = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const str = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim() : fallback);
const bool = (v, fallback) => (typeof v === 'boolean' ? v : v === 'false' ? false : v === 'true' ? true : fallback);

const PPM_MODEL = 8;
const PPM_MARKER = 14;

const grid = (variables) => (variables && variables.layout && variables.layout.grid) || {};
const modelSize = (variables) => {
  const g = grid(variables);
  return { w: clamp(num(g.model_width, 66), 20, 150), h: clamp(num(g.model_height, 86), 20, 250) };
};
const markerSize = (variables) => {
  const g = grid(variables);
  return { w: clamp(num(g.marker_width, 9), 3, 30), h: clamp(num(g.marker_height, 6), 3, 30) };
};

const settings = (variables) => {
  const s = (variables && variables.scene) || {};
  const b = s.building || {};
  const v = s.services || {};
  const m = s.marker || {};
  return {
    storeys: Math.round(clamp(num(b.storeys, 3), 1, 8)),
    gap: clamp(num(b.explode_gap, 9), 0, 30),
    slab: str(b.slab_color, '#E6EBEF'),
    edge: str(b.edge_color, '#46525D'),
    core: str(b.core_color, '#9AA7B2'),
    glazing: str(b.glazing_color, '#7FB6CC'),
    showGlazing: bool(b.show_glazing, true),
    duct: str(v.duct_color, '#E0703A'),
    pipe: str(v.pipe_color, '#1F6F8B'),
    showServices: bool(v.show_services, true),
    marker: str(m.color, '#1F6F8B'),
    markerEdge: str(m.edge_color, '#16202A'),
  };
};

// Lights shared by both pictures: soft fill plus a key light from the upper left,
// so the three visible faces of a box read as three tones.
const addLights = (THREE, scene) => {
  scene.add(new THREE.AmbientLight(0xffffff, 1.45));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(-0.35, 1, 0.75);
  scene.add(key);
};

// True isometric camera, framed on a box of world size (spanW by spanH), centred on
// (cx, cy) in view space.
const isoCamera = (THREE, aspect, bounds) => {
  const { minX, maxX, minY, maxY, pad } = bounds;
  let w = maxX - minX;
  let h = maxY - minY;
  w *= 1 + pad * 2;
  h *= 1 + pad * 2;
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  const cx = (minX + maxX) / 2;
  // keep the model at the top of the frame, so the free space falls below it
  const top = maxY + (maxY - minY) * pad;
  const camera = new THREE.OrthographicCamera(cx - w / 2, cx + w / 2, top, top - h, -500, 500);
  return camera;
};

// The view basis of the isometric camera looking along -(1,1,1).
const viewBasis = (THREE) => {
  const dir = new THREE.Vector3(1, 1, 1).normalize();
  const right = new THREE.Vector3(1, 0, -1).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right).normalize();
  return { dir, right, up };
};

const placeCamera = (THREE, camera) => {
  const { dir, up } = viewBasis(THREE);
  camera.position.copy(dir).multiplyScalar(200);
  camera.up.copy(up);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
};

// Projected extent of a set of world points on the camera's view plane.
const projectBounds = (THREE, points, pad) => {
  const { right, up } = viewBasis(THREE);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    const x = p.dot(right);
    const y = p.dot(up);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minX, maxX, minY, maxY, pad };
};

const solid = (THREE, color, extra = {}) =>
  new THREE.MeshLambertMaterial({ color: new THREE.Color(color), ...extra });

// A box with its outline drawn, centred at (x, y, z).
const box = (THREE, group, { w, h, d, x, y, z, material, edge, edgeOpacity = 1 }) => {
  const geometry = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  group.add(mesh);
  if (edge) {
    const lines = new THREE.LineSegments(
      new THREE.EdgesGeometry(geometry),
      new THREE.LineBasicMaterial({ color: new THREE.Color(edge), transparent: edgeOpacity < 1, opacity: edgeOpacity }),
    );
    lines.position.copy(mesh.position);
    group.add(lines);
  }
  return mesh;
};

const SIDE = 40; // footprint, model units
const SLAB_T = 1.6;
const STOREY_H = 6.5;

const drawModel = ({ THREE, variables }) => {
  const s = settings(variables);
  const scene = new THREE.Scene();
  addLights(THREE, scene);

  const half = SIDE / 2;
  const pitch = STOREY_H + s.gap;
  const slabMat = solid(THREE, s.slab);
  const coreMat = solid(THREE, s.core);
  const ductMat = solid(THREE, s.duct);
  const pipeMat = solid(THREE, s.pipe);
  const glassMat = new THREE.MeshLambertMaterial({
    color: new THREE.Color(s.glazing),
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const colsAt = [-half + 2, -half / 3, half / 3, half - 2];

  for (let i = 0; i < s.storeys; i++) {
    const base = i * pitch;
    const group = new THREE.Group();
    // floor slab
    box(THREE, group, { w: SIDE, h: SLAB_T, d: SIDE, x: 0, y: base + SLAB_T / 2, z: 0, material: slabMat, edge: s.edge });
    const colH = STOREY_H - SLAB_T;
    const colY = base + SLAB_T + colH / 2;
    // columns on a 4 by 4 grid, perimeter only
    for (const cx of colsAt) {
      for (const cz of colsAt) {
        const perimeter = Math.abs(cx) > half - 3 || Math.abs(cz) > half - 3;
        if (!perimeter) continue;
        box(THREE, group, { w: 1.1, h: colH, d: 1.1, x: cx, y: colY, z: cz, material: coreMat });
      }
    }
    // stair and lift core at the back corner
    box(THREE, group, { w: 9, h: colH, d: 11, x: -half + 8.5, y: colY, z: -half + 9.5, material: coreMat, edge: s.edge, edgeOpacity: 0.7 });
    if (s.showServices) {
      // a main duct along x and a pipe run along z, hung just under the next slab
      const hy = base + STOREY_H - 1.2;
      box(THREE, group, { w: SIDE - 9, h: 1.5, d: 2.6, x: 2, y: hy, z: 4, material: ductMat });
      box(THREE, group, { w: 2.2, h: 1.2, d: 9, x: 12, y: hy, z: -2, material: ductMat });
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, SIDE - 8, 10), pipeMat);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.set(-5, hy - 0.2, 1);
      group.add(pipe);
      const pipe2 = pipe.clone();
      pipe2.position.set(-3.4, hy - 0.2, 1);
      group.add(pipe2);
    }
    if (s.showGlazing) {
      // four glass walls (no top or bottom face, so the gap above each storey stays open)
      const inset = half - 0.6;
      const wallW = SIDE - 1.2;
      const walls = [
        [0, inset, 0],
        [0, -inset, 0],
        [inset, 0, Math.PI / 2],
        [-inset, 0, Math.PI / 2],
      ];
      const frameMat = new THREE.LineBasicMaterial({ color: new THREE.Color(s.glazing), transparent: true, opacity: 0.9 });
      for (const [x, z, rot] of walls) {
        const geometry = new THREE.PlaneGeometry(wallW, colH);
        const wall = new THREE.Mesh(geometry, glassMat);
        wall.position.set(x, colY, z);
        wall.rotation.y = rot;
        wall.renderOrder = 2;
        group.add(wall);
        const frame = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), frameMat);
        frame.position.copy(wall.position);
        frame.rotation.y = rot;
        group.add(frame);
      }
    }
    scene.add(group);
  }

  // roof slab
  const roofY = s.storeys * pitch;
  const roof = new THREE.Group();
  box(THREE, roof, { w: SIDE, h: SLAB_T, d: SIDE, x: 0, y: roofY + SLAB_T / 2, z: 0, material: slabMat, edge: s.edge });
  box(THREE, roof, { w: 10, h: 2.4, d: 7, x: 6, y: roofY + SLAB_T + 1.2, z: -4, material: coreMat, edge: s.edge, edgeOpacity: 0.7 });
  scene.add(roof);

  // dashed guide lines at the corners, from the ground slab up to the roof
  if (s.gap > 0.5) {
    const pts = [];
    for (const [x, z] of [[-half, -half], [half, -half], [half, half], [-half, half]]) {
      pts.push(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, roofY + SLAB_T, z));
    }
    const guides = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineDashedMaterial({ color: new THREE.Color(s.edge), dashSize: 1.1, gapSize: 1.1, transparent: true, opacity: 0.55 }),
    );
    guides.computeLineDistances();
    guides.renderOrder = 3;
    scene.add(guides);
  }

  const top = roofY + SLAB_T + 2.4;
  const corners = [];
  for (const x of [-half, half]) for (const z of [-half, half]) for (const y of [0, top]) corners.push(new THREE.Vector3(x, y, z));
  const { w, h } = modelSize(variables);
  const camera = isoCamera(THREE, w / h, projectBounds(THREE, corners, 0.03));
  placeCamera(THREE, camera);
  return { scene, camera };
};

const drawSlab = ({ THREE, variables }) => {
  const s = settings(variables);
  const scene = new THREE.Scene();
  addLights(THREE, scene);
  const side = 16;
  const t = 2.6;
  const group = new THREE.Group();
  box(THREE, group, { w: side, h: t, d: side, x: 0, y: 0, z: 0, material: solid(THREE, s.marker), edge: s.markerEdge, edgeOpacity: 0.85 });
  scene.add(group);
  const corners = [];
  for (const x of [-side / 2, side / 2]) for (const z of [-side / 2, side / 2]) for (const y of [-t / 2, t / 2]) corners.push(new THREE.Vector3(x, y, z));
  const { w, h } = markerSize(variables);
  const b = projectBounds(THREE, corners, 0.04);
  const camera = isoCamera(THREE, w / h, b);
  // centre the slab vertically in the marker
  const shift = (camera.top - camera.bottom - (b.maxY - b.minY)) / 2 - (b.maxY - b.minY) * b.pad;
  camera.top -= shift;
  camera.bottom -= shift;
  placeCamera(THREE, camera);
  return { scene, camera };
};

export default {
  model: {
    width: ({ variables }) => Math.round(modelSize(variables).w * PPM_MODEL),
    height: ({ variables }) => Math.round(modelSize(variables).h * PPM_MODEL),
    format: 'png',
    as: 'img',
    draw: drawModel,
  },
  slab: {
    width: ({ variables }) => Math.round(markerSize(variables).w * PPM_MARKER),
    height: ({ variables }) => Math.round(markerSize(variables).h * PPM_MARKER),
    format: 'png',
    as: 'background',
    draw: drawSlab,
  },
};
