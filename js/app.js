// ---------------------------------------------------------------------------
// Kseniya Galper — Paintings
// Eight volumetric 3D Gaussian Splat rooms (SparkJS), one lit 3D painting
// each. The screen behaves like a physical window at z = 0: MediaPipe
// FaceLandmarker 3D eye-position tracking (or cursor/tilt fallback) drives a
// physically scaled off-axis perspective frustum.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import { ARTIST, WORKS } from './gallery-data.js?v=7';
import { FaceTracker, PointerTracker, TiltTracker } from './tracking.js?v=7';

// ---- Constants ------------------------------------------------------------
// Canonical room coordinate frame behind the z = 0 glass plane.
// Individual monitors, resized browser windows, ultrawides, and portrait or
// landscape phones dynamically cut an appropriately proportioned glass window
// into z = 0 with guaranteed splat-cone margins for off-axis parallax.
const REF_OVERSCAN = 1.72;
const NEAR = 0.04;
const FAR = 80;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const coarsePointer = matchMedia('(hover: none) and (pointer: coarse)');

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function viewportSize() {
  const vv = window.visualViewport;
  return {
    w: Math.max(1, Math.round(vv ? vv.width : window.innerWidth)),
    h: Math.max(1, Math.round(vv ? vv.height : window.innerHeight)),
  };
}

function isMobileViewport(w, h) {
  return coarsePointer.matches || Math.min(w, h) < 520;
}

// Cap total backing-store pixels so 3x DPR phones and 5K displays stay crisp AND smooth.
function adaptivePixelRatio(w, h) {
  const raw = window.devicePixelRatio || 1;
  const mobile = isMobileViewport(w, h);
  const maxDpr = mobile ? 2 : 2;
  const maxPixels = mobile ? 2_200_000 : 4_200_000;
  const capped = Math.min(raw, maxDpr);
  const budgetDpr = Math.sqrt(maxPixels / Math.max(w * h, 1));
  return clamp(Math.min(capped, budgetDpr), 1, maxDpr);
}

// ---- Renderer / scene / Spark ---------------------------------------------
const canvas = $('stage');
const initVp = viewportSize();
const isMobile = isMobileViewport(initVp.w, initVp.h);
const MAX_ACTIVE_SPLATS = isMobile ? 1 : 3;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(adaptivePixelRatio(initVp.w, initVp.h));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
const MAX_ANISO = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);

const camera = new THREE.PerspectiveCamera(45, 1, NEAR, FAR);
camera.matrixAutoUpdate = true;
scene.add(camera);

const spark = new SparkRenderer({
  renderer,
  maxStdDev: isMobile ? Math.sqrt(6) : Math.sqrt(8),
});
scene.add(spark);

// Per-room directional + hemisphere + fill lights illuminate the 3D paintings & frames
// so each artwork reacts physically to its room's daylight direction and palette.
const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
scene.add(keyLight);
const hemiLight = new THREE.HemisphereLight(0xdde3e8, 0x77726a, 0.95);
scene.add(hemiLight);
const fillLight = new THREE.DirectionalLight(0xffffff, 0.35);
fillLight.position.set(0, 0.4, 2.5);
scene.add(fillLight);

// ---- Textures & procedural subtle linen/panel bump ------------------------
const loader = new THREE.TextureLoader();
function loadTexture(url) {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = MAX_ANISO;
        t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        resolve(t);
      },
      undefined,
      reject
    );
  });
}

// Fine woven / brushed surface micro-texture for subtle specular break-up on oil-on-wood
function makeSurfaceBump() {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const weave = (Math.sin(x * 0.9) * 0.5 + 0.5) * 0.35 + (Math.sin(y * 0.45) * 0.5 + 0.5) * 0.25;
      const grain = rand() * 0.4;
      const v = Math.round((weave + grain) * 255);
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.needsUpdate = true;
  return tex;
}
const surfaceBump = makeSurfaceBump();

// Soft wall / floor contact shadow that blends cleanly on top of the splat backdrop
// while depth-testing behind the opaque 3D painting mesh.
function makeShadowMaterial(strength = 0.42, softness = 0.58) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    uniforms: {
      uStrength: { value: strength },
      uSoftness: { value: softness },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uStrength;
      uniform float uSoftness;
      varying vec2 vUv;
      void main() {
        vec2 p = abs(vUv - 0.5) * 2.0;
        float r = length(max(p - (1.0 - uSoftness), 0.0)) / max(uSoftness, 1e-4);
        float a = (1.0 - smoothstep(0.0, 1.0, r)) * uStrength;
        gl_FragColor = vec4(0.0, 0.0, 0.0, a);
      }`,
  });
}

// Lightweight binary prefetch cache for .spz files so switching rooms feels instant
const spzBytesCache = new Map();
function fetchSpzBytes(url) {
  if (!spzBytesCache.has(url)) {
    spzBytesCache.set(
      url,
      fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
          return res.arrayBuffer();
        })
        .then((buf) => new Uint8Array(buf))
        .catch((err) => {
          spzBytesCache.delete(url);
          throw err;
        })
    );
  }
  return spzBytesCache.get(url);
}

// ---- Room -----------------------------------------------------------------
const activeSplatLRU = [];

class Room {
  constructor(work, index) {
    this.work = work;
    this.index = index;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    this.ready = null;
    this.splat = null;
    this.paintTex = null;
    this.hang = null;

    const r = work.room;
    this.fNorm = r.fNorm;
    this.imgAspect = (r.width || 1376) / (r.height || 768);
    // Canonical room anchor behind the z = 0 glass plane (stable across resizes)
    this.refEyeDist = r.fNorm * REF_OVERSCAN;
    this.coneHalfW = 0.5 * REF_OVERSCAN;
    this.coneHalfH = this.coneHalfW / this.imgAspect;
    // Scale so the room's visible foreground surfaces (nearZ) land cleanly at z = 0
    this.splatScale = this.refEyeDist / Math.abs(r.nearZ);
    this.bounds = this._computeBounds(r);
  }

  _computeBounds(r) {
    const s = this.splatScale;
    const z0 = this.refEyeDist;
    return {
      xl: r.wallBox.xLeft * s,
      xr: r.wallBox.xRight * s,
      yb: r.wallBox.yBottom * s,
      yt: r.wallBox.yTop * s,
      floorY: r.floorY * s,
      ceilingY: r.ceilingY * s,
      zBack: z0 + r.backWallZ * s,
    };
  }

  // Adaptive screen-glass rectangle at z = 0 and neutral viewing distance d0 for
  // any monitor, resized browser window, ultrawide, tablet, or portrait/landscape phone.
  // Enforces safe peripheral splat-cone margins on both axes so parallax never hits black edges.
  viewportWindow(cssW, cssH) {
    const aspect = cssW / Math.max(cssH, 1);
    const shortSide = Math.min(cssW, cssH);
    const isPhone = coarsePointer.matches && shortSide < 520;
    const isPortrait = aspect < 0.95;

    let w, h, d0;
    if (aspect >= this.imgAspect) {
      // Widescreen 16:9 / 21:9 / 32:9 monitors & landscape phones
      const sizeBias = isPhone ? 0.96 : clamp(0.92 + (cssW - 1200) / 14000, 0.88, 1.06);
      w = 1.0 * sizeBias;
      h = w / aspect;
      d0 = isPhone
        ? this.refEyeDist * 0.88
        : this.refEyeDist * clamp(1.04 - (cssW - 1280) / 16000, 0.93, 1.08);
    } else if (isPortrait) {
      // Portrait phone or tablet: fill vertical cone cleanly while reserving margin
      d0 = isPhone ? this.refEyeDist * 0.82 : this.refEyeDist * 0.92;
      const coneSlopeV = this.coneHalfH / this.refEyeDist;
      h = Math.min(this.coneHalfH * 2 * 0.78, coneSlopeV * d0 * 2 * 0.86);
      w = h * aspect;
    } else {
      // 16:10 / 4:3 / square-ish desktop windows & landscape tablets
      const sizeBias = isPhone ? 0.96 : clamp(0.94 + (cssW - 1000) / 12000, 0.9, 1.06);
      h = (1.0 / this.imgAspect) * sizeBias;
      w = h * aspect;
      d0 = this.refEyeDist * clamp(1.03 - (cssW - 1280) / 16000, 0.94, 1.06);
    }

    // Enforce guaranteed peripheral splat-cone margins AND keep the glass bottom
    // strictly above the room's 3D floor plane at z = 0 so tall portrait screens
    // never look beneath the floor at the near clipping plane.
    const coneSlopeH = this.coneHalfW / this.refEyeDist;
    const coneSlopeV = this.coneHalfH / this.refEyeDist;
    const floorCapH = Math.abs(this.bounds.floorY) * 2 * 0.88;
    const safe = Math.min(
      1,
      (this.coneHalfW * 2 * 0.76) / w,
      (this.coneHalfH * 2 * 0.76) / h,
      floorCapH / h,
      (coneSlopeH * d0 * 2 * 0.82) / w,
      (coneSlopeV * d0 * 2 * 0.82) / h
    );
    w *= safe;
    h *= safe;

    // Exact maximum safe eye travel guaranteed inside the splat cone down to zBack
    const mult = 1 + d0 / Math.max(Math.abs(this.bounds.zBack), 0.6);
    const maxX = clamp((this.coneHalfW - w / 2) * mult * 0.88, 0.35, 0.92);
    const maxY = clamp((this.coneHalfH - h / 2) * mult * 0.88, 0.16, 0.72);

    return { l: -w / 2, r: w / 2, b: -h / 2, t: h / 2, w, h, d0, maxX, maxY, isPortrait };
  }

  prefetch() {
    return Promise.all([
      fetchSpzBytes(this.work.room.splat),
      this.paintTex ? Promise.resolve(this.paintTex) : loadTexture(this.work.image).then((t) => (this.paintTex = t)),
    ]);
  }

  load() {
    if (!this.ready) {
      this.ready = this._load().catch((error) => {
        this.ready = null;
        throw error;
      });
    }
    return this.ready;
  }

  async _load() {
    const [spzBytes, paintTex] = await Promise.all([
      fetchSpzBytes(this.work.room.splat),
      this.paintTex ? Promise.resolve(this.paintTex) : loadTexture(this.work.image),
    ]);
    this.paintTex = paintTex;

    if (!this.splat) {
      // Pass a fresh view over the cached bytes; SplatMesh decodes in a WebWorker.
      const splat = new SplatMesh({
        fileBytes: spzBytes.slice(),
        fileName: this.work.room.splat,
      });
      splat.scale.setScalar(this.splatScale);
      splat.position.set(0, 0, this.refEyeDist);
      await splat.initialized;
      this.splat = splat;
      this.group.add(splat);
    }

    if (!this.hang) {
      const vp = viewportSize();
      this.buildHang(vp.w, vp.h);
    }
    this._touchLRU();
  }

  _touchLRU() {
    const idx = activeSplatLRU.indexOf(this);
    if (idx !== -1) activeSplatLRU.splice(idx, 1);
    activeSplatLRU.push(this);
    while (activeSplatLRU.length > MAX_ACTIVE_SPLATS) {
      const oldest = activeSplatLRU.shift();
      if (oldest && oldest.index !== current) oldest.unloadSplat();
    }
  }

  unloadSplat() {
    if (!this.splat) return;
    this.group.remove(this.splat);
    this.splat.dispose();
    this.splat = null;
    this.ready = null;
  }

  // Build the lit 3D painting, wooden stretcher/floater frame, optional steel
  // suspension cables, and soft shadow grounded against the real splat depths.
  buildHang(cssW, cssH) {
    if (!this.paintTex) return;
    if (this.hang) {
      this.group.remove(this.hang);
      this.hang.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material.dispose();
        }
      });
    }

    const hang = new THREE.Group();
    this.hang = hang;
    this.group.add(hang);

    const { xl, xr, yb, yt, floorY, ceilingY, zBack } = this.bounds;
    const W = xr - xl;
    const H = yt - yb;
    const win = this.viewportWindow(cssW, cssH);
    const display = this.work.display || { type: 'wall', scale: 0.9 };
    const suspended = display.type === 'suspended';

    // Wall-mounted sits cleanly proud of the splat wall; suspended hangs forward in mid-room
    const zp = suspended ? Math.min(-0.36, zBack * display.depth) : zBack + 0.055;
    const dist = win.d0 - zp;

    const pimg = this.paintTex.image;
    const pa = pimg.width / pimg.height;
    // Target size balanced against both the real 3D wall and the current device's window aperture
    const winWAtZ = (win.w * dist) / win.d0;
    const winHAtZ = (win.h * dist) / win.d0;
    const widthCap = win.isPortrait ? 0.78 : 0.62;
    const heightCap = win.isPortrait ? 0.54 : 0.58;
    let long = (win.isPortrait ? 0.62 * winWAtZ / Math.min(pa, 1) : 0.56 * winHAtZ) * display.scale;
    let pw = pa < 1 ? long * pa : long;
    let ph = pa < 1 ? long : long / pa;
    const fit = Math.min(
      1,
      (0.64 * W) / pw,
      (0.72 * H) / ph,
      (widthCap * winWAtZ) / pw,
      (heightCap * winHAtZ) / ph
    );
    pw *= fit;
    ph *= fit;
    long *= fit;

    const px = 0;
    // Center near the natural window eye-line (lifted slightly on portrait mobile above bottom caption)
    const eyeLineY = (win.isPortrait ? 0.07 : 0.04) * winHAtZ;
    const wallLow = Math.max(yb, floorY) + ph / 2 + H * 0.10;
    const wallHigh = Math.min(yt, ceilingY) - ph / 2 - H * 0.08;
    const py = wallHigh > wallLow ? clamp(eyeLineY, wallLow, wallHigh) : (wallLow + wallHigh) * 0.5;
    this.painting = { x: px, y: py, z: zp, w: pw, h: ph };

    // Real 3D oil-on-wood panel thickness + dark floater frame with subtle shadow gap
    const panelDepth = 0.022 * (dist / 2.2);
    const frameRim = 0.011 * long;
    const gap = 0.005 * long;
    const frameDepth = panelDepth * 1.45;
    const frameColor = this.work.room.frame?.color ?? 0x25211e;

    const sideMat = new THREE.MeshStandardMaterial({
      color: 0x3b3129,
      roughness: 0.72,
      metalness: 0.04,
      bumpMap: surfaceBump,
      bumpScale: 0.0015,
    });
    const artMat = new THREE.MeshStandardMaterial({
      map: this.paintTex,
      roughness: 0.58,
      metalness: 0.02,
      bumpMap: surfaceBump,
      bumpScale: 0.0012,
    });
    const backMat = new THREE.MeshStandardMaterial({ color: 0x1c1815, roughness: 0.85, metalness: 0.02 });

    // Multi-material box: +x, -x, +y, -y, +z (front painting), -z (finished reverse)
    const panel = new THREE.Mesh(
      new THREE.BoxGeometry(pw, ph, panelDepth),
      [sideMat, sideMat, sideMat, sideMat, artMat, backMat]
    );
    panel.position.set(px, py, zp);
    hang.add(panel);

    // Floater frame recessed slightly behind the front face of the wood panel
    const frameMat = new THREE.MeshStandardMaterial({
      color: frameColor,
      roughness: 0.55,
      metalness: 0.08,
    });
    const fw = pw + (gap + frameRim) * 2;
    const fh = ph + (gap + frameRim) * 2;
    const fz = zp - panelDepth * 0.45;

    const backPlate = new THREE.Mesh(
      new THREE.BoxGeometry(fw - frameRim * 0.4, fh - frameRim * 0.4, panelDepth * 0.5),
      frameMat
    );
    backPlate.position.set(px, py, fz - frameDepth * 0.25);
    hang.add(backPlate);

    const railTop = new THREE.Mesh(new THREE.BoxGeometry(fw, frameRim, frameDepth), frameMat);
    railTop.position.set(px, py + fh / 2 - frameRim / 2, fz);
    const railBot = new THREE.Mesh(new THREE.BoxGeometry(fw, frameRim, frameDepth), frameMat);
    railBot.position.set(px, py - fh / 2 + frameRim / 2, fz);
    const railL = new THREE.Mesh(new THREE.BoxGeometry(frameRim, fh - frameRim * 2, frameDepth), frameMat);
    railL.position.set(px - fw / 2 + frameRim / 2, py, fz);
    const railR = new THREE.Mesh(new THREE.BoxGeometry(frameRim, fh - frameRim * 2, frameDepth), frameMat);
    railR.position.set(px + fw / 2 - frameRim / 2, py, fz);
    hang.add(railTop, railBot, railL, railR);

    if (suspended) {
      const topEdge = py + fh / 2;
      const anchorY = Math.max(ceilingY, yt, topEdge + 0.25);
      const wireH = Math.max(anchorY - topEdge, 0.05);
      const metalMat = new THREE.MeshStandardMaterial({ color: 0x8b867e, metalness: 0.82, roughness: 0.28 });
      const wireR = 0.0014 * (dist / 2.0);
      for (const sx of [-1, 1]) {
        const wire = new THREE.Mesh(new THREE.CylinderGeometry(wireR, wireR, wireH, 8), metalMat);
        wire.position.set(px + sx * pw * 0.36, topEdge + wireH / 2, fz);
        hang.add(wire);
      }
      // Grounded soft shadow on the real 3D splat floor beneath the suspended work
      const sh = new THREE.Mesh(
        new THREE.PlaneGeometry(pw * 1.25, pw * 0.42),
        makeShadowMaterial(0.38, 0.72)
      );
      sh.rotation.x = -Math.PI / 2;
      sh.position.set(px, floorY + 0.015, zp - 0.04);
      sh.renderOrder = 10;
      hang.add(sh);
    } else {
      // Directional offset contact shadow on the back wall matching the room's key light
      const ldir = this.work.room.light?.dir || [-1, 1, 1];
      const offX = -Math.sign(ldir[0] || 1) * 0.014 * (dist / 2.2);
      const offY = -0.016 * (dist / 2.2);
      const sh = new THREE.Mesh(
        new THREE.PlaneGeometry(fw + 0.10 * (dist / 2.2), fh + 0.10 * (dist / 2.2)),
        makeShadowMaterial(0.46, 0.52)
      );
      sh.position.set(px + offX, py + offY, zp - panelDepth * 0.55 - 0.012);
      sh.renderOrder = 10;
      hang.add(sh);
    }
  }
}

const rooms = WORKS.map((w, i) => new Room(w, i));

function applyRoomLight(room) {
  const L = room.work.room.light;
  if (!L) return;
  keyLight.position.set(...L.dir);
  keyLight.color.setHex(L.color);
  keyLight.intensity = L.intensity;
  hemiLight.color.setHex(L.hemiSky);
  hemiLight.groundColor.setHex(L.hemiGround);
  hemiLight.intensity = L.hemiIntensity;
}

// ---- Trackers -------------------------------------------------------------
const video = $('cam');
const statusBtn = $('status');
const statusText = statusBtn.querySelector('.status-text');
let face = null;
const pointer = new PointerTracker();
let tilt = null;
let mode = 'pointer'; // 'face' | 'pointer' | 'tilt'
let cameraStarting = false;
let cameraRequest = 0;

function setStatus(kind, label) {
  statusBtn.classList.toggle('on', kind === 'on');
  statusBtn.classList.toggle('busy', kind === 'busy');
  statusText.textContent = label;
}

async function startFace() {
  if (cameraStarting || face?.running) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Camera API unavailable (needs HTTPS or localhost).');
  }
  cameraStarting = true;
  const request = ++cameraRequest;
  tilt?.stop();
  tilt = null;
  face = new FaceTracker({
    video,
    onStatus: (s) => {
      if (s === 'starting') setStatus('busy', 'Starting camera');
      if (s === 'tracking') setStatus('on', 'Head tracking');
      if (s === 'calibrating') {
        setStatus('busy', 'Hold still');
        hint('Look straight ahead · hold still briefly to center', 5000);
      }
      if (s === 'searching') setStatus('busy', 'Find your face');
      if (s === 'off') setStatus('off', 'Cursor');
    },
  });
  const tracker = face;
  try {
    await tracker.start();
    if (tracker === face && tracker.running) mode = 'face';
  } catch (error) {
    if (request !== cameraRequest) return;
    if (face === tracker) stopFace();
    throw error;
  } finally {
    if (request === cameraRequest) cameraStarting = false;
  }
}

function stopFace() {
  cameraRequest++;
  cameraStarting = false;
  if (face) {
    face.stop();
    face = null;
  }
  mode = 'pointer';
  setStatus('off', 'Cursor');
}

async function startTilt() {
  tilt = new TiltTracker();
  const ok = await tilt.start();
  if (ok) {
    mode = 'tilt';
    setStatus('on', 'Tilt');
  } else {
    tilt = null;
  }
  return ok;
}

pointer.start();
const isTouch = coarsePointer.matches;

// ---- Viewer state ---------------------------------------------------------
const eye = new THREE.Vector3(0, 0, 1);
const eyeTarget = new THREE.Vector3(0, 0, 1);
let eyeInitialized = false;
let current = -1;
let switching = false;

function currentPose(dt) {
  if (mode === 'face' && face) {
    if (face.pose.ok && performance.now() - face.lastSeen > 900) {
      face.pose.ok = false;
      face._status('searching');
    }
    return face.pose.ok ? face.pose : null;
  }
  if (mode === 'tilt' && tilt && tilt.pose.ok) return tilt.pose;
  pointer.update(dt);
  return pointer.pose;
}

// ---- UI -------------------------------------------------------------------
const ui = {
  idx: $('idx'),
  total: $('total'),
  title: $('title'),
  meta: $('meta'),
  dots: $('dots'),
  hint: $('hint'),
  veil: $('veil'),
};
ui.total.textContent = String(WORKS.length).padStart(2, '0');
WORKS.forEach((w, i) => {
  const li = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', `Room ${i + 1}: ${w.title}`);
  button.addEventListener('click', () => goTo(i));
  li.appendChild(button);
  ui.dots.appendChild(li);
});

function setCaption(i) {
  const w = WORKS[i];
  ui.idx.textContent = String(i + 1).padStart(2, '0');
  ui.title.textContent = w.title;
  ui.meta.textContent = [w.medium, w.size, w.year].filter(Boolean).join(' · ');
  [...ui.dots.children].forEach((li, k) => {
    li.classList.toggle('on', k === i);
    li.firstChild.setAttribute('aria-current', k === i ? 'true' : 'false');
  });
  document.title = `${w.title} — ${ARTIST.name}`;
  if (history.replaceState) history.replaceState(null, '', `#${i + 1}`);
}

let hintTimer = 0;
function hint(text, ms = 4200) {
  ui.hint.textContent = text;
  ui.hint.classList.add('show');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => ui.hint.classList.remove('show'), ms);
}

// ---- Navigation -----------------------------------------------------------
async function show(i) {
  const room = rooms[i];
  await room.load();
  rooms.forEach((r, k) => {
    r.group.visible = k === i;
  });
  current = i;
  applyRoomLight(room);
  if (!eyeInitialized) {
    const vp = viewportSize();
    const win = room.viewportWindow(vp.w, vp.h);
    eye.set(0, 0, win.d0);
    eyeTarget.copy(eye);
    eyeInitialized = true;
  }
  spark.setDirty();
  setCaption(i);

  // Prefetch neighbours' compact .spz bytes in the background (without holding GPU VRAM)
  const neighbours = [(i + 1) % rooms.length, (i - 1 + rooms.length) % rooms.length];
  (async () => {
    for (const k of neighbours) {
      if (k === i) continue;
      try {
        await rooms[k].prefetch();
      } catch (e) {
        console.warn('prefetch failed', k, e);
      }
    }
  })();
}

async function goTo(i) {
  i = (i + rooms.length) % rooms.length;
  if (switching || i === current) return;
  switching = true;
  document.body.classList.add('switching');
  const fade = (from, to) =>
    new Promise((resolve) => {
      const start = performance.now();
      const duration = reducedMotion.matches ? 0 : 320;
      const tick = (now) => {
        const p = duration ? clamp((now - start) / duration, 0, 1) : 1;
        ui.veil.style.opacity = String(from + (to - from) * easeInOut(p));
        if (p < 1) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
  try {
    await rooms[i].load();
    await fade(0, 1);
    await show(i);
    // Render one clean frame behind the veil so Spark sorts the new splat before reveal
    renderer.render(scene, camera);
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
$('wordmark').addEventListener('click', (e) => {
  e.preventDefault();
  goTo(0);
});

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'Escape') {
    closeAbout();
    return;
  }
  if (!document.body.classList.contains('ready') || !$('about').hidden) return;
  if (e.key === ' ' && e.target.closest('button, a')) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') {
    e.preventDefault();
    goTo(current + 1);
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
    e.preventDefault();
    goTo(current - 1);
  } else if (e.key === 'Home') {
    goTo(0);
  } else if (e.key === 'End') {
    goTo(rooms.length - 1);
  } else if (e.key.toLowerCase() === 'c') {
    toggleCamera();
  } else if (e.key.toLowerCase() === 'r') {
    recenter();
  } else if (e.key.toLowerCase() === 'm') {
    if (face) {
      const m = face.toggleMirror();
      hint(`Camera mirror: ${m ? 'standard' : 'flipped'}`, 2600);
    }
  }
});

let wheelLock = 0;
window.addEventListener(
  'wheel',
  (e) => {
    if (!document.body.classList.contains('ready') || !$('about').hidden) return;
    const now = performance.now();
    if (Math.abs(e.deltaY) < 8 || now - wheelLock < 1000) return;
    wheelLock = now;
    goTo(current + (e.deltaY > 0 ? 1 : -1));
  },
  { passive: true }
);

let touchStart = null;
window.addEventListener(
  'pointerdown',
  (e) => {
    if (e.pointerType === 'touch') touchStart = { x: e.clientX, y: e.clientY, t: performance.now() };
  },
  { passive: true }
);
window.addEventListener(
  'pointerup',
  (e) => {
    if (!touchStart || e.pointerType !== 'touch') return;
    const dx = e.clientX - touchStart.x;
    const dy = e.clientY - touchStart.y;
    const dt = performance.now() - touchStart.t;
    touchStart = null;
    if (!document.body.classList.contains('ready') || !$('about').hidden) return;
    if (dt < 700 && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      goTo(current + (dx < 0 ? 1 : -1));
    }
  },
  { passive: true }
);

// ---- About ----------------------------------------------------------------
const about = $('about');
$('about-text').innerHTML = ARTIST.statement.map((p) => `<p>${p}</p>`).join('');
function openAbout() {
  about.hidden = false;
  requestAnimationFrame(() => about.classList.remove('hide'));
}
function closeAbout() {
  if (about.hidden) return;
  about.classList.add('hide');
  setTimeout(() => {
    about.hidden = true;
  }, 900);
}
$('btn-about').addEventListener('click', openAbout);
$('btn-close-about').addEventListener('click', closeAbout);
about.classList.add('hide');

// ---- Camera toggle --------------------------------------------------------
async function toggleCamera() {
  if (cameraStarting) {
    stopFace();
    hint('Camera start canceled · move your cursor');
    return;
  }
  if (mode === 'face') {
    stopFace();
    hint(isTouch ? 'Tilt your phone' : 'Move your cursor');
    return;
  }
  try {
    await startFace();
  } catch (e) {
    console.warn(e);
    setStatus('off', 'Cursor');
    hint('Camera unavailable — using cursor');
  }
}
statusBtn.addEventListener('click', toggleCamera);
function recenter() {
  face?.recenter();
  tilt?.recenter();
  hint('Look straight ahead · hold still briefly to center');
}
$('recenter').addEventListener('click', recenter);
window.addEventListener('pagehide', () => {
  stopFace();
  tilt?.stop();
});

// ---- Landing --------------------------------------------------------------
const landing = $('landing');
function enter() {
  landing.classList.add('hide');
  setTimeout(() => {
    landing.hidden = true;
  }, 950);
  document.body.classList.add('ready');
}
$('enter-cam').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = 'Starting camera…';
  try {
    await startFace();
    if (face?.running) enter();
  } catch (err) {
    console.warn(err);
    btn.disabled = false;
    btn.textContent = 'Enter with camera';
    $('landing-fine').textContent = /denied|NotAllowed/i.test(String(err))
      ? 'Camera access was declined — you can enter without it.'
      : 'Camera could not start here — try HTTPS, or enter without it.';
  }
});
$('enter-nocam').addEventListener('click', async () => {
  stopFace();
  if (isTouch && TiltTracker.available()) {
    const ok = await startTilt();
    enter();
    hint(ok ? 'Tilt your phone' : 'Drag to look around');
  } else {
    enter();
    hint('Move your cursor · C turns the camera on');
  }
});

// ---- Render loop ----------------------------------------------------------
let lastT = performance.now();
let resizeTimer = 0;
let lastVpW = 0;
let lastVpH = 0;
let lastDpr = 0;

function resize() {
  const { w, h } = viewportSize();
  const dpr = adaptivePixelRatio(w, h);
  if (Math.abs(dpr - lastDpr) > 0.01) {
    lastDpr = dpr;
    renderer.setPixelRatio(dpr);
  }
  renderer.setSize(w, h, false);
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const aspectChanged = Math.abs(w / h - (lastVpW / Math.max(lastVpH, 1))) > 0.02;
    const sizeChanged = Math.abs(w - lastVpW) > 64 || Math.abs(h - lastVpH) > 64;
    if (!aspectChanged && !sizeChanged) return;
    lastVpW = w;
    lastVpH = h;
    rooms.forEach((r) => {
      if (r.paintTex) r.buildHang(w, h);
    });
  }, 120);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', resize);
window.visualViewport?.addEventListener('resize', resize);
resize();

// Re-check DPR when moving window between standard & HiDPI/4K monitors
let dprMql = null;
function watchDpr() {
  if (dprMql) dprMql.removeEventListener('change', onDprChange);
  dprMql = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  dprMql.addEventListener('change', onDprChange);
}
function onDprChange() {
  resize();
  watchDpr();
}
watchDpr();

// Optional debug eye override for automated/manual inspection
let eyeOverride = null;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - lastT) / 1000, 0.05);
  lastT = now;
  const room = rooms[current];
  if (!room || !room.splat) {
    renderer.render(scene, camera);
    return;
  }

  const vp = viewportSize();
  const win = room.viewportWindow(vp.w, vp.h);
  const d0 = win.d0;

  if (eyeOverride) {
    eye.set(eyeOverride.x, eyeOverride.y, eyeOverride.z ?? d0);
  } else {
    const pose = currentPose(dt);
    const strength = reducedMotion.matches ? 0.35 : 1;
    if (pose) {
      // pose.x, pose.y are ΔX/Z_0 and ΔY/Z_0 -> multiplying by d0 maps physical
      // movement cleanly onto the current device's z = 0 window aperture.
      eyeTarget.set(
        clamp(pose.x * d0 * strength, -win.maxX, win.maxX),
        clamp(pose.y * d0 * strength, -win.maxY, win.maxY),
        clamp(d0 * (1 + (pose.z - 1) * strength), d0 * 0.58, d0 * 1.7)
      );
    } else {
      eyeTarget.set(0, 0, d0);
    }
    // Bridge asynchronous 15–30 Hz webcam updates smoothly onto 60–144 Hz display
    // refresh, keeping Z strictly in phase with X/Y (no delayed after-zoom).
    const k = 1 - Math.exp(-dt * 12);
    eye.lerp(eyeTarget, k);
    if (eye.distanceToSquared(eyeTarget) < 1e-10) eye.copy(eyeTarget);
  }

  const ez = Math.max(eye.z, 0.25);
  camera.position.set(eye.x, eye.y, ez);
  camera.rotation.set(0, 0, 0);
  camera.near = ez;
  camera.far = FAR;
  camera.updateMatrixWorld();

  // Kooima off-axis frustum with near plane locked strictly to the screen glass
  // at z = 0 (near === ez -> scale factor s = near / ez = 1.0). Anything in
  // front of the glass (z > 0) is cleanly clipped and foreground surfaces start
  // flush behind the glass so leaning in/out widens the window rather than
  // resizing a distant flat image.
  camera.projectionMatrix.makePerspective(
    win.l - eye.x,
    win.r - eye.x,
    win.t - eye.y,
    win.b - eye.y,
    ez,
    FAR
  );
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

  renderer.render(scene, camera);
}

// ---- Boot -----------------------------------------------------------------
(async () => {
  const start = clamp((parseInt(location.hash.slice(1), 10) || 1) - 1, 0, rooms.length - 1);
  try {
    await show(start);
  } catch (e) {
    console.error(e);
    hint('Could not load the rooms. Please reload.', 15000);
  }
  requestAnimationFrame(frame);
})();

// Debug handle
window.__gallery = {
  rooms,
  goTo,
  camera,
  spark,
  setEyeOverride(v) {
    eyeOverride = v;
  },
  get eye() {
    return eye;
  },
  get mode() {
    return mode;
  },
  get face() {
    return face;
  },
};
