// ---------------------------------------------------------------------------
// Kseniya Galper — Paintings
// Eight volumetric 3D Gaussian Splat rooms (SparkJS), one lit 3D painting
// each. The screen behaves like a physical window at z = 0: MediaPipe
// FaceLandmarker 3D eye-position tracking (or cursor/tilt fallback) drives a
// physically scaled off-axis perspective frustum.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import { ARTIST, WORKS } from './gallery-data.js?v=12';
import { FaceTracker, PointerTracker, TiltTracker } from './tracking.js?v=12';

// ---- Constants ------------------------------------------------------------
// Canonical room coordinate frame behind the z = 0 glass plane.
// REF_OVERSCAN = 1.38 keeps full room architecture crisp and well-proportioned
// while reserving clean peripheral 3D splats inside ml-sharp's distortion-free
// view-synthesis cone (preventing edge warping/tearing at steep angles).
const REF_OVERSCAN = 1.38;
const NEAR = 0.04;
const FAR = 600;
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

// Lightweight procedural gallery-room PMREM environment so brushed brass, silver,
// titanium, and gilded frame accents catch genuine soft architectural highlights.
function makeStudioEnvMap() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x2e3136);
  const addPanel = (color, pos, scale, rot = [0, 0, 0]) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(scale[0], scale[1]),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
    );
    m.position.set(...pos);
    m.rotation.set(...rot);
    envScene.add(m);
  };
  addPanel(0xfffbf4, [0, 6, 0], [10, 10], [Math.PI / 2, 0, 0]);       // soft bright ceiling
  addPanel(0xfff2dc, [7, 2.2, 2], [6, 5], [0, -Math.PI / 2, 0]);     // warm right window
  addPanel(0xdcebff, [-7, 2.2, 2], [6, 5], [0, Math.PI / 2, 0]);     // cool left window
  addPanel(0xbeb8ae, [0, 1, 7], [10, 6], [0, Math.PI, 0]);           // soft front fill bounce
  addPanel(0x52493f, [0, -5, 0], [12, 12], [-Math.PI / 2, 0, 0]);    // warm floor bounce
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
}
scene.environment = makeStudioEnvMap();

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

// Procedural tileable longitudinal wood grain (runs along U) for bespoke wood frames
function makeWoodGrainTextures() {
  const w = 256, h = 128;
  const albedo = new Uint8Array(w * h * 4);
  const bump = new Uint8Array(w * h * 4);
  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const rowBias = new Float32Array(h);
  for (let y = 0; y < h; y++) rowBias[y] = (rand() - 0.5) * 0.16;

  for (let y = 0; y < h; y++) {
    const ny = y / h;
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      const wave = Math.sin(ny * Math.PI * 16 + Math.sin(nx * Math.PI * 2) * 1.4) * 0.5 + 0.5;
      const fine = Math.sin(ny * Math.PI * 52 + Math.cos(nx * Math.PI * 4) * 0.6) * 0.5 + 0.5;
      const pores = rand() < 0.03 ? -0.18 : (rand() - 0.5) * 0.05;
      const tone = clamp(0.84 + (wave * 0.18 + fine * 0.08 + rowBias[y] + pores), 0.55, 1.0);
      const bVal = clamp(0.5 + (wave - 0.5) * 0.45 + (fine - 0.5) * 0.25 + pores, 0, 1);
      const i = (y * w + x) * 4;
      const c = Math.round(tone * 255);
      const b = Math.round(bVal * 255);
      albedo[i] = albedo[i + 1] = albedo[i + 2] = c;
      albedo[i + 3] = 255;
      bump[i] = bump[i + 1] = bump[i + 2] = b;
      bump[i + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(albedo, w, h, THREE.RGBAFormat);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;

  const bumpMap = new THREE.DataTexture(bump, w, h, THREE.RGBAFormat);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.needsUpdate = true;
  return { map, bumpMap };
}
const woodTex = makeWoodGrainTextures();

// Procedural fine directional brushed-metal texture (runs along U)
function makeBrushedMetalBump() {
  const w = 256, h = 64;
  const data = new Uint8Array(w * h * 4);
  let seed = 8821;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < h; y++) {
    const streak = rand() * 0.55 + 0.22;
    for (let x = 0; x < w; x++) {
      const v = clamp(streak + (rand() - 0.5) * 0.14 + Math.sin((x / w) * Math.PI * 4) * 0.04, 0, 1);
      const c = Math.round(v * 255);
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = c;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}
const metalBump = makeBrushedMetalBump();

// Build a true 45-degree mitered 3D rectangular frame tier with optional beveled
// front face (zInnerFront can differ from zOuterFront) and grain-aligned UVs
// running lengthwise along every rail (horizontal top/bottom, vertical left/right).
function makeMiteredRingGeometry(outerW, outerH, innerW, innerH, zBack, zOuterFront, zInnerFront = zOuterFront) {
  const ow = outerW / 2, oh = outerH / 2;
  const iw = innerW / 2, ih = innerH / 2;
  const pos = [];
  const uvs = [];
  const uvScale = 2.6 / Math.max(outerW, outerH, 0.1);

  const pushQuad = (a, b, c, d, uLen, vLen) => {
    // Two CCW triangles: (a, b, c) and (a, c, d)
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    uvs.push(0, 0, uLen, 0, uLen, vLen, 0, 0, uLen, vLen, 0, vLen);
  };

  // Corners: 0=BL, 1=BR, 2=TR, 3=TL
  const of = [
    [-ow, -oh, zOuterFront],
    [+ow, -oh, zOuterFront],
    [+ow, +oh, zOuterFront],
    [-ow, +oh, zOuterFront],
  ];
  const ob = [
    [-ow, -oh, zBack],
    [+ow, -oh, zBack],
    [+ow, +oh, zBack],
    [-ow, +oh, zBack],
  ];
  const inf = [
    [-iw, -ih, zInnerFront],
    [+iw, -ih, zInnerFront],
    [+iw, +ih, zInnerFront],
    [-iw, +ih, zInnerFront],
  ];
  const inb = [
    [-iw, -ih, zBack],
    [+iw, -ih, zBack],
    [+iw, +ih, zBack],
    [-iw, +ih, zBack],
  ];

  const faceW = (ow - iw) * uvScale;
  const faceH = (oh - ih) * uvScale;
  const depthU = Math.abs(zOuterFront - zBack) * uvScale;
  const lenH = outerW * uvScale;
  const lenV = outerH * uvScale;

  // Front mitered trapezoids (CCW facing +Z)
  pushQuad(of[0], of[1], inf[1], inf[0], lenH, faceH); // bottom rail
  pushQuad(of[1], of[2], inf[2], inf[1], lenV, faceW); // right rail
  pushQuad(of[2], of[3], inf[3], inf[2], lenH, faceH); // top rail
  pushQuad(of[3], of[0], inf[0], inf[3], lenV, faceW); // left rail

  // Outer perimeter faces (CCW facing outward)
  pushQuad(ob[0], ob[1], of[1], of[0], lenH, depthU); // bottom outer
  pushQuad(ob[1], ob[2], of[2], of[1], lenV, depthU); // right outer
  pushQuad(ob[2], ob[3], of[3], of[2], lenH, depthU); // top outer
  pushQuad(ob[3], ob[0], of[0], of[3], lenV, depthU); // left outer

  // Inner rabbet/cove faces (CCW facing inward toward painting)
  pushQuad(inf[0], inf[1], inb[1], inb[0], lenH, depthU); // bottom inner
  pushQuad(inf[1], inf[2], inb[2], inb[1], lenV, depthU); // right inner
  pushQuad(inf[2], inf[3], inb[3], inb[2], lenH, depthU); // top inner
  pushQuad(inf[3], inf[0], inb[0], inb[3], lenV, depthU); // left inner

  // Back faces (CCW facing -Z)
  pushQuad(inb[0], inb[1], ob[1], ob[0], lenH, faceH);
  pushQuad(inb[1], inb[2], ob[2], ob[1], lenV, faceW);
  pushQuad(inb[2], inb[3], ob[3], ob[2], lenH, faceH);
  pushQuad(inb[3], inb[0], ob[0], ob[3], lenV, faceW);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function makeFrameMaterial(color, kind = 'wood', roughness, metalness) {
  if (kind === 'wood') {
    return new THREE.MeshStandardMaterial({
      color,
      map: woodTex.map,
      bumpMap: woodTex.bumpMap,
      bumpScale: 0.0022,
      roughness: roughness ?? 0.56,
      metalness: metalness ?? 0.04,
      envMapIntensity: 0.28,
    });
  }
  if (kind === 'metal') {
    return new THREE.MeshStandardMaterial({
      color,
      bumpMap: metalBump,
      bumpScale: 0.0014,
      roughness: roughness ?? 0.30,
      metalness: metalness ?? 0.78,
      envMapIntensity: 1.05,
    });
  }
  if (kind === 'linen') {
    return new THREE.MeshStandardMaterial({
      color,
      bumpMap: surfaceBump,
      bumpScale: 0.0020,
      roughness: roughness ?? 0.88,
      metalness: metalness ?? 0.0,
      envMapIntensity: 0.15,
    });
  }
  return new THREE.MeshStandardMaterial({
    color,
    roughness: roughness ?? 0.64,
    metalness: metalness ?? 0.06,
    envMapIntensity: 0.2,
  });
}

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
    // never look beneath the floor.
    const coneSlopeH = this.coneHalfW / this.refEyeDist;
    const coneSlopeV = this.coneHalfH / this.refEyeDist;
    const floorCapH = Math.abs(this.bounds.floorY) * 2 * 0.92;
    const safe = Math.min(
      1,
      (this.coneHalfW * 2 * 0.80) / w,
      (this.coneHalfH * 2 * 0.80) / h,
      floorCapH / h,
      (coneSlopeH * d0 * 2 * 0.84) / w,
      (coneSlopeV * d0 * 2 * 0.84) / h
    );
    w *= safe;
    h *= safe;

    // Keep lateral/vertical eye travel strictly within the single-image 3DGS
    // distortion-free envelope so room edges, furniture, and walls stay crisp
    // with zero disocclusion tearing or warped Gaussian stretching.
    const mult = 1 + d0 / Math.max(Math.abs(this.bounds.zBack), 0.8);
    const coneMaxX = (this.coneHalfW - w / 2) * mult * 0.72;
    const coneMaxY = (this.coneHalfH - h / 2) * mult * 0.72;
    const maxX = clamp(coneMaxX, 0.20, isPortrait ? 0.44 : 0.34);
    const maxY = clamp(coneMaxY, 0.12, 0.20);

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

    // Real 3D oil-on-wood panel thickness + bespoke gallery frame matched to the work
    const panelDepth = 0.020 * (dist / 2.2);
    const fCfg = this.work.room.frame || { style: 'floater-wood', color: 0x2c2621, material: 'wood' };
    const style = fCfg.style || 'floater-wood';
    const baseRim = 0.015 * long * (fCfg.widthScale ?? 1.0);
    const frameDepth = panelDepth * 1.6 * (fCfg.depthScale ?? 1.0);

    const sideMat = new THREE.MeshStandardMaterial({
      color: fCfg.panelEdge ?? 0x3b3129,
      roughness: 0.72,
      metalness: 0.04,
      bumpMap: surfaceBump,
      bumpScale: 0.0015,
    });
    const artMat = new THREE.MeshStandardMaterial({
      map: this.paintTex,
      roughness: 0.56,
      metalness: 0.02,
      bumpMap: surfaceBump,
      bumpScale: 0.0012,
      envMapIntensity: 0.14,
    });
    const backMat = new THREE.MeshStandardMaterial({ color: 0x1a1714, roughness: 0.85, metalness: 0.02 });

    // Multi-material box: +x, -x, +y, -y, +z (front painting), -z (finished reverse)
    const panel = new THREE.Mesh(
      new THREE.BoxGeometry(pw, ph, panelDepth),
      [sideMat, sideMat, sideMat, sideMat, artMat, backMat]
    );
    panel.position.set(px, py, zp);
    hang.add(panel);

    const outerMat = makeFrameMaterial(fCfg.color ?? 0x25211e, fCfg.material ?? 'wood', fCfg.roughness, fCfg.metalness);
    const innerMat = fCfg.inner != null
      ? makeFrameMaterial(fCfg.inner, fCfg.innerMaterial ?? 'metal', fCfg.innerRoughness, fCfg.innerMetalness)
      : null;
    const recessMat = makeFrameMaterial(fCfg.recess ?? 0x171412, 'matte', 0.88, 0.02);

    const zFrontArt = zp + panelDepth * 0.5;
    const zBackFrame = zp - frameDepth * 0.72;
    let fw = pw;
    let fh = ph;
    const fz = (zFrontArt + zBackFrame) * 0.5;

    if (style === 'floater-wood' || style === 'floater-metal') {
      // Gallery L-profile floater: proud outer rim with deep dark shadow gap around panel
      const gap = (fCfg.gap ?? 0.0085) * long;
      const rim = baseRim * 0.92;
      const innerW = pw + gap * 2;
      const innerH = ph + gap * 2;
      fw = innerW + rim * 2;
      fh = innerH + rim * 2;

      const backPlate = new THREE.Mesh(
        new THREE.BoxGeometry(fw - rim * 0.5, fh - rim * 0.5, panelDepth * 0.45),
        recessMat
      );
      backPlate.position.set(px, py, zBackFrame + panelDepth * 0.22);
      hang.add(backPlate);

      const outerRing = new THREE.Mesh(
        makeMiteredRingGeometry(fw, fh, innerW, innerH, zBackFrame, zFrontArt + panelDepth * 0.14, zFrontArt + panelDepth * 0.02),
        outerMat
      );
      outerRing.position.set(px, py, 0);
      hang.add(outerRing);

      if (innerMat) {
        const accentW = innerW + rim * 0.28;
        const accentH = innerH + rim * 0.28;
        const accentRing = new THREE.Mesh(
          makeMiteredRingGeometry(accentW, accentH, innerW, innerH, zFrontArt - panelDepth * 0.2, zFrontArt + panelDepth * 0.06, zFrontArt + panelDepth * 0.01),
          innerMat
        );
        accentRing.position.set(px, py, 0);
        hang.add(accentRing);
      }
    } else if (style === 'gilt-slip' || style === 'gilt-box' || style === 'slim-metal') {
      // Deep gallery box casing stepping down into a recessed metallic/coved inner slip
      const slipW = baseRim * (style === 'slim-metal' ? 0.52 : 0.48);
      const outerRim = baseRim * (style === 'slim-metal' ? 0.62 : 1.08);
      const rabbetW = pw - 0.002 * long;
      const rabbetH = ph - 0.002 * long;
      const midW = rabbetW + slipW * 2;
      const midH = rabbetH + slipW * 2;
      fw = midW + outerRim * 2;
      fh = midH + outerRim * 2;

      const backPlate = new THREE.Mesh(
        new THREE.BoxGeometry(fw - outerRim * 0.4, fh - outerRim * 0.4, panelDepth * 0.4),
        recessMat
      );
      backPlate.position.set(px, py, zBackFrame + panelDepth * 0.2);
      hang.add(backPlate);

      const outerCasing = new THREE.Mesh(
        makeMiteredRingGeometry(fw, fh, midW, midH, zBackFrame, zFrontArt + panelDepth * 0.52, zFrontArt + panelDepth * 0.34),
        outerMat
      );
      outerCasing.position.set(px, py, 0);
      hang.add(outerCasing);

      const slipRing = new THREE.Mesh(
        makeMiteredRingGeometry(midW + 0.001, midH + 0.001, rabbetW, rabbetH, zFrontArt - panelDepth * 0.15, zFrontArt + panelDepth * 0.28, zFrontArt + panelDepth * 0.06),
        innerMat || recessMat
      );
      slipRing.position.set(px, py, 0);
      hang.add(slipRing);
    } else {
      // Stepped & beveled museum wooden moulding (stepped-walnut / beveled-wood / stepped-oak)
      // with recessed metallic fillet or woven linen inner liner hugging the painting
      const linerRim = baseRim * (fCfg.innerMaterial === 'linen' ? 0.85 : 0.34);
      const stepRim = baseRim * 0.68;
      const outerRim = baseRim * 0.92;
      const rabbetW = pw - 0.002 * long;
      const rabbetH = ph - 0.002 * long;
      const linerOuterW = rabbetW + linerRim * 2;
      const linerOuterH = rabbetH + linerRim * 2;
      const stepOuterW = linerOuterW + stepRim * 2;
      const stepOuterH = linerOuterH + stepRim * 2;
      fw = stepOuterW + outerRim * 2;
      fh = stepOuterH + outerRim * 2;

      const backPlate = new THREE.Mesh(
        new THREE.BoxGeometry(fw - outerRim * 0.4, fh - outerRim * 0.4, panelDepth * 0.4),
        recessMat
      );
      backPlate.position.set(px, py, zBackFrame + panelDepth * 0.2);
      hang.add(backPlate);

      // Tall outer wood moulding with subtle outward-to-inward bevel
      const outerTier = new THREE.Mesh(
        makeMiteredRingGeometry(fw, fh, stepOuterW, stepOuterH, zBackFrame, zFrontArt + panelDepth * 0.65, zFrontArt + panelDepth * 0.48),
        outerMat
      );
      outerTier.position.set(px, py, 0);
      hang.add(outerTier);

      // Middle stepped wooden cove sloping toward the artwork
      const midTier = new THREE.Mesh(
        makeMiteredRingGeometry(stepOuterW + 0.001, stepOuterH + 0.001, linerOuterW, linerOuterH, zBackFrame + panelDepth * 0.2, zFrontArt + panelDepth * 0.38, zFrontArt + panelDepth * 0.18),
        outerMat
      );
      midTier.position.set(px, py, 0);
      hang.add(midTier);

      // Inner brass/gold fillet or woven linen liner
      if (innerMat) {
        const innerTier = new THREE.Mesh(
          makeMiteredRingGeometry(linerOuterW + 0.001, linerOuterH + 0.001, rabbetW, rabbetH, zFrontArt - panelDepth * 0.1, zFrontArt + panelDepth * 0.16, zFrontArt + panelDepth * 0.05),
          innerMat
        );
        innerTier.position.set(px, py, 0);
        hang.add(innerTier);
      }
    }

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
      // Grounded directional shadow offset matched to the room's key light
      const ldir = this.work.room.light?.dir || [-1, 1, 1];
      const offX = -Math.sign(ldir[0] || 1) * 0.014 * (dist / 2.2);
      const offY = -0.016 * (dist / 2.2);
      const sh = new THREE.Mesh(
        new THREE.PlaneGeometry(fw + 0.11 * (dist / 2.2), fh + 0.11 * (dist / 2.2)),
        makeShadowMaterial(0.44, 0.52)
      );
      sh.position.set(px + offX, py + offY, zBackFrame - 0.012);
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
const mirrorBtn = $('mirror');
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
  if (mirrorBtn) mirrorBtn.hidden = mode !== 'face' && !cameraStarting;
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
  if (mirrorBtn) mirrorBtn.hidden = true;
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
mirrorBtn?.addEventListener('click', () => {
  if (!face) return;
  const m = face.toggleMirror();
  hint(`Camera mirror: ${m ? 'standard' : 'flipped'}`, 2600);
});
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
      // Keep virtual eye Z locked at neutral viewing distance d0 so leaning closer
      // or further NEVER resizes/zooms the image on screen like a camera lens.
      // FaceTracker still uses live 3D depth internally to keep X/Y drift-free.
      eyeTarget.set(
        clamp(pose.x * d0 * strength, -win.maxX, win.maxX),
        clamp(pose.y * d0 * strength, -win.maxY, win.maxY),
        d0
      );
    } else {
      eyeTarget.set(0, 0, d0);
    }
    const k = 1 - Math.exp(-dt * 14);
    eye.lerp(eyeTarget, k);
    if (eye.distanceToSquared(eyeTarget) < 1e-10) eye.copy(eyeTarget);
  }

  const ez = Math.max(eye.z, 0.25);
  camera.position.set(eye.x, eye.y, ez);
  camera.rotation.set(0, 0, 0);
  camera.near = NEAR;
  camera.far = FAR;
  camera.updateMatrixWorld();

  // Kooima off-axis frustum anchored strictly to the screen glass at z = 0
  // with full near-plane clearance (NEAR = 0.04) so foreground splats never slice.
  const s = NEAR / ez;
  camera.projectionMatrix.makePerspective(
    (win.l - eye.x) * s,
    (win.r - eye.x) * s,
    (win.t - eye.y) * s,
    (win.b - eye.y) * s,
    NEAR,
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
