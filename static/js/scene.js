/**
 * 駱駝大賽 — 3D 場景 (V2.0)
 *
 * 公開介面：
 *   const ok = await initScene(container)   建立場景；沒有 WebGL 時回傳 false
 *   await updateScene(state)                依後端狀態擺放／移動駱駝，動畫播完後 resolve
 *   setView('overview'|'follow'|'start'|'finish'|'top')
 *   disposeScene()
 *
 * state 只用到：board（長度 20 的陣列，每格為「由下到上」的駱駝顏色陣列）、
 *   ranking（第一名在前，可省略）、over、color_hex（可省略）。
 */
import * as THREE from '../vendor/three.module.js';

const COLORS = ['紅', '藍', '綠', '黃'];
const DEFAULT_HEX = { 紅: '#e74c3c', 藍: '#3498db', 綠: '#2ecc71', 黃: '#f1c40f' };
const EMBLEM = { 紅: 'sun', 藍: 'wave', 綠: 'palm', 黃: 'scarab' };
const CELLS = 20;          // board 索引 0..19（0 起點、1..16 賽道、17..19 終點區）
const FINISH_AFTER = 16;   // 超過第 16 格即抵達終點
const TRACK_W = 3.8;
const TILE_TOP = 0.2;

let S = null; // 場景單例

// ───────────────────────── 小工具 ─────────────────────────
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const lerpAngle = (a, b, t) => { let d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; return a + d * t; };
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ───────────────────────── 賽道路徑 ─────────────────────────
function buildPath() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-33, 0, 7), new THREE.Vector3(-21, 0, 3.5), new THREE.Vector3(-8, 0, -2),
    new THREE.Vector3(6, 0, -1.5), new THREE.Vector3(20, 0, 3.5), new THREE.Vector3(33, 0, 2),
  ], false, 'centripetal');
  const len = curve.getLength();
  return { curve, len, cellLen: len / CELLS };
}
function frameAtU(u) {
  const { curve } = S.path;
  u = clamp(u, 0, 1);
  const p = curve.getPointAt(u), t = curve.getTangentAt(u);
  t.y = 0; t.normalize();
  return { p, t, heading: Math.atan2(-t.z, t.x), n: new THREE.Vector3(-t.z, 0, t.x) }; // n 指向 +z 側（鏡頭側）
}
const cellU = (i) => (i + 0.5) / CELLS;

// ───────────────────────── 天空、燈光 ─────────────────────────
function buildSky(scene, sunDir) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sunDir: { value: sunDir.clone() } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `varying vec3 vP; uniform vec3 sunDir;
      void main(){
        float h = clamp(vP.y, -0.1, 1.0);
        vec3 horizon = vec3(1.0, 0.86, 0.62);
        vec3 mid = vec3(0.62, 0.80, 0.95);
        vec3 top = vec3(0.17, 0.46, 0.82);
        vec3 c = mix(horizon, mid, smoothstep(0.0, 0.28, h));
        c = mix(c, top, smoothstep(0.25, 0.9, h));
        float s = max(dot(normalize(vP), normalize(sunDir)), 0.0);
        c += vec3(1.0,0.75,0.4) * pow(s, 12.0) * 0.35 + vec3(1.0,0.95,0.8) * pow(s, 400.0) * 1.4;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), mat);
  m.renderOrder = -1;
  scene.add(m);
}

// ───────────────────────── 地形 ─────────────────────────
function duneHeight(x, z) {
  const big = Math.sin(x * 0.045 + 1.3) * Math.cos(z * 0.038 + 0.4) * 5.0;
  const mid = Math.sin(x * 0.11 + z * 0.07) * 1.7 + Math.sin(z * 0.09 - x * 0.03 + 2.0) * 1.3;
  const ripple = Math.sin(x * 0.55 + Math.sin(z * 0.2) * 2.0) * 0.07;
  return big + mid + ripple;
}
function buildGround(scene) {
  const SIZE = 560, SEG = 220;
  const g = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position;
  const samples = [];
  for (let i = 0; i <= 240; i++) { const p = S.path.curve.getPointAt(i / 240); samples.push(p.x, p.z); }
  const colors = new Float32Array(pos.count * 3);
  const sandA = new THREE.Color('#f0d195'), sandB = new THREE.Color('#d9a96a'), sandC = new THREE.Color('#f7e2b4');
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    let d = 1e9;
    for (let k = 0; k < samples.length; k += 2) { const dx = x - samples[k], dz = z - samples[k + 1]; const dd = dx * dx + dz * dz; if (dd < d) d = dd; }
    d = Math.sqrt(d);
    const r = Math.hypot(x, z);
    const ramp = smooth(7, 30, d) * (1 + smooth(70, 220, r) * 0.9);
    let h = duneHeight(x, z) * ramp - 0.35 * (1 - smooth(0, 9, d));
    // 賽道內平整
    if (d < 7) h = Math.min(h, 0) * 0 - 0.12;
    pos.setY(i, h);
    const t = clamp((h + 4) / 12, 0, 1);
    tmp.copy(sandB).lerp(sandA, smooth(0.0, 0.5, t)).lerp(sandC, smooth(0.65, 1.0, t));
    colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }));
  m.receiveShadow = true;
  scene.add(m);
}

// ───────────────────────── 賽道 ─────────────────────────
function buildTrack(scene) {
  const { cellLen } = S.path;
  const grp = new THREE.Group();
  const matA = new THREE.MeshStandardMaterial({ color: '#c99a5b', roughness: 0.95 });
  const matB = new THREE.MeshStandardMaterial({ color: '#b98649', roughness: 0.95 });
  const matStart = new THREE.MeshStandardMaterial({ color: '#8e6a3f', roughness: 0.95 });
  const matFin = new THREE.MeshStandardMaterial({ color: '#8a3a2e', roughness: 0.9 });
  const curbMat = new THREE.MeshStandardMaterial({ color: '#6e4a2a', roughness: 0.9 });
  const goldMat = new THREE.MeshStandardMaterial({ color: '#e8b923', roughness: 0.4, metalness: 0.6 });

  for (let i = 0; i < CELLS; i++) {
    const f = frameAtU(cellU(i));
    const tile = new THREE.Group();
    tile.position.copy(f.p); tile.rotation.y = f.heading;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(cellLen * 0.975, TILE_TOP, TRACK_W),
      i === 0 ? matStart : i > FINISH_AFTER ? matFin : i % 2 ? matA : matB);
    slab.position.y = TILE_TOP / 2; slab.receiveShadow = true; slab.castShadow = true;
    tile.add(slab);
    for (const sgn of [-1, 1]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(cellLen * 0.975, 0.34, 0.28), curbMat);
      curb.position.set(0, 0.17, sgn * (TRACK_W / 2 + 0.1)); curb.castShadow = true; curb.receiveShadow = true;
      tile.add(curb);
    }
    // 格號
    const label = i === 0 ? 'START' : i > FINISH_AFTER ? '★' : String(i);
    const tex = canvasTex(256, 256, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      c.fillStyle = i > FINISH_AFTER ? '#f6d365' : '#5b3a1a';
      c.globalAlpha = 0.85;
      c.font = `bold ${label.length > 2 ? 62 : 150}px "Trebuchet MS", Arial, sans-serif`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(label, w / 2, h / 2 + 6);
    });
    const num = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
    num.rotation.x = -Math.PI / 2; num.position.set(-cellLen * 0.22, TILE_TOP + 0.012, TRACK_W / 2 - 0.85);
    tile.add(num);
    grp.add(tile);
  }
  // 終點線（棋盤格）
  const ff = frameAtU(17 / CELLS);
  const check = canvasTex(64, 256, (c, w, h) => {
    const n = 8; for (let y = 0; y < n * 4; y++) for (let x = 0; x < 2; x++) {
      c.fillStyle = (x + y) % 2 ? '#111' : '#fff'; c.fillRect(x * w / 2, y * h / (n * 4), w / 2, h / (n * 4));
    }
  });
  const line = new THREE.Mesh(new THREE.PlaneGeometry(0.7, TRACK_W), new THREE.MeshBasicMaterial({ map: check }));
  line.rotation.x = -Math.PI / 2; line.rotation.z = Math.PI / 2 * 0; // 長邊沿 z
  const lineG = new THREE.Group(); lineG.position.copy(ff.p); lineG.rotation.y = ff.heading;
  line.position.y = TILE_TOP + 0.02; line.rotation.z = 0;
  line.rotation.set(-Math.PI / 2, 0, 0);
  lineG.add(line);
  grp.add(lineG);

  // 門（起點、終點）
  function gate(u, text, h, bannerA, bannerB) {
    const f = frameAtU(u);
    const g = new THREE.Group(); g.position.copy(f.p); g.rotation.y = f.heading;
    const half = TRACK_W / 2 + 0.7;
    for (const sgn of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, h, 12), new THREE.MeshStandardMaterial({ color: '#7a4d28', roughness: 0.8 }));
      post.position.set(0, h / 2, sgn * half); post.castShadow = true; g.add(post);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.4, 12, 10), goldMat); cap.position.set(0, h + 0.1, sgn * half); g.add(cap);
    }
    const tex = canvasTex(1024, 256, (c, w, hh) => {
      const gr = c.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, bannerA); gr.addColorStop(1, bannerB);
      c.fillStyle = gr; c.fillRect(0, 0, w, hh);
      c.strokeStyle = '#f6d365'; c.lineWidth = 14; c.strokeRect(10, 10, w - 20, hh - 20);
      c.fillStyle = '#fff'; c.font = 'bold 150px "Trebuchet MS", Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(text, w / 2, hh / 2 + 8);
    });
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, half * 2 + 0.6), new THREE.MeshStandardMaterial({ color: '#5a3a1e', roughness: 0.9 }));
    beam.position.set(0, h - 0.1, 0); beam.castShadow = true; g.add(beam);
    // 招牌：朝 ±z（側面看得到），兩面文字都正向
    const signW = 5.2, signH = 1.3;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 });
    const front = new THREE.Mesh(new THREE.PlaneGeometry(signW, signH), mat);
    front.position.set(0, h + 1.0, 0.0); front.castShadow = true;
    const back = front.clone(); back.rotation.y = Math.PI;
    const board = new THREE.Mesh(new THREE.BoxGeometry(signW + 0.2, signH + 0.2, 0.16), new THREE.MeshStandardMaterial({ color: '#4a2f17' }));
    board.position.copy(front.position); board.position.z = 0; board.castShadow = true;
    front.position.z = 0.09; back.position.z = -0.09;
    for (const sx of [-1, 1]) { const st = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.1, 6), new THREE.MeshStandardMaterial({ color: '#4a2f17' })); st.position.set(0, h + 0.2, sx * (signW / 2 - 0.5)); g.add(st); }
    g.add(board, front, back);
    grp.add(g);
  }
  gate(0.0, 'START', 4.6, '#2c7a4b', '#1d5a38');
  gate(17 / CELLS, 'FINISH', 5.6, '#b3262d', '#7d1a20');
  scene.add(grp);
}

// ───────────────────────── 場景佈置 ─────────────────────────
function buildPyramids(scene) {
  const mat = new THREE.MeshStandardMaterial({ color: '#d8b06c', roughness: 1, flatShading: true });
  const list = [[-60, -135, 70, 0.2], [30, -170, 105, 0.1], [115, -125, 54, 0.35], [-165, -105, 44, 0.5], [190, -190, 80, 0.0]];
  for (const [x, z, s, rot] of list) {
    const geo = new THREE.ConeGeometry(s * 0.72, s, 4, 1);
    const m = new THREE.Mesh(geo, mat); m.rotation.y = Math.PI / 4 + rot; m.position.set(x, s / 2 - 3, z);
    m.castShadow = false; scene.add(m);

  }
}

function leafGeometry() {
  const g = new THREE.PlaneGeometry(0.9, 4.2, 3, 10);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) + 2.1; // 0..4.2
    const t = y / 4.2;
    const w = (1 - t * 0.85) * (p.getX(i) / 0.45);
    p.setX(i, w * 0.45 * (1 - t * 0.85) + 0);
    p.setZ(i, -t * t * 1.9 + Math.abs(p.getX(i)) * 0.35);
    p.setY(i, y);
  }
  g.computeVertexNormals();
  return g;
}
function buildPalms(scene) {
  const r = rng(7);
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#8a6238', roughness: 1 });
  const leafMat = new THREE.MeshStandardMaterial({ color: '#3f8f3a', roughness: 0.8, side: THREE.DoubleSide });
  const leafGeo = leafGeometry();
  const spots = [];
  for (let i = 0; i < 16; i++) {
    const u = 0.04 + (i / 16) * 0.92 + (r() - 0.5) * 0.04;
    const f = frameAtU(u);
    const side = i % 4 === 0 && u > 0.12 && u < 0.7 ? 1 : -1;
    const off = side > 0 ? 16 + r() * 8 : 9 + r() * 14;
    spots.push(f.p.clone().addScaledVector(f.n, side * off));
  }
  for (const p of spots) {
    const h = 5.5 + r() * 3, lean = (r() - 0.5) * 0.5;
    const g = new THREE.Group(); g.position.set(p.x, duneHeight(p.x, p.z) * 0 - 0.15, p.z);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.38, h, 8, 4), trunkMat);
    trunk.position.y = h / 2; trunk.rotation.z = lean; trunk.position.x = -Math.sin(lean) * h / 2 * -1 * 0.0;
    trunk.castShadow = true; g.add(trunk);
    const crown = new THREE.Group(); crown.position.set(Math.sin(-lean) * h * 0.5, h * 0.98, 0);
    const n = 9;
    for (let k = 0; k < n; k++) {
      const leaf = new THREE.Mesh(leafGeo, leafMat); leaf.castShadow = true;
      const holder = new THREE.Group(); holder.rotation.y = (k / n) * Math.PI * 2 + r() * 0.3;
      leaf.rotation.x = -0.15 - r() * 0.2; leaf.rotation.y = Math.PI / 2; leaf.scale.setScalar(0.85 + r() * 0.3);
      // 葉片朝 +x 延伸（Plane 的 +y 軸 → +x）
      leaf.rotation.set(0, 0, -Math.PI / 2 + 0.15);
      leaf.rotation.order = 'ZYX';
      holder.add(leaf); crown.add(holder);
    }
    for (let k = 0; k < 3; k++) {
      const coco = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshStandardMaterial({ color: '#5a3b1e' }));
      coco.position.set(Math.cos(k * 2.1) * 0.3, -0.15, Math.sin(k * 2.1) * 0.3); crown.add(coco);
    }
    g.add(crown); g.rotation.y = r() * 6; scene.add(g);
  }
}

function buildGrandstand(scene) {
  const f = frameAtU(17.6 / CELLS);
  const g = new THREE.Group();
  const base = f.p.clone().addScaledVector(f.n, -11.5);
  g.position.copy(base); g.rotation.y = f.heading;
  const W = 17, tiers = 4, D = 1.7;
  const woodMat = new THREE.MeshStandardMaterial({ color: '#8f5f35', roughness: 0.9 });
  for (let k = 0; k < tiers; k++) {
    const h = 0.9 * (k + 1);
    const b = new THREE.Mesh(new THREE.BoxGeometry(W, h, D), woodMat);
    b.position.set(0, h / 2, -k * D); b.castShadow = true; b.receiveShadow = true; g.add(b);
  }
  // 觀眾
  const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.23, 10, 8), new THREE.MeshStandardMaterial({ roughness: 0.8 }), 200);
  const bodies = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.26, 0.45, 4, 8), new THREE.MeshStandardMaterial({ roughness: 0.8 }), 200);
  const r = rng(21); const m4 = new THREE.Matrix4(); const col = new THREE.Color();
  const skins = ['#f1c9a0', '#d9a273', '#b87a4b', '#8a5a36', '#e8b88a'];
  const clothes = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#ffffff', '#9b59b6', '#e67e22', '#1abc9c'];
  let idx = 0;
  for (let k = 0; k < tiers; k++) {
    const top = 0.9 * (k + 1);
    for (let x = -W / 2 + 0.7; x < W / 2 - 0.5; x += 1.0 + r() * 0.15) {
      if (idx >= 200) break;
      const jx = x + (r() - 0.5) * 0.2, jz = -k * D + (r() - 0.5) * 0.4;
      m4.makeTranslation(jx, top + 0.95, jz); heads.setMatrixAt(idx, m4); heads.setColorAt(idx, col.set(skins[(r() * skins.length) | 0]));
      m4.makeTranslation(jx, top + 0.45, jz); bodies.setMatrixAt(idx, m4); bodies.setColorAt(idx, col.set(clothes[(r() * clothes.length) | 0]));
      idx++;
    }
  }
  heads.count = bodies.count = idx; heads.castShadow = bodies.castShadow = true;
  g.add(heads, bodies);
  // 遮陽棚
  const stripe = canvasTex(256, 64, (c, w, h) => {
    for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#ffffff' : '#c0392b'; c.fillRect(i * w / 8, 0, w / 8, h); }
  });
  stripe.wrapS = THREE.RepeatWrapping; stripe.repeat.set(3, 1);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(W + 1.4, 0.22, tiers * D + 1.5), new THREE.MeshStandardMaterial({ map: stripe, roughness: 0.9 }));
  roof.position.set(0, 7.1, -D * (tiers - 1) / 2 - 0.2); roof.rotation.x = 0.1; roof.castShadow = true; g.add(roof);
  for (const sx of [-W / 2 - 0.3, W / 2 + 0.3]) for (const z of [0.9, -D * (tiers - 1) - 0.4]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 7, 8), woodMat); post.position.set(sx, 3.5, z); post.castShadow = true; g.add(post);
  }
  scene.add(g);
}

function buildBunting(scene) {
  const poleMat = new THREE.MeshStandardMaterial({ color: '#6b4a2b', roughness: 0.9 });
  const poles = [];
  for (let i = 0; i <= CELLS; i += 4) {
    const f = frameAtU(i / CELLS);
    const p = f.p.clone().addScaledVector(f.n, -(TRACK_W / 2 + 1.6));
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 5, 8), poleMat);
    pole.position.set(p.x, 2.5, p.z); pole.castShadow = true; scene.add(pole);
    poles.push(new THREE.Vector3(p.x, 4.9, p.z));
  }
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-0.25, 0, 0, 0.25, 0, 0, 0, -0.55, 0], 3));
  tri.computeVertexNormals();
  const flags = new THREE.InstancedMesh(tri, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.8 }), 400);
  const palette = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#ffffff'];
  let n = 0; const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  for (let i = 0; i < poles.length - 1; i++) {
    const a = poles[i], b = poles[i + 1];
    const pts = [];
    for (let k = 0; k <= 24; k++) { const t = k / 24; pts.push(new THREE.Vector3().lerpVectors(a, b, t).setY(a.y - Math.sin(Math.PI * t) * 0.9)); }
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#4a3320' })));
    const heading = Math.atan2(-(b.z - a.z), b.x - a.x);
    for (let k = 1; k < 24; k += 1.5) {
      const p = pts[Math.floor(k)];
      q.setFromEuler(new THREE.Euler(0, heading, 0)); m4.compose(p, q, new THREE.Vector3(1, 1, 1));
      flags.setMatrixAt(n, m4); flags.setColorAt(n, col.set(palette[(n * 7 + i) % palette.length])); n++;
    }
  }
  flags.count = n; flags.castShadow = true; scene.add(flags);
}

// ───────────────────────── 駱駝 ─────────────────────────
const emblemCache = {};
function emblemTexture(color, hex) {
  if (emblemCache[color]) return emblemCache[color];
  const tex = canvasTex(1024, 256, (c, w, h) => {
    c.fillStyle = hex; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,.22)';
    for (let x = 0; x < w; x += 32) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x + 16, 20); c.lineTo(x + 32, 0); c.fill(); c.beginPath(); c.moveTo(x, h); c.lineTo(x + 16, h - 20); c.lineTo(x + 32, h); c.fill(); }
    c.strokeStyle = '#fff6d6'; c.lineWidth = 6; c.strokeRect(34, 34, w - 68, h - 68);
    for (const cx of [250, 774]) {
      c.save(); c.translate(cx, h / 2); c.scale(0.62, 1);
      c.strokeStyle = '#fff6d6'; c.fillStyle = '#fff6d6'; c.lineWidth = 9; c.lineCap = 'round';
      const kind = EMBLEM[color];
      if (kind === 'sun') {
        c.beginPath(); c.arc(0, 0, 34, 0, 7); c.fill();
        for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; c.beginPath(); c.moveTo(Math.cos(a) * 50, Math.sin(a) * 50); c.lineTo(Math.cos(a) * 76, Math.sin(a) * 76); c.stroke(); }
      } else if (kind === 'wave') {
        for (let j = -1; j <= 1; j++) { c.beginPath(); for (let x = -70; x <= 70; x += 5) { const y = j * 34 + Math.sin(x / 70 * Math.PI * 2) * 14; x === -70 ? c.moveTo(x, y) : c.lineTo(x, y); } c.stroke(); }
      } else if (kind === 'palm') {
        c.beginPath(); c.moveTo(0, 70); c.quadraticCurveTo(10, 20, 0, -20); c.stroke();
        for (let i = 0; i < 5; i++) { const a = -Math.PI * (0.1 + i * 0.2); c.beginPath(); c.moveTo(0, -20); c.quadraticCurveTo(Math.cos(a) * 40, -20 + Math.sin(a) * 40 - 14, Math.cos(a) * 74, -20 + Math.sin(a) * 74 + 18); c.stroke(); }
      } else {
        c.beginPath(); c.ellipse(0, 6, 34, 42, 0, 0, 7); c.fill(); c.beginPath(); c.arc(0, -46, 16, 0, 7); c.fill();
        for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(s * 30, -6 + i * 24); c.lineTo(s * 62, -22 + i * 30); c.stroke(); }
      }
      c.restore();
    }
  });
  return (emblemCache[color] = tex);
}

function makeCamel(color, hex) {
  const root = new THREE.Group();
  const torso = new THREE.Group(); root.add(torso);
  const fur = new THREE.MeshStandardMaterial({ color: '#d9a85f', roughness: 0.95 });
  const furLight = new THREE.MeshStandardMaterial({ color: '#ecc787', roughness: 0.95 });
  const furDark = new THREE.MeshStandardMaterial({ color: '#8a5a2b', roughness: 0.95 });
  const cloth = new THREE.MeshStandardMaterial({ map: emblemTexture(color, hex), roughness: 0.85 });
  const clothPlain = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.85 });
  const white = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.3 });
  const black = new THREE.MeshStandardMaterial({ color: '#15110e', roughness: 0.2 });

  const add = (parent, geo, mat, x, y, z, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.castShadow = true; parent.add(m); return m;
  };
  const sph = new THREE.SphereGeometry(1, 24, 16);

  add(torso, sph, fur, 0, 1.45, 0, 1.05, 0.55, 0.5);        // 身體
  add(torso, sph, fur, 0.75, 1.55, 0, 0.5, 0.5, 0.46);        // 胸
  add(torso, sph, fur, -0.78, 1.45, 0, 0.5, 0.5, 0.48);       // 臀
  add(torso, sph, clothPlain, -0.05, 2.02, 0, 0.46, 0.5, 0.42); // 駝峰（披鞍布）
  // 鞍布（兩側有徽記）
  const span = Math.PI * 1.3;
  const blanketGeo = new THREE.CylinderGeometry(0.6, 0.6, 1.25, 28, 1, true, Math.PI / 2 - span / 2, span);
  const blanket = new THREE.Mesh(blanketGeo, cloth); blanket.rotation.z = Math.PI / 2; blanket.position.set(-0.05, 1.45, 0);
  blanket.scale.set(1, 1, 0.9); blanket.castShadow = true; torso.add(blanket);
  const fringeMat = new THREE.MeshStandardMaterial({ color: '#fff0c0', roughness: 0.8 });
  for (const sz of [-1, 1]) add(torso, new THREE.BoxGeometry(1.25, 0.06, 0.05), fringeMat, -0.05, 1.0, sz * 0.5);

  // 頸、頭
  const neck = new THREE.Group(); neck.position.set(0.9, 1.65, 0); torso.add(neck);
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 1.25, 14), fur);
  neckMesh.position.set(0.2, 0.62, 0); neckMesh.rotation.z = -0.38; neckMesh.castShadow = true; neck.add(neckMesh);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.06, 8, 20), clothPlain);
  collar.position.set(0.08, 0.2, 0); collar.rotation.set(Math.PI / 2, 0.38, 0); neck.add(collar);
  const head = new THREE.Group(); head.position.set(0.5, 1.28, 0); neck.add(head);
  add(head, sph, fur, 0, 0, 0, 0.36, 0.33, 0.31);
  add(head, sph, furLight, 0.36, -0.08, 0, 0.26, 0.2, 0.24);  // 口鼻
  add(head, sph, furDark, 0.58, -0.04, 0, 0.06, 0.06, 0.1);   // 鼻
  for (const s of [-1, 1]) {
    add(head, sph, white, 0.17, 0.1, s * 0.24, 0.13, 0.14, 0.1);    // 大眼睛
    add(head, sph, black, 0.25, 0.1, s * 0.27, 0.075, 0.09, 0.06);
    add(head, sph, white, 0.28, 0.14, s * 0.29, 0.025, 0.025, 0.025);
    const ear = add(head, new THREE.ConeGeometry(0.09, 0.3, 8), fur, -0.1, 0.38, s * 0.19);
    ear.rotation.x = s * 0.35;
    add(head, sph, clothPlain, 0.12, 0.33, s * 0.13, 0.05, 0.05, 0.05);
  }
  const pom = add(head, sph, clothPlain, 0.02, 0.36, 0, 0.12, 0.12, 0.12);

  // 尾
  const tail = new THREE.Group(); tail.position.set(-1.25, 1.65, 0); torso.add(tail);
  const tailM = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.75, 8), furDark); tailM.position.set(-0.08, -0.34, 0); tailM.rotation.z = 0.2; tail.add(tailM);
  add(tail, sph, furDark, -0.2, -0.78, 0, 0.1, 0.17, 0.1);

  // 四肢
  const legs = [];
  const upperGeo = new THREE.CylinderGeometry(0.14, 0.1, 0.64, 10).translate(0, -0.32, 0);
  const lowerGeo = new THREE.CylinderGeometry(0.09, 0.075, 0.64, 10).translate(0, -0.32, 0);
  const hoofGeo = new THREE.CylinderGeometry(0.1, 0.13, 0.1, 10);
  for (const [x, z] of [[0.7, 0.26], [0.7, -0.26], [-0.7, 0.26], [-0.7, -0.26]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, 1.24, z);
    const up = new THREE.Mesh(upperGeo, fur); up.castShadow = true; pivot.add(up);
    const knee = new THREE.Group(); knee.position.y = -0.62; pivot.add(knee);
    const lo = new THREE.Mesh(lowerGeo, fur); lo.castShadow = true; knee.add(lo);
    const hoof = new THREE.Mesh(hoofGeo, furDark); hoof.position.y = -0.66; hoof.castShadow = true; knee.add(hoof);
    root.add(pivot); legs.push({ pivot, knee, front: x > 0, phase: (x > 0) === (z > 0) ? 0 : Math.PI });
  }
  root.userData = { torso, neck, head, tail, legs };
  return root;
}

// 疊放高度：第 0 層站地上；上層駱駝蹲下（降低 0.54）踩在下一層背上
const CROUCH_DROP = 0.54;
const stackBase = (level) => (level <= 0 ? 0 : 2.0 + (level - 1) * (2.0 - CROUCH_DROP));

function poseCamel(c, time, moving, crouch) {
  const { torso, neck, head, tail, legs } = c.mesh.userData;
  torso.position.y = -CROUCH_DROP * crouch;
  const hip = 1.24 - CROUCH_DROP * crouch, sy = hip / 1.24;
  const w = moving ? 1 : 0;
  for (const L of legs) {
    L.pivot.position.y = hip; L.pivot.scale.y = sy;
    const ph = time * 13 + L.phase;
    const swing = Math.sin(ph) * 0.75 * w;
    const tuck = crouch * 0.25;
    L.pivot.rotation.z = swing - (L.front ? -tuck : tuck) * 0;
    L.knee.rotation.z = (L.front ? -1 : 1) * Math.max(0, Math.cos(ph)) * 0.9 * w + (L.front ? 0.0 : 0.0);
  }
  const t = time + c.seed;
  neck.rotation.z = Math.sin(t * 1.4) * 0.03 + w * Math.sin(time * 13) * 0.06;
  head.rotation.z = Math.sin(t * 1.1 + 1) * 0.05;
  tail.rotation.z = Math.sin(t * 2.2) * 0.12 + w * Math.sin(time * 13) * 0.25;
  torso.scale.y = 1 + Math.sin(t * 1.6) * 0.008 + w * Math.abs(Math.sin(time * 13)) * 0.02;
}

// ───────────────────────── 特效 ─────────────────────────
function makeDustTexture() {
  return canvasTex(64, 64, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(236,208,160,0.95)'); g.addColorStop(1, 'rgba(236,208,160,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  });
}
function spawnDust(pos, n = 9) {
  let k = 0;
  for (const d of S.dust) {
    if (d.life > 0) continue;
    d.life = d.max = 0.7 + Math.random() * 0.4;
    d.sprite.position.copy(pos).add(new THREE.Vector3((Math.random() - 0.5) * 1.6, 0.25, (Math.random() - 0.5) * 1.6));
    d.vel.set((Math.random() - 0.5) * 1.8, 0.8 + Math.random() * 0.9, (Math.random() - 0.5) * 1.8);
    d.sprite.visible = true; if (++k >= n) break;
  }
}
function startConfetti(center) {
  const N = 260, g = new THREE.BufferGeometry();
  const p = new Float32Array(N * 3), c = new Float32Array(N * 3), v = new Float32Array(N * 3);
  const pal = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#ffffff', '#ff8ad8'].map((h) => new THREE.Color(h));
  for (let i = 0; i < N; i++) {
    p[i * 3] = center.x + (Math.random() - 0.5) * 3; p[i * 3 + 1] = center.y + 3; p[i * 3 + 2] = center.z + (Math.random() - 0.5) * 3;
    v[i * 3] = (Math.random() - 0.5) * 9; v[i * 3 + 1] = 6 + Math.random() * 9; v[i * 3 + 2] = (Math.random() - 0.5) * 9;
    const col = pal[(Math.random() * pal.length) | 0]; c.set([col.r, col.g, col.b], i * 3);
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.32, vertexColors: true, transparent: true, depthWrite: false }));
  pts.frustumCulled = false; S.scene.add(pts);
  S.confetti = { pts, v, t: 0 };
}

// ───────────────────────── 目標位置與動畫 ─────────────────────────
function targetFor(cell, level, jitterSeed) {
  const f = frameAtU(cellU(cell));
  const pos = f.p.clone(); pos.y = TILE_TOP + stackBase(level);
  return { pos, heading: f.heading + (level % 2 ? 0.07 : -0.04) * (jitterSeed % 2 ? 1 : -1), crouch: level > 0 ? 1 : 0, cell, level };
}

function layoutFromState(state) {
  const out = {};
  const board = Array.isArray(state.board) ? state.board : Object.keys(state.board).sort((a, b) => a - b).map((k) => state.board[k]);
  board.forEach((stack, cell) => stack.forEach((color, level) => { out[color] = { cell: Math.min(cell, CELLS - 1), level }; }));
  return out;
}

export function updateScene(state, opts = {}) {
  if (!S) return Promise.resolve();
  if (state.color_hex) { /* 顏色固定使用鞍具貼圖，保留欄位供日後使用 */ }
  const layout = layoutFromState(state);
  const now = S.time;
  const order = Object.keys(layout).sort((a, b) => layout[a].level - layout[b].level);
  let movedIdx = 0;
  const instant = opts.instant || !S.placed;
  for (const color of order) {
    const c = S.camels[color]; if (!c) continue;
    const L = layout[color];
    const tg = targetFor(L.cell, L.level, COLORS.indexOf(color));
    if (instant) {
      c.pos.copy(tg.pos); c.heading = tg.heading; c.crouch = tg.crouch; c.cell = L.cell; c.level = L.level; c.tween = null;
      continue;
    }
    if (c.cell === L.cell && c.level === L.level) continue;
    const hop = c.cell !== L.cell;
    c.tween = {
      from: c.pos.clone(), to: tg.pos, fromH: c.heading, toH: tg.heading, fromC: c.crouch, toC: tg.crouch,
      t0: now + (hop ? 0.05 + movedIdx * 0.0 : 0.55), dur: hop ? 0.95 : 0.35, arc: hop ? 2.2 : 0.25, hop,
      moveSteps: Math.abs(L.cell - c.cell),
    };
    if (hop) movedIdx++;
    c.cell = L.cell; c.level = L.level;
  }
  S.placed = true;
  S.over = !!state.over;
  S.leader = (state.ranking && state.ranking[0]) || order.sort((a, b) => layout[b].cell - layout[a].cell || layout[b].level - layout[a].level)[0];
  if (state.over && !S.celebrated) S.celebrated = { winner: S.leader, started: false };
  if (!state.over) S.celebrated = null;
  return new Promise((res) => { S.waiters.push(res); if (!anyTween()) flushWaiters(); });
}
const anyTween = () => Object.values(S.camels).some((c) => c.tween);
function flushWaiters() { const w = S.waiters.splice(0); w.forEach((r) => r()); }

// ───────────────────────── 鏡頭 ─────────────────────────
const VIEWS = {
  overview: { az: 0.05, pol: 1.12, rad: 60, fit: true },
  follow: { az: 0.55, pol: 1.0, rad: 17 },
  start: { az: -0.5, pol: 1.0, rad: 17 },
  finish: { az: 0.7, pol: 1.0, rad: 24 },
  top: { az: 0.0, pol: 0.3, rad: 62, fit: true },
};
export function setView(mode) {
  if (!S || !VIEWS[mode]) return;
  S.view = mode;
  const v = VIEWS[mode];
  S.cam.az = v.az; S.cam.pol = v.pol; S.cam.rad = v.rad;
  fitRadius();
}
function fitRadius() {
  const v = VIEWS[S.view];
  if (v.fit) { const asp = S.camera.aspect; S.cam.rad = v.rad * Math.max(1, 1.75 / asp); }
}
function viewTarget() {
  const { cellLen } = S.path;
  if (S.view === 'overview' || S.view === 'top') return new THREE.Vector3(0, 1.5, 5);
  if (S.view === 'start') return frameAtU(cellU(1)).p.setY(1.8);
  if (S.view === 'finish') return frameAtU(18 / CELLS).p.setY(1.8);
  const c = S.camels[S.leader] || Object.values(S.camels)[0];
  return c.pos.clone().setY(c.pos.y + 1.6);
}
function updateCamera(dt) {
  const k = 1 - Math.exp(-dt * 3.5);
  S.cam.target.lerp(viewTarget(), k);
  const pol = clamp(S.cam.pol, 0.2, 1.48);
  const r = S.cam.rad;
  S.camera.position.set(
    S.cam.target.x + r * Math.sin(pol) * Math.sin(S.cam.az),
    S.cam.target.y + r * Math.cos(pol),
    S.cam.target.z + r * Math.sin(pol) * Math.cos(S.cam.az));
  S.camera.lookAt(S.cam.target);
  // 陰影範圍跟著鏡頭
  const half = clamp(r * 0.85, 20, 50);
  const sun = S.sun;
  sun.target.position.copy(S.cam.target); sun.target.updateMatrixWorld();
  sun.position.copy(S.cam.target).addScaledVector(S.sunDir, 90);
  const sc = sun.shadow.camera;
  if (Math.abs(sc.right - half) > 0.5) { sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.updateProjectionMatrix(); }
}
function bindControls(el) {
  let drag = null;
  el.style.touchAction = 'none';
  const pts = new Map();
  el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); pts.set(e.pointerId, e); drag = { x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    if (pts.size === 2) { // pinch
      const [a, b] = [...pts.values()]; const d0 = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      pts.set(e.pointerId, e); const [a2, b2] = [...pts.values()]; const d1 = Math.hypot(a2.clientX - b2.clientX, a2.clientY - b2.clientY);
      if (d0 > 0) S.cam.rad = clamp(S.cam.rad * d0 / d1, 8, 110); return;
    }
    pts.set(e.pointerId, e);
    if (drag) { S.cam.az -= (e.clientX - drag.x) * 0.006; S.cam.pol = clamp(S.cam.pol - (e.clientY - drag.y) * 0.005, 0.2, 1.48); drag = { x: e.clientX, y: e.clientY }; }
  });
  const up = (e) => { pts.delete(e.pointerId); drag = pts.size === 1 ? { x: [...pts.values()][0].clientX, y: [...pts.values()][0].clientY } : null; };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', (e) => { e.preventDefault(); S.cam.rad = clamp(S.cam.rad * Math.exp(e.deltaY * 0.001), 8, 110); }, { passive: false });
}

// ───────────────────────── 主迴圈 ─────────────────────────
function tick() {
  if (!S) return;
  S.raf = requestAnimationFrame(tick);
  const dt = Math.min(S.clock.getDelta(), 0.05);
  S.time += dt;
  const time = S.time;
  let tweening = false;

  for (const color of COLORS) {
    const c = S.camels[color]; if (!c) continue;
    let moving = false;
    const tw = c.tween;
    if (tw) {
      const p = clamp((time - tw.t0) / tw.dur, 0, 1);
      if (time >= tw.t0) {
        const e = easeInOut(p);
        c.pos.lerpVectors(tw.from, tw.to, e);
        c.pos.y += Math.sin(Math.PI * p) * tw.arc;
        c.heading = lerpAngle(tw.fromH, tw.toH, e);
        c.crouch = tw.fromC + (tw.toC - tw.fromC) * e;
        moving = tw.hop && p < 1;
        if (p >= 1) { c.tween = null; if (tw.hop) spawnDust(new THREE.Vector3(tw.to.x, tw.to.y, tw.to.z), 8); }
      }
      tweening = true;
    }
    // 慶祝跳躍
    let jump = 0;
    if (S.celebrated && S.celebrated.started && S.celebrated.winner === color && !c.tween) {
      jump = Math.abs(Math.sin((time - S.celebrated.t) * 4.5)) * 1.1;
    }
    c.mesh.position.set(c.pos.x, c.pos.y + jump, c.pos.z);
    c.mesh.rotation.y = c.heading;
    poseCamel(c, time, moving || jump > 0.05, c.crouch);
  }
  if (!tweening) flushWaiters();
  if (S.celebrated && !S.celebrated.started && !tweening) {
    S.celebrated.started = true; S.celebrated.t = time;
    const w = S.camels[S.celebrated.winner]; if (w) startConfetti(w.pos);
  }

  // 領先標記
  const lead = S.camels[S.leader];
  if (lead) {
    const topY = lead.pos.y + 3.9 - CROUCH_DROP * lead.crouch;
    S.marker.visible = true;
    S.marker.position.set(lead.pos.x, topY + Math.sin(time * 2.4) * 0.15, lead.pos.z);
    S.marker.rotation.y = time * 1.8;
  }

  // 沙塵
  for (const d of S.dust) {
    if (d.life <= 0) continue;
    d.life -= dt; if (d.life <= 0) { d.sprite.visible = false; continue; }
    const a = d.life / d.max;
    d.sprite.position.addScaledVector(d.vel, dt); d.vel.multiplyScalar(1 - dt * 1.8);
    d.sprite.material.opacity = a * 0.7; d.sprite.scale.setScalar(0.8 + (1 - a) * 2.4);
  }
  // 彩帶
  if (S.confetti) {
    const cf = S.confetti; cf.t += dt;
    const pos = cf.pts.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      cf.v[i * 3 + 1] -= 9.8 * dt * 0.55; cf.v[i * 3] *= 1 - dt * 0.4; cf.v[i * 3 + 2] *= 1 - dt * 0.4;
      pos.setXYZ(i, pos.getX(i) + cf.v[i * 3] * dt + Math.sin(cf.t * 3 + i) * 0.01, Math.max(0.2, pos.getY(i) + cf.v[i * 3 + 1] * dt), pos.getZ(i) + cf.v[i * 3 + 2] * dt);
    }
    pos.needsUpdate = true;
    if (cf.t > 9) { S.scene.remove(cf.pts); cf.pts.geometry.dispose(); S.confetti = null; }
  }

  updateCamera(dt);
  S.renderer.render(S.scene, S.camera);
}

// ───────────────────────── 對外介面 ─────────────────────────
export async function initScene(container) {
  if (S) disposeScene();
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!window.__SCENE_TEST__ });
  } catch (e) { console.warn('WebGL 不可用，改用 2D 版面', e); return false; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  container.appendChild(renderer.domElement);
  renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;cursor:grab';

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 1500);
  const sunDir = new THREE.Vector3(-0.55, 0.62, 0.48).normalize();
  S = {
    renderer, scene, camera, container, sunDir, path: buildPath(), camels: {}, dust: [], waiters: [],
    clock: new THREE.Clock(), time: 0, placed: false, view: 'overview', leader: null, over: false, celebrated: null, confetti: null,
    cam: { az: 0, pol: 1, rad: 58, target: new THREE.Vector3(0, 1.5, 0.5) },
  };
  scene.fog = new THREE.Fog('#f1d9ab', 120, 520);
  buildSky(scene, sunDir);

  scene.add(new THREE.HemisphereLight('#bfd9ff', '#e0b87a', 0.85));
  const sun = new THREE.DirectionalLight('#fff0d0', 2.6);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  sun.shadow.camera.near = 10; sun.shadow.camera.far = 220;
  scene.add(sun, sun.target); S.sun = sun;

  buildGround(scene); buildTrack(scene); buildPyramids(scene); buildPalms(scene); buildGrandstand(scene); buildBunting(scene);

  for (const color of COLORS) {
    const mesh = makeCamel(color, DEFAULT_HEX[color]);
    scene.add(mesh);
    S.camels[color] = { mesh, pos: new THREE.Vector3(), heading: 0, crouch: 0, cell: 0, level: 0, tween: null, seed: COLORS.indexOf(color) * 1.7 };
  }
  // 領先標記（金色寶石）
  S.marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.34, 0), new THREE.MeshStandardMaterial({ color: '#ffd54a', emissive: '#a87400', emissiveIntensity: 0.6, roughness: 0.25, metalness: 0.5 }));
  S.marker.scale.y = 1.4; S.marker.visible = false; scene.add(S.marker);
  // 沙塵池
  const dtex = makeDustTexture();
  for (let i = 0; i < 48; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: dtex, transparent: true, depthWrite: false, opacity: 0 }));
    sp.visible = false; scene.add(sp); S.dust.push({ sprite: sp, vel: new THREE.Vector3(), life: 0, max: 1 });
  }
  // 預設：起點排列
  const start = ['紅', '藍', '綠', '黃'];
  updateScene({ board: [start, ...Array.from({ length: CELLS - 1 }, () => [])] }, { instant: true });
  S.placed = false;

  const resize = () => {
    const w = container.clientWidth || 800, h = container.clientHeight || 500;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); fitRadius();
  };
  S.ro = new ResizeObserver(resize); S.ro.observe(container); resize();
  bindControls(renderer.domElement);
  setView('overview');
  S.cam.target.copy(viewTarget());
  tick();
  return true;
}

export function disposeScene() {
  if (!S) return;
  cancelAnimationFrame(S.raf); S.ro && S.ro.disconnect();
  S.scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) [].concat(o.material).forEach((m) => { m.map && m.map.dispose(); m.dispose(); }); });
  S.renderer.dispose(); S.renderer.domElement.remove(); S = null;
}

export const sceneReady = () => !!S;
if (typeof window !== 'undefined') window.CamelScene = { initScene, updateScene, setView, disposeScene, _debug: () => S };
