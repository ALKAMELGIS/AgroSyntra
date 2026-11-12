/**
 * Thin aluminium laptop and titanium phone, built procedurally in three.js (no models), showing screens captured from
 * the AgroSyntra app. The lid opens when the section comes into view, the devices float and turn gently, a drag turns
 * them, and each tour step cross-fades both screens with a satellite-scan sweep. Paused off-screen; a still pose for
 * reduced motion. Returns a small controller; the host page owns the copy.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export type DeviceShot = { laptop: string; phone: string; chips: [string, string] };
export type DevicesController = { show: (shot: DeviceShot) => void; setTheme: (t: "light" | "dark") => void; dispose: () => void };

const TAU = Math.PI * 2;
const ease = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

/** A flat rounded rectangle whose UVs run 0..1 across it (ShapeGeometry's own UVs are in shape units). */
function roundedPlane(w: number, h: number, r: number, seg = 10) {
  const g = new THREE.ShapeGeometry(roundedShape(w, h, r), seg);
  const uv = g.attributes.uv as THREE.BufferAttribute, pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + w / 2) / w, (pos.getY(i) + h / 2) / h);
  return g;
}
function roundedShape(w: number, h: number, r: number) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
/** A slab with rounded corners in its plane and softly rounded edges, `depth` thick along +z, centred on z = depth / 2. */
function slab(w: number, h: number, r: number, depth: number, bevel: number) {
  const g = new THREE.ExtrudeGeometry(roundedShape(w - bevel * 2, h - bevel * 2, Math.max(0.01, r - bevel)), {
    depth: Math.max(0.001, depth - bevel * 2), bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 5, curveSegments: 20,
  });
  g.translate(0, 0, bevel);
  g.computeVertexNormals();
  return g;
}

export function mountDevices(host: HTMLElement, opts: { theme: "light" | "dark"; onReady?: () => void }): DevicesController {
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const cleanups: (() => void)[] = [];

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const cv = renderer.domElement;
  cv.setAttribute("aria-hidden", "true");
  cv.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:pan-y";
  host.appendChild(cv);
  cleanups.push(() => { renderer.dispose(); cv.remove(); });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 1, 1, 400);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.03);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.85;
  room.dispose(); pmrem.dispose();
  cleanups.push(() => env.dispose());

  scene.add(new THREE.HemisphereLight(0xf2f6ff, 0x3a3226, 1.1));
  const key = new THREE.DirectionalLight(0xfff4e6, 2.6);
  key.position.set(-6, 46, 14);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -34, right: 34, top: 28, bottom: -24, near: 1, far: 110 });
  key.shadow.radius = 6; key.shadow.bias = -0.0004; key.shadow.normalBias = 0.04;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xcfe3ff, 1.6);
  rim.position.set(20, 16, -28);
  scene.add(rim);

  // ---- materials (silver aluminium / natural titanium; space black and black titanium on the dark page)
  const alu = new THREE.MeshStandardMaterial({ color: 0xd6d8db, metalness: 0.92, roughness: 0.34 });
  const titan = new THREE.MeshStandardMaterial({ color: 0x9a978f, metalness: 0.95, roughness: 0.3 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x050607, metalness: 0.2, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.04 });
  const keyMat = new THREE.MeshStandardMaterial({ color: 0x17181a, metalness: 0.1, roughness: 0.62 });
  const well = new THREE.MeshStandardMaterial({ color: 0x1d1f22, metalness: 0.4, roughness: 0.55 });
  const pad = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, metalness: 0.75, roughness: 0.22 });
  const lens = new THREE.MeshPhysicalMaterial({ color: 0x0b0d10, metalness: 0.3, roughness: 0.05, clearcoat: 1 });
  const ring = new THREE.MeshStandardMaterial({ color: 0x8d8b86, metalness: 1, roughness: 0.25 });
  function setTheme(t: "light" | "dark") {
    const dark = t === "dark";
    alu.color.setHex(dark ? 0x2e3033 : 0xd6d8db);
    pad.color.setHex(dark ? 0x26282b : 0xc9ccd0);
    titan.color.setHex(dark ? 0x3b3b3d : 0x9a978f);
    ring.color.setHex(dark ? 0x2f2f31 : 0x8d8b86);
    floor.material.opacity = dark ? 0.42 : 0.13;
  }

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.ShadowMaterial({ opacity: 0.13 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const rig = new THREE.Group();
  scene.add(rig);

  // ---- laptop: 31.3 × 22.1 cm, a 0.95 cm deck and a 0.5 cm lid
  const W = 31.3, D = 22.1, BH = 0.95, LT = 0.5, LH = 21.6;
  const laptop = new THREE.Group();
  rig.add(laptop);
  const base = new THREE.Mesh(slab(W, D, 1.05, BH, 0.22), alu);
  base.rotation.x = -Math.PI / 2; // extruded along +z → up
  base.position.z = 0;
  base.castShadow = base.receiveShadow = true;
  laptop.add(base);
  // keyboard well, keys, trackpad (on the deck, y = BH)
  const kbW = 27.4, kbD = 11.6, kbZ = -D / 2 + 1.5 + kbD / 2;
  const wellMesh = new THREE.Mesh(roundedPlane(kbW + 0.5, kbD + 0.5, 0.35), well);
  wellMesh.rotation.x = -Math.PI / 2; wellMesh.position.set(0, BH + 0.004, kbZ);
  laptop.add(wellMesh);
  const rows: { u: number[]; d: number }[] = [
    { u: Array(14).fill(1), d: 0.85 },
    { u: [...Array(13).fill(1), 1.5], d: 1.55 },
    { u: [1.5, ...Array(12).fill(1), 1], d: 1.55 },
    { u: [1.8, ...Array(11).fill(1), 1.75], d: 1.55 },
    { u: [2.3, ...Array(10).fill(1), 2.3], d: 1.55 },
    { u: [1, 1, 1, 1.25, 5.6, 1.25, 1, 1, 1, 1], d: 1.55 },
  ];
  const gap = 0.2;
  const keyGeo = new RoundedBoxGeometry(1, 0.14, 1, 2, 0.06);
  const keyCount = rows.reduce((n, r) => n + r.u.length, 0);
  const keys = new THREE.InstancedMesh(keyGeo, keyMat, keyCount);
  keys.castShadow = false; keys.receiveShadow = true;
  {
    const m = new THREE.Object3D();
    let k = 0, z = kbZ - kbD / 2;
    for (const r of rows) {
      const sum = r.u.reduce((a, b) => a + b, 0);
      const unit = (kbW - gap * (r.u.length - 1)) / sum;
      let x = -kbW / 2;
      for (const u of r.u) {
        const w = u * unit;
        m.position.set(x + w / 2, BH + 0.07, z + r.d / 2);
        m.scale.set(w, 1, r.d);
        m.updateMatrix();
        keys.setMatrixAt(k++, m.matrix);
        x += w + gap;
      }
      z += r.d + gap;
    }
  }
  laptop.add(keys);
  const padMesh = new THREE.Mesh(roundedPlane(13.2, 8.1, 0.45), pad);
  padMesh.rotation.x = -Math.PI / 2; padMesh.position.set(0, BH + 0.003, D / 2 - 1.15 - 4.05);
  padMesh.receiveShadow = true;
  laptop.add(padMesh);
  for (const sx of [-1, 1]) { // speaker grilles: fine perforation either side of the keys
    const g = document.createElement("canvas"); g.width = 64; g.height = 512;
    const c = g.getContext("2d")!;
    c.fillStyle = "rgba(0,0,0,.55)";
    for (let y = 6; y < 512; y += 9) for (let x = 6; x < 64; x += 9) { c.beginPath(); c.arc(x, y, 1.6, 0, TAU); c.fill(); }
    const t = new THREE.CanvasTexture(g);
    const grille = new THREE.Mesh(new THREE.PlaneGeometry(0.9, kbD), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
    grille.rotation.x = -Math.PI / 2; grille.position.set(sx * (kbW / 2 + 0.95), BH + 0.005, kbZ);
    laptop.add(grille);
  }

  // lid on a hinge at the back of the deck; local +y runs up the lid, +z is the screen side
  const hinge = new THREE.Group();
  hinge.position.set(0, BH, -D / 2 + 0.35);
  laptop.add(hinge);
  const lid = new THREE.Mesh(slab(W, LH, 1.0, LT, 0.16), alu);
  lid.position.set(0, LH / 2, -LT); // back of the lid behind the hinge line, the screen face at z = 0
  lid.castShadow = true;
  hinge.add(lid);
  const bezel = new THREE.Mesh(roundedPlane(W - 0.32, LH - 0.32, 0.85), glass);
  bezel.position.set(0, LH / 2, 0.004);
  hinge.add(bezel);
  const DW = 29.6, DH = DW / 1.6; // 16:10 display
  const dispY = LH - 0.62 - DH / 2;
  const screenA = new THREE.Mesh(roundedPlane(DW, DH, 0.35), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
  const screenB = new THREE.Mesh(roundedPlane(DW, DH, 0.35), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0 }));
  screenA.position.set(0, dispY, 0.012); screenB.position.set(0, dispY, 0.016);
  hinge.add(screenA, screenB);
  const notch = new THREE.Mesh(roundedPlane(3.1, 0.62, 0.22), new THREE.MeshBasicMaterial({ color: 0x050607 }));
  notch.position.set(0, dispY + DH / 2 - 0.22, 0.02);
  hinge.add(notch);
  const camDot = new THREE.Mesh(new THREE.CircleGeometry(0.11, 20), new THREE.MeshBasicMaterial({ color: 0x1b2633 }));
  camDot.position.set(0, dispY + DH / 2 - 0.2, 0.024);
  hinge.add(camDot);

  // the satellite-scan sweep that crosses a screen when it changes
  function sweepTexture() {
    const g = document.createElement("canvas"); g.width = 8; g.height = 256;
    const c = g.getContext("2d")!;
    const gr = c.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, "rgba(111,217,160,0)"); gr.addColorStop(0.82, "rgba(111,217,160,.28)"); gr.addColorStop(0.97, "rgba(190,255,215,.95)"); gr.addColorStop(1, "rgba(111,217,160,0)");
    c.fillStyle = gr; c.fillRect(0, 0, 8, 256);
    return new THREE.CanvasTexture(g);
  }
  const sweepTex = sweepTexture();
  const sweepL = new THREE.Mesh(new THREE.PlaneGeometry(DW, DH * 0.32), new THREE.MeshBasicMaterial({ map: sweepTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  sweepL.position.set(0, dispY, 0.02);
  hinge.add(sweepL);
  // a soft sheen across the glass
  const sheenCanvas = document.createElement("canvas"); sheenCanvas.width = 256; sheenCanvas.height = 256;
  {
    const c = sheenCanvas.getContext("2d")!;
    const gr = c.createLinearGradient(0, 0, 256, 256);
    gr.addColorStop(0, "rgba(255,255,255,0)"); gr.addColorStop(0.42, "rgba(255,255,255,0)"); gr.addColorStop(0.5, "rgba(255,255,255,.10)"); gr.addColorStop(0.62, "rgba(255,255,255,0)");
    c.fillStyle = gr; c.fillRect(0, 0, 256, 256);
  }
  const sheenTex = new THREE.CanvasTexture(sheenCanvas);
  const sheenL = new THREE.Mesh(roundedPlane(W - 0.32, LH - 0.32, 0.85), new THREE.MeshBasicMaterial({ map: sheenTex, transparent: true, depthWrite: false, toneMapped: false }));
  sheenL.position.set(0, LH / 2, 0.03);
  hinge.add(sheenL);

  // ---- phone: 7.15 × 14.7 × 0.83 cm, titanium band, flat glass, Dynamic Island
  const PW = 7.15, PH = 14.7, PT = 0.83, PR = 1.12;
  const phone = new THREE.Group();
  rig.add(phone);
  const band = new THREE.Mesh(slab(PW, PH, PR, PT, 0.12), titan);
  band.position.z = -PT / 2;
  band.castShadow = true;
  phone.add(band);
  const front = new THREE.Mesh(roundedPlane(PW - 0.12, PH - 0.12, PR - 0.06), glass);
  front.position.z = PT / 2 + 0.004;
  phone.add(front);
  const back = new THREE.Mesh(roundedPlane(PW - 0.12, PH - 0.12, PR - 0.06), new THREE.MeshPhysicalMaterial({ color: 0xd9d6cf, roughness: 0.45, metalness: 0.1, clearcoat: 0.6 }));
  back.position.z = -PT / 2 - 0.004; back.rotation.y = Math.PI;
  phone.add(back);
  const plateau = new THREE.Mesh(slab(3.1, 3.1, 0.75, 0.16, 0.05), back.material);
  plateau.position.set(-PW / 2 + 0.35 + 1.55, PH / 2 - 0.35 - 1.55, -PT / 2 - 0.16);
  phone.add(plateau);
  for (const [lx, ly] of [[-0.68, 0.68], [-0.68, -0.68], [0.7, 0]] as const) {
    const r0 = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 0.2, 40), ring);
    r0.rotation.x = Math.PI / 2; r0.position.set(plateau.position.x + lx, plateau.position.y + ly, -PT / 2 - 0.26);
    const l0 = new THREE.Mesh(new THREE.CircleGeometry(0.44, 40), lens);
    l0.position.set(r0.position.x, r0.position.y, -PT / 2 - 0.365); l0.rotation.y = Math.PI;
    phone.add(r0, l0);
  }
  for (const [y, h, side] of [[3.6, 1.3, -1], [2.0, 1.3, -1], [4.9, 0.55, -1], [2.8, 2.0, 1]] as const) {
    const b = new THREE.Mesh(new RoundedBoxGeometry(0.12, h, 0.32, 2, 0.05), titan);
    b.position.set(side * (PW / 2 + 0.03), y, 0);
    phone.add(b);
  }
  const SW = PW - 0.62, SH = PH - 0.62;
  const phoneCanvas = [0, 1].map(() => { const c = document.createElement("canvas"); c.width = 780; c.height = Math.round(780 * SH / SW); return c; });
  const phoneTex = phoneCanvas.map((c) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; });
  const pScreenA = new THREE.Mesh(roundedPlane(SW, SH, PR - 0.32), new THREE.MeshBasicMaterial({ map: phoneTex[0], toneMapped: false }));
  const pScreenB = new THREE.Mesh(roundedPlane(SW, SH, PR - 0.32), new THREE.MeshBasicMaterial({ map: phoneTex[1], toneMapped: false, transparent: true, opacity: 0 }));
  pScreenA.position.z = PT / 2 + 0.012; pScreenB.position.z = PT / 2 + 0.016;
  phone.add(pScreenA, pScreenB);
  const sweepP = new THREE.Mesh(new THREE.PlaneGeometry(SW, SH * 0.3), new THREE.MeshBasicMaterial({ map: sweepTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  sweepP.position.z = PT / 2 + 0.02;
  phone.add(sweepP);
  const sheenP = new THREE.Mesh(roundedPlane(PW - 0.12, PH - 0.12, PR - 0.06), new THREE.MeshBasicMaterial({ map: sheenTex, transparent: true, depthWrite: false, toneMapped: false }));
  sheenP.position.z = PT / 2 + 0.024;
  phone.add(sheenP);

  /** The phone screen: the app captured at 390 px wide, under an iOS status bar, with the island and home bar. */
  function paintPhone(c: HTMLCanvasElement, img: HTMLImageElement | ImageBitmap | null) {
    const g = c.getContext("2d")!, w = c.width, h = c.height, top = Math.round(w * 0.135);
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, w, h);
    if (img) {
      const iw = (img as HTMLImageElement).naturalWidth || img.width, ih = (img as HTMLImageElement).naturalHeight || img.height;
      const s = w / iw;
      g.drawImage(img, 0, 0, iw, Math.min(ih, (h - top) / s), 0, top, w, Math.min(ih * s, h - top));
    }
    g.fillStyle = "#0b0d0c";
    g.font = `600 ${Math.round(w * 0.042)}px -apple-system, "SF Pro Text", "Inter", system-ui, sans-serif`;
    g.textBaseline = "middle";
    g.fillText("9:41", w * 0.12, top * 0.55);
    const ix = w / 2, iy = top * 0.52, iw2 = w * 0.3, ih2 = top * 0.5; // Dynamic Island
    g.beginPath(); g.roundRect(ix - iw2 / 2, iy - ih2 / 2, iw2, ih2, ih2 / 2); g.fill();
    // signal, wi-fi, battery
    const bx = w * 0.72, by = top * 0.55;
    for (let i = 0; i < 4; i++) { const bh = w * (0.008 + i * 0.005); g.fillRect(bx + i * w * 0.012, by + w * 0.014 - bh, w * 0.008, bh); }
    g.beginPath(); g.arc(bx + w * 0.085, by + w * 0.012, w * 0.026, -Math.PI * 0.78, -Math.PI * 0.22); g.lineTo(bx + w * 0.085, by + w * 0.012); g.fill();
    g.lineWidth = w * 0.004; g.strokeStyle = "rgba(11,13,12,.45)";
    g.beginPath(); g.roundRect(bx + w * 0.13, by - w * 0.017, w * 0.06, w * 0.03, w * 0.009); g.stroke();
    g.beginPath(); g.roundRect(bx + w * 0.135, by - w * 0.012, w * 0.044, w * 0.02, w * 0.005); g.fill();
    g.fillStyle = "rgba(11,13,12,.85)";
    g.beginPath(); g.roundRect(w * 0.34, h - w * 0.035, w * 0.32, w * 0.012, w * 0.006); g.fill();
  }
  paintPhone(phoneCanvas[0], null); phoneTex[0].needsUpdate = true;

  // ---- layout: the laptop at the back left, the phone standing front right (in front of it on narrow screens)
  const OPEN = THREE.MathUtils.degToRad(110);
  let narrow = false;
  function layout() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return false;
    narrow = w < 720;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, narrow ? 1.5 : 1.75));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    laptop.position.set(narrow ? -4 : -5.5, 0, 0);
    phone.position.set(narrow ? 11.5 : 17.5, PH / 2 + 0.6, narrow ? 9.5 : 6.5);
    const spanW = narrow ? 33 : 58, spanH = narrow ? 26 : 33;
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const dist = Math.max(spanW / (2 * t * camera.aspect), spanH / (2 * t)) * 1.04;
    const dir = new THREE.Vector3(0.1, 0.36, 1).normalize();
    target.set(narrow ? 2.5 : 2.5, 9.5, 1);
    camera.position.copy(target).addScaledVector(dir, dist);
    home.copy(camera.position);
    camera.updateProjectionMatrix();
    controls.target.copy(target);
    controls.update();
    return true;
  }
  const target = new THREE.Vector3(), home = new THREE.Vector3();
  const controls = new OrbitControls(camera, cv);
  controls.enableDamping = true; controls.dampingFactor = 0.07;
  controls.enablePan = false; controls.enableZoom = false;
  controls.rotateSpeed = 0.45;
  controls.minPolarAngle = THREE.MathUtils.degToRad(48); controls.maxPolarAngle = THREE.MathUtils.degToRad(84);
  controls.minAzimuthAngle = -0.75; controls.maxAzimuthAngle = 0.75;
  if (coarse) controls.enableRotate = false; // the finger scrolls the page
  let dragging = false, lastTouch = 0;
  controls.addEventListener("start", () => { dragging = true; host.classList.add("dragging"); });
  controls.addEventListener("end", () => { dragging = false; lastTouch = performance.now(); host.classList.remove("dragging"); });
  cleanups.push(() => controls.dispose());

  // ---- chips anchored to the screens
  const chipL = document.createElement("div"), chipP = document.createElement("div");
  for (const c of [chipL, chipP]) { c.className = "dv-chip"; host.appendChild(c); cleanups.push(() => c.remove()); }
  const anchorL = new THREE.Vector3(), anchorP = new THREE.Vector3(), v = new THREE.Vector3();
  function placeChips() {
    const w = host.clientWidth, h = host.clientHeight;
    for (const [el, obj, local] of [[chipL, hinge, new THREE.Vector3(-DW / 2 + 1.5, dispY + DH / 2 - 1.2, 0.4)], [chipP, phone, new THREE.Vector3(PW / 2 - 0.4, PH / 2 - 3.1, PT)]] as const) {
      v.copy(local); obj.localToWorld(v);
      (el === chipL ? anchorL : anchorP).copy(v);
      v.project(camera);
      // left chip ends at its anchor, the phone's starts at it; both stay inside the stage
      const cw = el.offsetWidth, ch = el.offsetHeight;
      let x = ((v.x + 1) / 2) * w - (el === chipP ? 0 : cw), y = ((1 - v.y) / 2) * h - ch / 2;
      x = Math.min(Math.max(8, x), w - cw - 8); y = Math.min(Math.max(8, y), h - ch - 8);
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    }
  }

  // ---- screens
  const loader = new THREE.TextureLoader();
  const imgCache = new Map<string, Promise<HTMLImageElement>>();
  const texCache = new Map<string, THREE.Texture>();
  const loadImg = (url: string) => {
    if (!imgCache.has(url)) imgCache.set(url, new Promise((res, rej) => { const i = new Image(); i.decoding = "async"; i.onload = () => res(i); i.onerror = rej; i.src = url; }));
    return imgCache.get(url)!;
  };
  const loadTex = (url: string) => new Promise<THREE.Texture>((res, rej) => {
    const t0 = texCache.get(url);
    if (t0) return res(t0);
    loader.load(url, (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); texCache.set(url, t); res(t); }, undefined, rej);
  });
  cleanups.push(() => { for (const t of texCache.values()) t.dispose(); phoneTex.forEach((t) => t.dispose()); sweepTex.dispose(); sheenTex.dispose(); });
  let phoneFront = 0, fade = 1, fading = false, sweepT = 1, first = true, req = 0;
  async function show(shot: DeviceShot) {
    const my = ++req;
    const [tl, ip] = await Promise.all([loadTex(shot.laptop), loadImg(shot.phone)]).catch(() => [null, null] as const);
    if (my !== req || !tl || !ip) return;
    chipL.textContent = shot.chips[0]; chipP.textContent = shot.chips[1];
    chipL.classList.remove("on"); chipP.classList.remove("on");
    void chipL.offsetWidth;
    chipL.classList.add("on"); chipP.classList.add("on");
    const next = 1 - phoneFront;
    paintPhone(phoneCanvas[next], ip); phoneTex[next].needsUpdate = true;
    const mA = screenA.material as THREE.MeshBasicMaterial, mB = screenB.material as THREE.MeshBasicMaterial;
    if (first) {
      mA.map = tl; mA.needsUpdate = true;
      (pScreenA.material as THREE.MeshBasicMaterial).map = phoneTex[next]; (pScreenA.material as THREE.MeshBasicMaterial).needsUpdate = true;
      phoneFront = next; first = false;
      return;
    }
    // B fades in over A, then becomes A
    mB.map = tl; mB.needsUpdate = true;
    (pScreenB.material as THREE.MeshBasicMaterial).map = phoneTex[next]; (pScreenB.material as THREE.MeshBasicMaterial).needsUpdate = true;
    phoneFront = next; fade = 0; fading = true; sweepT = 0;
    wake();
  }
  function settleFade() {
    const mA = screenA.material as THREE.MeshBasicMaterial, mB = screenB.material as THREE.MeshBasicMaterial;
    mA.map = mB.map; mA.needsUpdate = true; mB.opacity = 0;
    const pA = pScreenA.material as THREE.MeshBasicMaterial, pB = pScreenB.material as THREE.MeshBasicMaterial;
    pA.map = pB.map; pA.needsUpdate = true; pB.opacity = 0;
    fading = false;
  }

  // ---- animation
  let visible = false, raf = 0, t = 0, last = performance.now(), intro = reduced ? 1 : 0, introStarted = reduced, readySent = false;
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  const onMove = (e: PointerEvent) => { const r = host.getBoundingClientRect(); mouse.tx = ((e.clientX - r.left) / r.width - 0.5) * 2; mouse.ty = ((e.clientY - r.top) / r.height - 0.5) * 2; };
  host.addEventListener("pointermove", onMove);
  cleanups.push(() => host.removeEventListener("pointermove", onMove));

  function frame(now: number) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!reduced) t += dt;
    if (introStarted && intro < 1) intro = Math.min(1, intro + dt / 2.2);
    const e = ease(intro), ePhone = ease((intro - 0.25) / 0.75);
    hinge.rotation.x = Math.PI / 2 - OPEN * e; // closed → open
    laptop.rotation.y = 0.32 + (1 - e) * 0.25;
    laptop.position.y = (1 - e) * -1.5;
    const idle = reduced ? 0 : 1;
    phone.rotation.set(-0.06 + Math.sin(t * 0.7) * 0.025 * idle, -0.42 + (1 - ePhone) * 0.9 + Math.sin(t * 0.45) * 0.05 * idle, 0.035 + Math.sin(t * 0.6) * 0.012 * idle);
    phone.position.y = PH / 2 + 0.6 + Math.sin(t * 0.9) * 0.28 * idle + (1 - ePhone) * -3;
    phone.position.x = (narrow ? 11.5 : 17.5) + (1 - ePhone) * 10;
    // parallax with the pointer, eased; a drag takes over
    mouse.x += (mouse.tx - mouse.x) * 0.05; mouse.y += (mouse.ty - mouse.y) * 0.05;
    const free = !dragging && now - lastTouch > 2500;
    rig.rotation.y = free ? Math.sin(t * 0.18) * 0.05 + mouse.x * 0.06 : rig.rotation.y;
    rig.rotation.x = free ? mouse.y * 0.025 : rig.rotation.x;
    if (!dragging && now - lastTouch > 4000) camera.position.lerp(home, 0.03); // back to the framed view a while after a drag
    controls.update();
    if (fading) {
      fade = Math.min(1, fade + dt / 0.7);
      (screenB.material as THREE.MeshBasicMaterial).opacity = ease(fade);
      (pScreenB.material as THREE.MeshBasicMaterial).opacity = ease(fade);
      if (fade >= 1) settleFade();
    }
    if (sweepT < 1) {
      sweepT = Math.min(1, sweepT + dt / 1.1);
      const s = ease(sweepT), o = Math.sin(Math.PI * sweepT) * 0.9;
      sweepL.position.y = dispY + DH / 2 - s * DH; (sweepL.material as THREE.MeshBasicMaterial).opacity = o;
      sweepP.position.y = SH / 2 - s * SH; (sweepP.material as THREE.MeshBasicMaterial).opacity = o;
      sweepL.visible = sweepP.visible = true;
    } else sweepL.visible = sweepP.visible = false;
    renderer.render(scene, camera);
    placeChips();
    if (!readySent) { readySent = true; host.classList.add("ready"); opts.onReady?.(); }
    if (visible && !document.hidden && (!reduced || intro < 1 || fading || sweepT < 1 || dragging || camera.position.distanceTo(home) > 0.05)) raf = requestAnimationFrame(frame);
  }
  function wake() { if (!raf && visible) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  controls.addEventListener("change", wake);

  const io = new IntersectionObserver(([en]) => {
    visible = en.isIntersecting;
    if (visible && en.intersectionRatio > 0.25) introStarted = true;
    if (visible) wake();
  }, { threshold: [0, 0.25, 0.5] });
  io.observe(host);
  cleanups.push(() => io.disconnect());
  const ro = new ResizeObserver(() => { if (layout()) wake(); });
  ro.observe(host);
  cleanups.push(() => ro.disconnect());
  const onVis = () => { if (!document.hidden) wake(); };
  document.addEventListener("visibilitychange", onVis);
  cleanups.push(() => document.removeEventListener("visibilitychange", onVis));
  cleanups.push(() => { if (raf) cancelAnimationFrame(raf); });

  setTheme(opts.theme);
  layout();
  return {
    show: (s) => { void show(s); },
    setTheme: (th) => { setTheme(th); wake(); },
    dispose: () => { for (const f of cleanups.reverse()) { try { f(); } catch { /* already gone */ } } scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); }); },
  };
}
