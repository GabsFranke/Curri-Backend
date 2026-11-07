// Prism, hero picture: a low-poly crystal cluster in the template's amber family with
// a cool ice crystal as counterpoint. Transparent background, a cold rim light from
// behind so the edges read on the dark header, and solid (non-transparent) facets so
// it also prints well on white. No text, no textures: everything is built here.

const pick = (colors, group, key, fallback) => {
  const value = colors && colors[group] && colors[group][key];
  return typeof value === 'string' && value ? value : fallback;
};

export default {
  hero: {
    width: 600,
    height: 600,
    draw({ THREE, renderer, colors, width, height }) {
      const deep = new THREE.Color(pick(colors, 'theme', 'accent_deep', '#B26A00'));
      const mid = new THREE.Color(pick(colors, 'theme', 'accent', '#E8A317'));
      const bright = new THREE.Color(pick(colors, 'theme', 'accent_bright', '#FFD27A'));
      const ice = new THREE.Color(pick(colors, 'theme', 'ice', '#6FD3E6'));
      const night = new THREE.Color(pick(colors, 'theme', 'header_soft', '#16263D'));

      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.95;
      renderer.outputColorSpace = THREE.SRGBColorSpace;

      const scene = new THREE.Scene();

      // A tiny studio for reflections: a few bright panels on a dark room, baked to
      // an environment map so the flat facets catch different amounts of light.
      const studio = new THREE.Scene();
      studio.background = new THREE.Color(0x0b1220);
      const panel = (color, intensity, w, h, x, y, z) => {
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(w, h),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }),
        );
        m.position.set(x, y, z);
        m.lookAt(0, 0, 0);
        studio.add(m);
      };
      panel('#ffffff', 5, 14, 5, 6, 9, 7);
      panel('#cfe0ff', 2.4, 4, 14, -11, 2, 2);
      panel(bright, 3, 5, 12, 10, 1, -6);
      panel('#ffffff', 2.2, 18, 3, 0, -9, 4);
      panel(mid, 2, 10, 4, -4, 6, -10);
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(studio, 0.03).texture;
      pmrem.dispose();

      // A hexagonal prism with a six-sided pyramid tip, as quartz grows. Vertex colours
      // run from deep at the root to bright at the tip.
      const build = (radius, shaft, tip, tint, squash = 1) => {
        const top = shaft + tip;
        const profile = [
          new THREE.Vector2(0.001, 0),
          new THREE.Vector2(radius, 0),
          new THREE.Vector2(radius, shaft),
          new THREE.Vector2(0.001, top),
        ];
        const geo = new THREE.LatheGeometry(profile, 6).toNonIndexed();
        geo.scale(1, 1, squash);
        const pos = geo.attributes.position;
        const col = new Float32Array(pos.count * 3);
        const c = new THREE.Color();
        for (let i = 0; i < pos.count; i++) {
          const t = Math.min(1, Math.max(0, pos.getY(i) / top));
          if (t < 0.5) c.copy(tint.low).lerp(tint.mid, t * 2);
          else c.copy(tint.mid).lerp(tint.high, (t - 0.5) * 2);
          col[i * 3] = c.r;
          col[i * 3 + 1] = c.g;
          col[i * 3 + 2] = c.b;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        geo.computeVertexNormals();
        const material = new THREE.MeshStandardMaterial({
          vertexColors: true,
          flatShading: true,
          metalness: 0.35,
          roughness: 0.2,
          envMapIntensity: 1.0,
        });
        return new THREE.Mesh(geo, material);
      };

      const amber = { low: deep.clone().multiplyScalar(0.8), mid: mid.clone(), high: bright.clone() };
      const glacier = {
        low: ice.clone().lerp(night, 0.55),
        mid: ice.clone(),
        high: ice.clone().lerp(new THREE.Color('#ffffff'), 0.55),
      };
      const honey = { low: deep.clone(), mid: mid.clone().lerp(deep, 0.35), high: mid.clone().lerp(bright, 0.6) };

      const cluster = new THREE.Group();
      // [radius, shaft, tip, tint, squash, tiltX, tiltZ, spinY, x, z]
      const specs = [
        [0.6, 2.5, 1.0, amber, 1, -0.1, -0.08, 0.2, 0.05, -0.1],
        [0.46, 1.85, 0.78, honey, 0.94, 0.12, -0.5, 0.9, 0.55, 0.1],
        [0.44, 1.7, 0.72, glacier, 1, 0.1, 0.55, 0.4, -0.55, 0.12],
        [0.34, 1.2, 0.54, amber, 1.06, 0.4, -0.86, 1.2, 0.95, 0.35],
        [0.3, 1.0, 0.48, honey, 1, 0.5, 0.9, 0.1, -0.95, 0.4],
        [0.3, 0.95, 0.46, glacier, 0.92, 0.82, -0.22, 0.7, 0.2, 0.55],
        [0.26, 0.8, 0.4, amber, 1, -0.72, 0.25, 0.5, -0.1, -0.5],
      ];
      for (const [r, shaft, tip, tint, squash, tx, tz, spin, x, z] of specs) {
        const crystal = build(r, shaft, tip, tint, squash);
        const pivot = new THREE.Group();
        crystal.rotation.y = spin;
        pivot.add(crystal);
        pivot.rotation.set(tx, 0, tz);
        pivot.position.set(x, 0, z);
        cluster.add(pivot);
      }

      // Loose shards floating around the cluster for depth.
      const shard = (size, tint, x, y, z, rx, ry) => {
        const m = new THREE.Mesh(
          new THREE.OctahedronGeometry(size, 0),
          new THREE.MeshStandardMaterial({ color: tint, flatShading: true, metalness: 0.4, roughness: 0.22, envMapIntensity: 1.2 }),
        );
        m.scale.set(0.8, 1.4, 0.8);
        m.position.set(x, y, z);
        m.rotation.set(rx, ry, 0.3);
        cluster.add(m);
      };
      shard(0.2, ice, -1.55, 2.5, 0.5, 0.4, 0.5);
      shard(0.14, bright, 1.5, 3.1, 0.2, -0.3, 0.9);
      shard(0.11, mid, 1.75, 0.9, 0.7, 0.8, 0.2);
      shard(0.09, ice, -1.25, 0.55, 0.9, 0.1, 1.2);

      cluster.rotation.y = -0.35;
      cluster.position.y = -1.7;
      scene.add(cluster);

      // Lights: warm key, cold rim from behind-left, amber rim from behind-right.
      scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x1a2640, 0.55));
      const key = new THREE.DirectionalLight(0xfff1dc, 2.6);
      key.position.set(4, 7, 6);
      scene.add(key);
      const rimCold = new THREE.DirectionalLight(0xdbe6ff, 2.6);
      rimCold.position.set(-6, 3, -5);
      scene.add(rimCold);
      const rimWarm = new THREE.DirectionalLight(bright, 2.4);
      rimWarm.position.set(6, 1, -4);
      scene.add(rimWarm);
      const fill = new THREE.PointLight(0xffffff, 18, 14, 2);
      fill.position.set(-3, 0.5, 5);
      scene.add(fill);

      const camera = new THREE.PerspectiveCamera(27, width / height, 0.1, 100);
      camera.position.set(0, 1.55, 9.5);
      camera.lookAt(0, 0.05, 0);
      return { scene, camera };
    },
  },
};
