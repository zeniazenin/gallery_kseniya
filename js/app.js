// ---------------------------------------------------------------------------
// Kseniya Galper — Paintings
// A sequence of 3D rooms, one painting each. The screen is treated as a
// window: the viewer's head position (camera, cursor or tilt) drives an
// off-axis projection so the room shifts the way a real room would.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { ARTIST, WORKS } from './gallery-data.js?v=2';
import { FaceTracker, PointerTracker, TiltTracker } from './tracking.js?v=2';

// ---- Constants ------------------------------------------------------------
const HFOV = 70;                                   // horizontal FOV the room pictures were "taken" with
const S = 2 * Math.tan((HFOV / 2) * Math.PI / 180); // picture width at unit distance
const CAM_Z = 1;                                   // the picture's camera sits here; the window plane is z = 0
const FRONT_Z = 0.35;                              // how far the walls continue towards the viewer
const NEAR = 0.05, FAR = 60;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// ---- Renderer / scene -----------------------------------------------------
const canvas = $('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
const MAX_ANISO = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(50, 1, NEAR, FAR);
camera.matrixAutoUpdate = true;
scene.add(camera);

const loader = new THREE.TextureLoader();
function loadTexture(url) {
  return new Promise((resolve, reject) => {
    loader.load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = MAX_ANISO;
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      resolve(t);
    }, undefined, reject);
  });
}

// ---- Projective room material --------------------------------------------
// Every wall samples the same flat picture, re-projected from the point the
// picture was taken. From that point you see the picture exactly; from
// anywhere else, the geometry gives real parallax.
const roomVert = /* glsl */`
  varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const roomFrag = /* glsl */`
  uniform sampler2D map;
  uniform vec2 uVp;      // vanishing point (x from left, y from top)
  uniform vec2 uS;       // picture width/height at unit distance
  uniform float uCamZ;
  uniform float uDim;
  varying vec3 vW;
  void main() {
    float d = max(uCamZ - vW.z, 1e-4);
    vec2 uv = vec2(uVp.x + vW.x / (uS.x * d), 1.0 - (uVp.y - vW.y / (uS.y * d)));
    vec4 c = texture2D(map, clamp(uv, 0.0, 1.0));
    // fade the stretched regions beyond the picture's edge to black
    float m = smoothstep(-0.06, 0.0, uv.x) * (1.0 - smoothstep(1.0, 1.06, uv.x))
            * smoothstep(-0.06, 0.0, uv.y) * (1.0 - smoothstep(1.0, 1.06, uv.y));
    gl_FragColor = vec4(c.rgb * m * uDim, 1.0);
    #include <colorspace_fragment>
  }`;

// Soft contact shadow: a radial falloff computed in the shader (no texture needed).
const shadowMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  uniforms: { uStrength: { value: 0.5 } },
  vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform float uStrength; varying vec2 vUv;
    void main(){
      vec2 d = abs(vUv - 0.5) * 2.0;
      float a = (1.0 - smoothstep(0.75, 1.0, max(d.x, d.y))) * uStrength;
      gl_FragColor = vec4(0.0, 0.0, 0.0, a);
    }`,
});

// ---- Room -----------------------------------------------------------------
class Room {
  constructor(work, index) {
    this.work = work; this.index = index;
    this.group = new THREE.Group(); this.group.visible = false;
    scene.add(this.group);
    this.ready = null;
    this.dim = { value: 1 };
  }

  load() {
    if (!this.ready) this.ready = this._load().catch(error => { this.ready = null; throw error; });
    return this.ready;
  }

  async _load() {
    const [roomTex, paintTex] = await Promise.all([loadTexture(this.work.room.image), loadTexture(this.work.image)]);
    this.roomTex = roomTex; this.paintTex = paintTex;
    this._build();
  }

  _build() {
    const { vp, wall } = this.work.room;
    const [vx, vy] = vp; const [l, t, r, b] = wall;
    const img = this.roomTex.image;
    const aspect = img.width / img.height;
    const Sx = S, Sy = S / aspect;
    this.Sx = Sx; this.Sy = Sy; this.vx = vx; this.vy = vy;

    // Depth: the smallest room that still fills the picture at the window plane.
    const K = Math.max(vx / (vx - l), (1 - vx) / (r - vx), vy / (vy - t), (1 - vy) / (b - vy)) * CAM_Z;
    const D = K - CAM_Z;
    const xl = (l - vx) * Sx * K, xr = (r - vx) * Sx * K;
    const yt = (vy - t) * Sy * K, yb = -(b - vy) * Sy * K;
    const zBack = -D, zFront = FRONT_Z;
    this.bounds = { xl, xr, yb, yt, zBack, zFront, D };

    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: this.roomTex }, uVp: { value: new THREE.Vector2(vx, vy) }, uS: { value: new THREE.Vector2(Sx, Sy) }, uCamZ: { value: CAM_Z }, uDim: this.dim },
      vertexShader: roomVert, fragmentShader: roomFrag, side: THREE.DoubleSide,
    });
    const W = xr - xl, H = yt - yb, L = zFront - zBack;
    const cx = (xl + xr) / 2, cy = (yb + yt) / 2, cz = (zBack + zFront) / 2;
    const add = (geo, pos, rot) => { const m = new THREE.Mesh(geo, mat); m.position.set(...pos); if (rot) m.rotation.set(...rot); this.group.add(m); };
    add(new THREE.PlaneGeometry(W, H), [cx, cy, zBack]);                              // back wall
    add(new THREE.PlaneGeometry(W, L), [cx, yb, cz], [-Math.PI / 2, 0, 0]);           // floor
    add(new THREE.PlaneGeometry(W, L), [cx, yt, cz], [Math.PI / 2, 0, 0]);            // ceiling
    add(new THREE.PlaneGeometry(L, H), [xl, cy, cz], [0, Math.PI / 2, 0]);            // left wall
    add(new THREE.PlaneGeometry(L, H), [xr, cy, cz], [0, -Math.PI / 2, 0]);           // right wall

    this.buildHang(window.innerWidth / window.innerHeight);
  }

  // Each work has its own mounting and depth. Fit it to narrow portrait windows.
  buildHang(viewAspect) {
    if (this.hang) { this.group.remove(this.hang); this.hang.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material !== shadowMat) o.material.dispose(); }); }
    const hang = new THREE.Group(); this.hang = hang; this.group.add(hang);
    const { xl, xr, yb, yt, D } = this.bounds;
    const Sx = this.Sx, Sy = this.Sy, vx = this.vx, vy = this.vy;
    const W = xr - xl, H = yt - yb;
    const win = this.windowRect(viewAspect);

    const pimg = this.paintTex.image; const pa = pimg.width / pimg.height;
    const display = this.work.display || { type: 'wall', scale: 1 };
    const suspended = display.type === 'suspended';
    const zp = suspended ? -D * display.depth : -D + 0.035;
    const dist = CAM_Z - zp;
    let long = 0.52 * Sy * dist * display.scale;
    let pw = pa < 1 ? long * pa : long, ph = pa < 1 ? long : long / pa;
    const fit = Math.min(1, (0.62 * W) / pw, (0.72 * H) / ph, (0.74 * win.w * dist / CAM_Z) / pw, (0.58 * win.h * dist / CAM_Z) / ph);
    pw *= fit; ph *= fit; long *= fit;
    // Centre within the actual wall, leaving breathing room above and below.
    const xw = (0.5 - vx) * Sx * CAM_Z, yw = (vy - 0.5) * Sy * CAM_Z;
    const px = clamp(xw * dist / CAM_Z, xl + pw / 2 + W * 0.08, xr - pw / 2 - W * 0.08);
    const py = clamp(yw * dist / CAM_Z, yb + ph / 2 + H * 0.12, yt - ph / 2 - H * 0.12);
    this.painting = { x: px, y: py, z: zp, w: pw, h: ph };

    const paint = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), new THREE.MeshBasicMaterial({ map: this.paintTex }));
    paint.position.set(px, py, zp);
    hang.add(paint);

    const edge = 0.009 * long;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(pw + edge * 2, ph + edge * 2, 0.024), new THREE.MeshBasicMaterial({ color: 0x25211e }));
    frame.position.set(px, py, zp - 0.014);
    hang.add(frame);

    if (suspended) {
      // Two fine steel cables and a finished reverse make a tangible suspended object.
      const rail = new THREE.Mesh(new THREE.BoxGeometry(W, 0.014, 0.024), new THREE.MeshBasicMaterial({ color: 0x504d47 }));
      rail.position.set((xl + xr) / 2, yt - 0.007, zp - 0.014);
      hang.add(rail);
      const top = py + ph / 2 + edge;
      const wireH = Math.max(yt - top, 0.01);
      for (const sx of [-1, 1]) {
        const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.0012, 0.0012, wireH, 6), new THREE.MeshBasicMaterial({ color: 0x706961 }));
        wire.position.set(px + sx * pw * 0.38, top + wireH / 2, zp - 0.014);
        hang.add(wire);
      }
      const sh = new THREE.Mesh(new THREE.PlaneGeometry(pw * 1.25, 0.32), shadowMat);
      sh.rotation.x = -Math.PI / 2;
      sh.position.set(px, yb + 0.004, zp - 0.12);
      hang.add(sh);
    } else {
      const sh = new THREE.Mesh(new THREE.PlaneGeometry(pw + 0.10, ph + 0.10), shadowMat);
      sh.position.set(px + 0.012, py - 0.018, -D + 0.003);
      hang.add(sh);
    }
  }

  // Window rectangle at z = 0: the picture's frame, cover-fitted to the viewport.
  windowRect(viewAspect) {
    const fw = this.Sx * CAM_Z, fh = this.Sy * CAM_Z;
    let ww, wh;
    if (viewAspect >= fw / fh) { ww = fw; wh = fw / viewAspect; } else { wh = fh; ww = fh * viewAspect; }
    const cx = (0.5 - this.vx) * this.Sx * CAM_Z, cy = (this.vy - 0.5) * this.Sy * CAM_Z;
    return { l: cx - ww / 2, r: cx + ww / 2, b: cy - wh / 2, t: cy + wh / 2, w: ww, h: wh };
  }
}

const rooms = WORKS.map((w, i) => new Room(w, i));

// ---- Trackers -------------------------------------------------------------
const video = $('cam');
const statusBtn = $('status'), statusText = statusBtn.querySelector('.status-text');
let face = null, pointer = new PointerTracker(), tilt = null;
let mode = 'pointer';     // 'face' | 'pointer' | 'tilt'
let cameraStarting = false;
let cameraRequest = 0;

function setStatus(kind, label) {
  statusBtn.classList.toggle('on', kind === 'on');
  statusBtn.classList.toggle('busy', kind === 'busy');
  statusText.textContent = label;
}

async function startFace() {
  if (cameraStarting || face?.running) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Camera API unavailable (needs HTTPS or localhost).');
  cameraStarting = true;
  const request = ++cameraRequest;
  tilt?.stop(); tilt = null;
  face = new FaceTracker({ video, onStatus: (s) => {
    if (s === 'starting') setStatus('busy', 'Starting camera');
    if (s === 'tracking') setStatus('on', 'Head tracking');
    if (s === 'calibrating') { setStatus('busy', 'Hold still'); hint('Look straight ahead · hold still to center', 6000); }
    if (s === 'searching') setStatus('busy', 'Find your face');
    if (s === 'off') setStatus('off', 'Cursor');
  } });
  const tracker = face;
  try { await tracker.start(); if (tracker === face && tracker.running) mode = 'face'; }
  catch (error) { if (request !== cameraRequest) return; if (face === tracker) stopFace(); throw error; }
  finally { if (request === cameraRequest) cameraStarting = false; }
}
function stopFace() { cameraRequest++; cameraStarting = false; if (face) { face.stop(); face = null; } mode = 'pointer'; setStatus('off', 'Cursor'); }

async function startTilt() {
  tilt = new TiltTracker();
  const ok = await tilt.start();
  if (ok) { mode = 'tilt'; setStatus('on', 'Tilt'); }
  else tilt = null;
  return ok;
}

pointer.start();
const isTouch = matchMedia('(hover: none) and (pointer: coarse)').matches;

// ---- Viewer state ---------------------------------------------------------
const eye = new THREE.Vector3(0, 0, CAM_Z);
const eyeTarget = new THREE.Vector3(0, 0, CAM_Z);
let current = -1, switching = false;

function currentPose(dt) {
  if (mode === 'face' && face) {
    if (face.pose.ok && performance.now() - face.lastSeen > 900) { face.pose.ok = false; face._status('searching'); }
    return face.pose.ok ? face.pose : null;
  }
  if (mode === 'tilt' && tilt && tilt.pose.ok) return tilt.pose;
  pointer.update(dt);
  return pointer.pose;
}

// ---- UI -------------------------------------------------------------------
const ui = { idx: $('idx'), total: $('total'), title: $('title'), meta: $('meta'), dots: $('dots'), hint: $('hint'), veil: $('veil') };
ui.total.textContent = String(WORKS.length).padStart(2, '0');
WORKS.forEach((w, i) => { const li = document.createElement('li'); const button = document.createElement('button'); button.type = 'button'; button.setAttribute('aria-label', `Room ${i + 1}: ${w.title}`); button.addEventListener('click', () => goTo(i)); li.appendChild(button); ui.dots.appendChild(li); });

function setCaption(i) {
  const w = WORKS[i];
  ui.idx.textContent = String(i + 1).padStart(2, '0');
  ui.title.textContent = w.title;
  ui.meta.textContent = [w.medium, w.size, w.year].filter(Boolean).join(' · ');
  [...ui.dots.children].forEach((li, k) => { li.classList.toggle('on', k === i); li.firstChild.setAttribute('aria-current', k === i ? 'true' : 'false'); });
  document.title = `${w.title} — ${ARTIST.name}`;
  if (history.replaceState) history.replaceState(null, '', `#${i + 1}`);
}

let hintTimer = 0;
function hint(text, ms = 4200) {
  ui.hint.textContent = text; ui.hint.classList.add('show');
  clearTimeout(hintTimer); hintTimer = setTimeout(() => ui.hint.classList.remove('show'), ms);
}

// ---- Navigation -----------------------------------------------------------
async function show(i) {
  const room = rooms[i];
  await room.load();
  rooms.forEach((r, k) => { r.group.visible = k === i; });
  current = i;
  setCaption(i);
  // warm up the neighbours, then everything else
  const order = [i + 1, i - 1, ...rooms.map((_, k) => k)].filter((k) => k >= 0 && k < rooms.length && k !== i);
  (async () => { for (const k of order) { try { await rooms[k].load(); } catch (e) { console.warn('room failed', k, e); } } })();
}

async function goTo(i) {
  i = (i + rooms.length) % rooms.length;
  if (switching || i === current) return;
  switching = true;
  document.body.classList.add('switching');
  const fade = (from, to) => new Promise(resolve => {
    const start = performance.now(), duration = reducedMotion.matches ? 0 : 340;
    const tick = now => {
      const p = duration ? clamp((now - start) / duration, 0, 1) : 1;
      ui.veil.style.opacity = String(from + (to - from) * easeInOut(p));
      if (p < 1) requestAnimationFrame(tick); else resolve();
    };
    requestAnimationFrame(tick);
  });
  try {
    // Keep the current room visible while fetching; never reveal an unfinished room.
    await rooms[i].load();
    await fade(0, 1);
    await show(i);
    await fade(1, 0);
  } catch (error) {
    console.warn('Room could not load', error);
    hint('This room could not load. Please try again.');
  } finally {
    ui.veil.style.opacity = '0';
    document.body.classList.remove('switching');
    switching = false;
  }
}

$('btn-next').addEventListener('click', () => goTo(current + 1));
$('btn-prev').addEventListener('click', () => goTo(current - 1));
$('wordmark').addEventListener('click', (e) => { e.preventDefault(); goTo(0); });

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'Escape') { closeAbout(); return; }
  if (!document.body.classList.contains('ready') || !$('about').hidden) return;
  if (e.key === ' ' && e.target.closest('button, a')) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); goTo(current + 1); }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); goTo(current - 1); }
  else if (e.key === 'Home') goTo(0);
  else if (e.key === 'End') goTo(rooms.length - 1);
  else if (e.key === 'Escape') closeAbout();
  else if (e.key.toLowerCase() === 'c') toggleCamera();
  else if (e.key.toLowerCase() === 'r') recenter();
});

let wheelLock = 0;
window.addEventListener('wheel', (e) => {
  if (!document.body.classList.contains('ready') || !$('about').hidden) return;
  const now = performance.now();
  if (Math.abs(e.deltaY) < 8 || now - wheelLock < 1000) return;
  wheelLock = now;
  goTo(current + (e.deltaY > 0 ? 1 : -1));
}, { passive: true });

let touchStart = null;
window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') touchStart = { x: e.clientX, y: e.clientY, t: performance.now() }; }, { passive: true });
window.addEventListener('pointerup', (e) => {
  if (!touchStart || e.pointerType !== 'touch') return;
  const dx = e.clientX - touchStart.x, dy = e.clientY - touchStart.y, dt = performance.now() - touchStart.t;
  touchStart = null;
  if (!document.body.classList.contains('ready') || !$('about').hidden) return;
  if (dt < 700 && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.3) goTo(current + (dx < 0 ? 1 : -1));
}, { passive: true });

// ---- About ----------------------------------------------------------------
const about = $('about');
$('about-text').innerHTML = ARTIST.statement.map((p) => `<p>${p}</p>`).join('');
function openAbout() { about.hidden = false; requestAnimationFrame(() => about.classList.remove('hide')); }
function closeAbout() { if (about.hidden) return; about.classList.add('hide'); setTimeout(() => { about.hidden = true; }, 900); }
$('btn-about').addEventListener('click', openAbout);
$('btn-close-about').addEventListener('click', closeAbout);
about.classList.add('hide');

// ---- Camera toggle --------------------------------------------------------
async function toggleCamera() {
  if (cameraStarting) { stopFace(); hint('Camera start canceled · move your cursor'); return; }
  if (mode === 'face') { stopFace(); hint(isTouch ? 'Tilt your phone' : 'Move your cursor'); return; }
  try { await startFace(); }
  catch (e) { console.warn(e); setStatus('off', 'Cursor'); hint('Camera unavailable — using cursor'); }
}
statusBtn.addEventListener('click', toggleCamera);
function recenter() { face?.recenter(); tilt?.recenter(); hint('Look straight ahead · hold still to center'); }
$('recenter').addEventListener('click', recenter);
window.addEventListener('pagehide', () => { stopFace(); tilt?.stop(); });

// ---- Landing --------------------------------------------------------------
const landing = $('landing');
function enter() {
  landing.classList.add('hide');
  setTimeout(() => { landing.hidden = true; }, 950);
  document.body.classList.add('ready');
}
$('enter-cam').addEventListener('click', async (e) => {
  const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Starting camera…';
  try {
    await startFace();
    if (face?.running) enter();
  } catch (err) {
    console.warn(err);
    btn.disabled = false; btn.textContent = 'Enter with camera';
    $('landing-fine').textContent = /denied|NotAllowed/i.test(String(err)) ? 'Camera access was declined — you can enter without it.' : 'Camera could not start here — try HTTPS, or enter without it.';
  }
});
$('enter-nocam').addEventListener('click', async () => {
  stopFace();
  if (isTouch && TiltTracker.available()) { const ok = await startTilt(); enter(); hint(ok ? 'Tilt your phone' : 'Drag to look around'); }
  else { enter(); hint('Move your cursor · C turns the camera on'); }
});

// ---- Render loop ----------------------------------------------------------
let lastT = performance.now();
let resizeTimer = 0, lastAspect = 0;
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const a = w / h;
    if (Math.abs(a - lastAspect) < 0.02) return;
    lastAspect = a;
    rooms.forEach((r) => { if (r.bounds) r.buildHang(a); });
  }, 150);
}
window.addEventListener('resize', resize); resize();

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - lastT) / 1000, 0.05); lastT = now;
  const room = rooms[current];
  if (!room || !room.bounds) { renderer.render(scene, camera); return; }

  const aspect = window.innerWidth / window.innerHeight;
  const win = room.windowRect(aspect);

  // Where the viewer is, in room units (half a window width per unit of pose)
  const pose = currentPose(dt);
  const strength = reducedMotion.matches ? 0.35 : 1;
  if (pose) {
    // Keep head motion independent of portrait cropping; constrain photographic reprojection.
    eyeTarget.set(clamp(pose.x * 0.5 * room.Sx * strength, -0.23, 0.23), clamp(pose.y * 0.5 * room.Sy * strength, -0.12, 0.12), CAM_Z * (1 + (pose.z - 1) * strength));
  } else {
    eyeTarget.set(0, 0, CAM_Z);
  }
  const k = 1 - Math.exp(-dt * (mode === 'face' ? 14 : 9));
  eye.lerp(eyeTarget, k);

  const ez = Math.max(eye.z, 0.12);
  camera.position.set(eye.x, eye.y, ez);
  camera.rotation.set(0, 0, 0);
  camera.updateMatrixWorld();

  // Off-axis frustum through the window at z = 0
  const s = NEAR / ez;
  camera.projectionMatrix.makePerspective((win.l - eye.x) * s, (win.r - eye.x) * s, (win.t - eye.y) * s, (win.b - eye.y) * s, NEAR, FAR);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

  renderer.render(scene, camera);
}

// ---- Boot -----------------------------------------------------------------
(async () => {
  const start = clamp((parseInt(location.hash.slice(1), 10) || 1) - 1, 0, rooms.length - 1);
  try { await show(start); } catch (e) { console.error(e); hint('Could not load the rooms. Please reload.', 15000); }
  requestAnimationFrame(frame);
})();

// Debug handle
window.__gallery = { rooms, goTo, camera, get eye() { return eye; }, get mode() { return mode; }, get face() { return face; } };
