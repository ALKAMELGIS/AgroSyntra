/**
 * AgroSyntra hero scene: a white architectural-model farm (center pivots, row crops, a palm grove) floating on the page.
 * A satellite orbits above it; wherever its beam passes, the fields turn into their NDVI colours — the app in one image.
 * Framework-free (three.js only) so the landing page and the sign-in screen share it. Pauses off-screen; one still frame
 * when the visitor prefers reduced motion.
 */
import * as THREE from "three";

export type SceneOptions = { theme?: "light" | "dark"; autoRotate?: boolean };

const NDVI = ["#A50026", "#D73027", "#F46D43", "#FDAE61", "#FEE08B", "#D9EF8B", "#A6D96A", "#66BD63", "#1A9850", "#006837"].map((c) => new THREE.Color(c));
const ndviColor = (v: number) => {
  const x = Math.min(0.999, Math.max(0, (v - 0.1) / 0.8)) * (NDVI.length - 1);
  const i = Math.floor(x);
  return NDVI[i].clone().lerp(NDVI[i + 1], x - i);
};

function stripes(base: string, line: string, n = 26, vertical = false): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = line;
  const w = 256 / n;
  for (let i = 0; i < n; i++) vertical ? g.fillRect(i * w, 0, w * 0.42, 256) : g.fillRect(0, i * w, 256, w * 0.42);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

type Plot = { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; base: THREE.Color; ndvi: THREE.Color; pos: THREE.Vector2; t: number; hold: number };

export function mountFarmScene(host: HTMLElement, opts: SceneOptions = {}): () => void {
  const dark = opts.theme === "dark";
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = dark ? 1.05 : 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.display = "block";
  renderer.domElement.setAttribute("aria-hidden", "true");
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 300);
  const DIR = new THREE.Vector3(1, 0.86, 1).normalize();
  let dist = 30;
  const aim = new THREE.Vector3(0, 1.2, 0);

  scene.add(new THREE.HemisphereLight(dark ? 0xbfd6c8 : 0xffffff, dark ? 0x101412 : 0xd9d4c7, dark ? 1.0 : 1.35));
  const sun = new THREE.DirectionalLight(0xfff6e8, dark ? 1.8 : 2.3);
  sun.position.set(-10, 18, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 50 });
  sun.shadow.radius = 4;
  sun.shadow.bias = -0.0004;
  scene.add(sun);

  const world = new THREE.Group();
  scene.add(world);

  // white model base + soft contact shadow
  const S = 14, T = 0.9;
  const baseMat = new THREE.MeshStandardMaterial({ color: dark ? 0x1a1f1c : 0xf3f1ec, roughness: 0.92 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(S + 0.6, T, S + 0.6), baseMat);
  base.position.y = -T / 2;
  base.receiveShadow = true;
  base.castShadow = true;
  world.add(base);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: dark ? 0.35 : 0.1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -T - 0.9;
  ground.receiveShadow = true;
  scene.add(ground);
  const floatY = { v: 0 };

  // roads / sand between plots
  const sand = new THREE.Mesh(new THREE.PlaneGeometry(S, S), new THREE.MeshStandardMaterial({ color: dark ? 0x2a2b26 : 0xe9e2d2, roughness: 1 }));
  sand.rotation.x = -Math.PI / 2;
  sand.position.y = 0.002;
  sand.receiveShadow = true;
  world.add(sand);

  const plots: Plot[] = [];
  const cell = S / 3, gap = 0.28;
  const greens = ["#4F8A3E", "#6E9E45", "#3E7A3A", "#86A94E", "#5C9142", "#76A04A"];
  const layout: ("pivot" | "rows" | "rowsV" | "palms")[] = ["pivot", "rows", "pivot", "rowsV", "pivot", "rows", "palms", "pivot", "rowsV"];
  const pivots: THREE.Object3D[] = [];
  layout.forEach((kind, i) => {
    const cx = -S / 2 + cell * (i % 3) + cell / 2, cz = -S / 2 + cell * Math.floor(i / 3) + cell / 2;
    const ndviV = [0.82, 0.64, 0.46, 0.74, 0.88, 0.57, 0.7, 0.36, 0.79][i];
    const baseCol = new THREE.Color(greens[i % greens.length]);
    if (kind === "pivot") {
      const mat = new THREE.MeshStandardMaterial({ color: baseCol.clone(), roughness: 0.85 });
      const r = cell / 2 - gap;
      const disk = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.08, 72), mat);
      disk.position.set(cx, 0.04, cz);
      disk.receiveShadow = true;
      world.add(disk);
      plots.push({ mesh: disk, mat, base: baseCol, ndvi: ndviColor(ndviV), pos: new THREE.Vector2(cx, cz), t: 0, hold: 0 });
      // pivot arm with towers
      const arm = new THREE.Group();
      const armMat = new THREE.MeshStandardMaterial({ color: dark ? 0xd9dedb : 0xffffff, roughness: 0.4, metalness: 0.2 });
      const beam = new THREE.Mesh(new THREE.BoxGeometry(r * 0.96, 0.05, 0.05), armMat);
      beam.position.set(r * 0.48, 0.42, 0);
      beam.castShadow = true;
      arm.add(beam);
      for (let k = 1; k <= 4; k++) {
        const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.06, 0.4, 6), armMat);
        tower.position.set((r * 0.96 * k) / 4, 0.22, 0);
        tower.castShadow = true;
        arm.add(tower);
      }
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.55, 12), armMat);
      hub.position.y = 0.27;
      hub.castShadow = true;
      arm.add(hub);
      arm.position.set(cx, 0.06, cz);
      arm.rotation.y = i * 1.3;
      world.add(arm);
      pivots.push(arm);
    } else if (kind === "palms") {
      const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color("#C9B88F"), roughness: 1 });
      const pad = new THREE.Mesh(new THREE.BoxGeometry(cell - gap * 2, 0.06, cell - gap * 2), mat);
      pad.position.set(cx, 0.03, cz);
      pad.receiveShadow = true;
      world.add(pad);
      plots.push({ mesh: pad, mat, base: mat.color.clone(), ndvi: ndviColor(ndviV), pos: new THREE.Vector2(cx, cz), t: 0, hold: 0 });
      const trunk = new THREE.CylinderGeometry(0.035, 0.05, 0.6, 5);
      const crown = new THREE.ConeGeometry(0.32, 0.28, 7);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8a7458, roughness: 1 });
      const crownMat = new THREE.MeshStandardMaterial({ color: 0x2f6b3a, roughness: 0.9, flatShading: true });
      const n = 5, step = (cell - gap * 2 - 0.6) / (n - 1);
      const trunks = new THREE.InstancedMesh(trunk, trunkMat, n * n), crowns = new THREE.InstancedMesh(crown, crownMat, n * n);
      trunks.castShadow = crowns.castShadow = true;
      const m = new THREE.Matrix4();
      let k = 0;
      for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
        const x = cx - (cell - gap * 2) / 2 + 0.3 + a * step, z = cz - (cell - gap * 2) / 2 + 0.3 + b * step;
        m.makeTranslation(x, 0.36, z);
        trunks.setMatrixAt(k, m);
        m.compose(new THREE.Vector3(x, 0.72, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, (a + b) * 0.7, 0)), new THREE.Vector3(1, 1, 1));
        crowns.setMatrixAt(k, m);
        k++;
      }
      world.add(trunks, crowns);
    } else {
      const tex = stripes("#ffffff", "#d8d8d8", 22, kind === "rowsV");
      const mat = new THREE.MeshStandardMaterial({ color: baseCol.clone(), map: tex, roughness: 0.9 });
      const plot = new THREE.Mesh(new THREE.BoxGeometry(cell - gap * 2, 0.07, cell - gap * 2), mat);
      plot.position.set(cx, 0.035, cz);
      plot.receiveShadow = true;
      world.add(plot);
      plots.push({ mesh: plot, mat, base: baseCol, ndvi: ndviColor(ndviV), pos: new THREE.Vector2(cx, cz), t: 0, hold: 0 });
    }
  });

  // windbreak along two edges
  {
    const g = new THREE.IcosahedronGeometry(0.26, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x2c5f36, roughness: 0.9, flatShading: true });
    const n = 26;
    const trees = new THREE.InstancedMesh(g, mat, n * 2);
    trees.castShadow = true;
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      const p = -S / 2 + 0.3 + (i * (S - 0.6)) / (n - 1);
      const s = 0.85 + ((i * 37) % 10) / 30;
      m.compose(new THREE.Vector3(p, 0.26 * s, S / 2 + 0.05), new THREE.Quaternion(), new THREE.Vector3(s, s * 1.15, s));
      trees.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(-S / 2 - 0.05, 0.26 * s, p), new THREE.Quaternion(), new THREE.Vector3(s, s * 1.15, s));
      trees.setMatrixAt(n + i, m);
    }
    world.add(trees);
  }

  // satellite
  const sat = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf5f3ee, roughness: 0.35, metalness: 0.35 });
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x163126, roughness: 0.3, metalness: 0.6, emissive: 0x0b2a1c, emissiveIntensity: 0.25 });
  const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.8), white);
  bodyMesh.castShadow = true;
  sat.add(bodyMesh);
  for (const sgn of [-1, 1]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.03, 0.62), panelMat);
    panel.position.x = sgn * 1.08;
    panel.castShadow = true;
    sat.add(panel);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.35, 6), white);
    rod.rotation.z = Math.PI / 2;
    rod.position.x = sgn * 0.42;
    sat.add(rod);
  }
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.16, 16), new THREE.MeshStandardMaterial({ color: 0x0f1411, roughness: 0.2, metalness: 0.8 }));
  lens.position.y = -0.34;
  sat.add(lens);
  world.add(sat);

  // sensor beam and its footprint
  const beamMat = new THREE.MeshBasicMaterial({ color: dark ? 0x6fd9a0 : 0x1f8a55, transparent: true, opacity: dark ? 0.1 : 0.08, depthWrite: false, side: THREE.DoubleSide });
  const beamGeo = new THREE.ConeGeometry(2.3, 1, 48, 1, true);
  beamGeo.translate(0, -0.5, 0);
  const beamMesh = new THREE.Mesh(beamGeo, beamMat);
  world.add(beamMesh);
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.18, 2.3, 72), new THREE.MeshBasicMaterial({ color: dark ? 0x6fd9a0 : 0x167046, transparent: true, opacity: 0.55, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.1;
  world.add(ring);

  // sizing and render loop
  const resize = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    camera.aspect = w / h;
    camera.fov = 30;
    // fit the model (and the satellite above it) whatever the shape of the box
    const fit = 13.2 / Math.tan((camera.fov * Math.PI) / 360) / Math.min(1, camera.aspect * 0.95);
    dist = Math.max(22, fit * (camera.aspect < 1.1 ? 0.9 : 0.72));
    camera.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  const pointer = new THREE.Vector2();
  const onMove = (e: PointerEvent) => {
    const r = host.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width - 0.5) * 2, ((e.clientY - r.top) / r.height - 0.5) * 2);
  };
  window.addEventListener("pointermove", onMove, { passive: true });

  const clock = new THREE.Clock();
  let visible = true, raf = 0, elapsed = 0;
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !raf && !reduced) loop(); }, { threshold: 0 });
  io.observe(host);
  const beneath = new THREE.Vector3();

  const step = (dt: number) => {
    elapsed += dt;
    const a = elapsed * 0.32;
    const R = 6.2;
    sat.position.set(Math.cos(a) * R, 7.2 + Math.sin(elapsed * 0.6) * 0.15, Math.sin(a) * R * 0.85);
    sat.rotation.set(0, -a + Math.PI / 2, Math.sin(elapsed * 0.5) * 0.05);
    beneath.set(sat.position.x, 0, sat.position.z);
    beamMesh.position.set(sat.position.x, sat.position.y - 0.42, sat.position.z);
    beamMesh.scale.set(1, beamMesh.position.y - 0.1, 1);
    ring.position.set(beneath.x, 0.11, beneath.z);
    for (const p of plots) {
      const inside = p.pos.distanceTo(new THREE.Vector2(beneath.x, beneath.z)) < 2.6;
      if (inside) p.hold = 3.2;
      p.hold = Math.max(0, p.hold - dt);
      const target = p.hold > 0 ? 1 : 0;
      p.t += (target - p.t) * Math.min(1, dt * (target ? 2.2 : 0.8));
      p.mat.color.copy(p.base).lerp(p.ndvi, p.t);
    }
    pivots.forEach((pv, i) => { pv.rotation.y += dt * (0.12 + i * 0.02); });
    floatY.v = Math.sin(elapsed * 0.7) * 0.06;
    world.position.y = floatY.v;
    if (opts.autoRotate !== false) world.rotation.y = -0.35 + Math.sin(elapsed * 0.06) * 0.25 + pointer.x * 0.06;
    camera.position.copy(DIR).multiplyScalar(dist);
    camera.position.y -= pointer.y * 0.6;
    camera.lookAt(aim);
  };

  const loop = () => {
    raf = 0;
    if (!visible || document.hidden) return;
    step(Math.min(clock.getDelta(), 0.05));
    renderer.render(scene, camera);
    raf = requestAnimationFrame(loop);
  };
  if (reduced) {
    elapsed = 2.2;
    for (let i = 0; i < 40; i++) step(0.05);
    renderer.render(scene, camera);
  } else {
    clock.start();
    loop();
  }
  const onVis = () => { if (!document.hidden && !raf && !reduced) { clock.getDelta(); loop(); } };
  document.addEventListener("visibilitychange", onVis);

  return () => {
    cancelAnimationFrame(raf);
    io.disconnect();
    ro.disconnect();
    window.removeEventListener("pointermove", onMove);
    document.removeEventListener("visibilitychange", onVis);
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      mats.forEach((x) => { (x as THREE.MeshStandardMaterial).map?.dispose(); x.dispose(); });
    });
    renderer.dispose();
    renderer.domElement.remove();
  };
}
