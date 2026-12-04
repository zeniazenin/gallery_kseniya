// ---------------------------------------------------------------------------
// Head tracking.
//
// Produces a viewer pose relative to calibrated neutral viewing distance Z_0:
//   x : horizontal offset / Z_0  (positive = viewer moved to their right)
//   y : vertical offset / Z_0    (positive = viewer moved up)
//   z : relative distance Z/Z_0  (1 = neutral; <1 closer, >1 further)
//
// Because x and y are in units of Z_0, multiplying by neutral screen distance
// D_EYE = Z_0 / W_screen cancels Z_0 identically and yields physical eye
// coordinates directly in screen-width units with exact 1:1 X/Y isotropy.
//
// Stability pipeline (designed for noisy 15–30 Hz webcams):
//   1. Rigid cranial landmarks (eye corners + nose bridge, never movable irises)
//      so eye saccades, blinking, and speaking never jiggle the 3D scene.
//   2. Normalized-scale One Euro filter (low rest cutoff + high motion beta)
//      to suppress rest noise >90% while staying snappy during head motion.
//   3. Continuous trailing-circle hysteresis deadband so sitting still locks
//      completely rock-steady without any pop when motion begins.
// ---------------------------------------------------------------------------

// One Euro filter (Casiez et al.) tuned for normalized coordinates.
class OneEuro {
  constructor(minCutoff = 0.35, beta = 10.0, dCutoff = 0.8) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;
    this.raw = null;
    this.dx = 0;
    this.t = null;
  }
  static alpha(dt, cutoff) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(v, t) {
    if (this.x === null) {
      this.x = v;
      this.raw = v;
      this.t = t;
      return v;
    }
    const dt = Math.max((t - this.t) / 1000, 1e-3);
    this.t = t;
    const dxRaw = (v - this.raw) / dt;
    this.raw = v;
    const aD = OneEuro.alpha(dt, this.dCutoff);
    this.dx = aD * dxRaw + (1 - aD) * this.dx;
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const a = OneEuro.alpha(dt, cutoff);
    this.x = a * v + (1 - a) * this.x;
    return this.x;
  }
  reset() {
    this.x = null;
    this.raw = null;
    this.dx = 0;
    this.t = null;
  }
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function dist3D(a, b, vw, vh) {
  // Normalize all 3 axes to the camera's long axis so portrait mobile cameras
  // (e.g. 480x640) and landscape desktop webcams (640x480) have identical scale.
  // MediaPipe FaceLandmarker outputs z in normalized width (vw) units.
  const longSide = Math.max(vw, vh, 1);
  const dx = ((b.x - a.x) * vw) / longSide;
  const dy = ((b.y - a.y) * vh) / longSide;
  const dz = Number.isFinite((b.z ?? 0) - (a.z ?? 0)) ? (((b.z ?? 0) - (a.z ?? 0)) * vw) / longSide : 0;
  return Math.hypot(dx, dy, dz);
}

// Extract (cx, cy, size) from rigid bony skull landmarks of the 468/478-point
// MediaPipe FaceLandmarker mesh:
//   33  = right eye outer corner, 133 = right eye inner corner
//   362 = left eye inner corner,  263 = left eye outer corner
//   168 = nasion (upper bridge),    6 = mid nose bridge
// Avoiding movable iris landmarks (468, 473) prevents eye saccades and blinks
// from moving the virtual camera while the viewer's head is stationary.
function measureLandmarks(lm, vw, vh) {
  if (!lm || lm.length < 363) return null;
  const p33 = lm[33], p133 = lm[133], p362 = lm[362], p263 = lm[263];
  if (!p33 || !p133 || !p362 || !p263) return null;

  const rEye = {
    x: (p33.x + p133.x) * 0.5,
    y: (p33.y + p133.y) * 0.5,
    z: ((p33.z ?? 0) + (p133.z ?? 0)) * 0.5,
  };
  const lEye = {
    x: (p362.x + p263.x) * 0.5,
    y: (p362.y + p263.y) * 0.5,
    z: ((p362.z ?? 0) + (p263.z ?? 0)) * 0.5,
  };

  let cx = (rEye.x + lEye.x) * 0.5;
  let cy = (rEye.y + lEye.y) * 0.5;

  // Blend in the rigid nose-bridge centerline when distinct from eye corners to
  // average across 6 bony landmarks and cut per-frame detector noise further.
  const p168 = lm[168], p6 = lm[6];
  if (p168 && p6 && Number.isFinite(p168.x) && Number.isFinite(p6.x)) {
    const bx = (p168.x + p6.x) * 0.5;
    const by = (p168.y + p6.y) * 0.5;
    cx = cx * 0.72 + bx * 0.28;
    cy = cy * 0.72 + by * 0.28;
  }

  // Wider rigid outer-canthus span + eye-socket midpoint span: higher pixel
  // baseline than iris-to-iris, and yaw-invariant via MediaPipe's width-scaled z.
  const outerSpan = dist3D(p33, p263, vw, vh);
  const midSpan = dist3D(rEye, lEye, vw, vh);
  const size = outerSpan * 0.65 + midSpan * 0.35;
  if (![cx, cy, size].every(Number.isFinite) || size < 0.02 || size > 0.8) return null;
  return { cx, cy, size };
}

// Fallback extractor for legacy BlazeFace FaceDetector detections.
function measureDetection(det, vw, vh) {
  const bb = det?.boundingBox;
  if (!bb || !(vw > 0) || !(vh > 0)) return null;
  let cx, cy, size;
  if (det.keypoints && det.keypoints.length >= 2) {
    const k0 = det.keypoints[0], k1 = det.keypoints[1];
    cx = (k0.x + k1.x) * 0.5;
    cy = (k0.y + k1.y) * 0.5;
    const aspect = vw / vh;
    const eyeDist = Math.hypot(k1.x - k0.x, (k1.y - k0.y) / aspect);
    size = eyeDist > 0.015 ? eyeDist : bb.width / vw;
  } else {
    cx = (bb.originX + bb.width * 0.5) / vw;
    cy = (bb.originY + bb.height * 0.5) / vh;
    size = bb.width / vw;
  }
  if (![cx, cy, size].every(Number.isFinite) || size < 0.015 || size > 0.95) return null;
  return { cx, cy, size };
}

// ---------------------------------------------------------------------------
export class FaceTracker {
  constructor({ video, onStatus } = {}) {
    this.video = video;
    this.onStatus = onStatus || (() => {});
    this.pose = { x: 0, y: 0, z: 1, ok: false };
    this.running = false;
    // Normalized [0..1] One Euro filters: calm at rest, snappy during deliberate motion.
    // Match Z responsiveness to X/Y so depth tracks in phase with real head motion
    // (any Z lag breaks retinal scale cancellation and makes Z feel like a zoom lens).
    this.fx = new OneEuro(0.35, 10.0, 0.8);
    this.fy = new OneEuro(0.35, 10.0, 0.8);
    this.fs = new OneEuro(0.35, 22.0, 0.8);
    this.neutral = null; // { x, y, size }
    this.samples = [];
    this.lastSeen = 0;
    // Physical camera model: ~62 deg long-axis FOV typical of laptop webcams and
    // phone front cameras (automatically flips to vertical axis on portrait phones).
    // gain.z MUST be 1.0 for true Kooima window optics (E_virtual / E_real = 1).
    this.camLongFov = 62;
    this.gain = { x: 1.35, y: 1.25, z: 1.0 };
    this._camPortrait = null;
    // Trailing-circle hysteresis deadband in pose units: eliminates micro-drift at rest
    // while pulling smoothly with zero pop as soon as intentional head motion begins.
    this.deadband = { xy: 0.01, z: 0.014 };
    this._settled = { x: 0, y: 0, z: 1 };
    this.mirror = true;
    this.backend = 'none'; // 'landmarker' | 'detector'
    this.stats = { frames: 0, hits: 0 };
  }

  async start() {
    if (this.running || this.starting) return;
    const session = (this.session = (this.session || 0) + 1);
    this.starting = true;
    this.recenter();
    this._status('starting');
    try {
      // 1. Camera
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
        audio: false,
      });
      if (session !== this.session) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play();
      if (session !== this.session) return;

      // 2. Model (vendored MediaPipe Tasks Vision, on-device)
      const mp = await import('../vendor/mediapipe/vision_bundle.mjs');
      const wasmBase = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
      const vision = await mp.FilesetResolver.forVisionTasks(wasmBase);

      const { detector, backend } = await this._createBackend(mp, vision);
      if (session !== this.session) {
        detector.close();
        return;
      }
      this.detector = detector;
      this.backend = backend;
      this.running = true;
      this._lastVideoTime = -1;
      this._status('calibrating');
      this._loop();
    } catch (error) {
      if (session === this.session) this.stop();
      throw error;
    } finally {
      if (session === this.session) this.starting = false;
    }
  }

  async _createBackend(mp, vision) {
    if (typeof mp.FaceLandmarker === 'function') {
      const landmarkerPath = new URL('../vendor/models/face_landmarker.task', import.meta.url).href;
      for (const delegate of ['GPU', 'CPU']) {
        try {
          const detector = await mp.FaceLandmarker.createFromOptions(vision, {
            baseOptions: { modelAssetPath: landmarkerPath, delegate },
            runningMode: 'VIDEO',
            numFaces: 2,
            minFaceDetectionConfidence: 0.5,
            minFacePresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
            outputFaceBlendshapes: false,
            outputFacialTransformationMatrixes: false,
          });
          return { detector, backend: 'landmarker' };
        } catch (e) {
          // Try CPU delegate or fall through to BlazeFace detector
        }
      }
    }
    const blazePath = new URL('../vendor/models/blaze_face_short_range.tflite', import.meta.url).href;
    for (const delegate of ['GPU', 'CPU']) {
      try {
        const detector = await mp.FaceDetector.createFromOptions(vision, {
          baseOptions: { modelAssetPath: blazePath, delegate },
          runningMode: 'VIDEO',
          minDetectionConfidence: 0.5,
        });
        return { detector, backend: 'detector' };
      } catch (e) {
        if (delegate === 'CPU') throw e;
      }
    }
    throw new Error('Could not initialize MediaPipe face tracker.');
  }

  _status(status) {
    if (this.status === status) return;
    this.status = status;
    this.onStatus(status);
  }

  _loop() {
    if (!this.running) return;
    const v = this.video;
    const step = () => {
      if (!this.running) return;
      if (v.readyState >= 2 && v.videoWidth > 0) {
        const now = performance.now();
        if (v.currentTime !== this._lastVideoTime) {
          this._lastVideoTime = v.currentTime;
          this._lastT = now;
          let res = null;
          try {
            res = this.detector.detectForVideo(v, now);
          } catch (e) {
            /* frame skipped */
          }
          this.stats.frames++;
          this._ingest(res, now);
        }
      }
      if (typeof v.requestVideoFrameCallback === 'function') this._videoCallback = v.requestVideoFrameCallback(step);
      else this._animationCallback = requestAnimationFrame(step);
    };
    step();
  }

  _extractCandidates(res, vw, vh) {
    const out = [];
    if (res?.faceLandmarks?.length) {
      for (const lm of res.faceLandmarks) {
        const m = measureLandmarks(lm, vw, vh);
        if (m) out.push(m);
      }
    } else if (res?.detections?.length) {
      for (const det of res.detections) {
        const m = measureDetection(det, vw, vh);
        if (m) out.push(m);
      }
    }
    return out;
  }

  _ingest(res, now) {
    const vw = this.video?.videoWidth || 640;
    const vh = this.video?.videoHeight || 480;
    // Reset calibration cleanly if a phone/tablet rotates its camera stream orientation.
    const camPortrait = vh > vw;
    if (this._camPortrait !== null && this._camPortrait !== camPortrait) {
      this._camPortrait = camPortrait;
      this.recenter();
      return;
    }
    this._camPortrait = camPortrait;

    const candidates = this._extractCandidates(res, vw, vh);

    // Stay locked to the viewer closest to the previous midpoint (don't jump to bystanders).
    const best = candidates.sort((a, b) => {
      if (!this._lastCenter) return b.size - a.size;
      const da = Math.hypot(a.cx - this._lastCenter[0], a.cy - this._lastCenter[1]);
      const db = Math.hypot(b.cx - this._lastCenter[0], b.cy - this._lastCenter[1]);
      return da - db;
    })[0];

    if (best) this.stats.hits++;
    if (!best) {
      if (now - this.lastSeen > 600) {
        this.pose.ok = false;
        this._status('searching');
        if (!this.neutral) this.samples = [];
      }
      return;
    }

    const { cx, cy, size } = best;
    if (this._lastCenter && now - this.lastSeen < 600 && Math.hypot(cx - this._lastCenter[0], cy - this._lastCenter[1]) > 0.22) {
      if (now - this.lastSeen > 250) this.pose.ok = false;
      return;
    }
    if (now - this.lastSeen > 600) {
      this.fx.reset();
      this.fy.reset();
      this.fs.reset();
    }
    this._lastCenter = [cx, cy];

    const sx = this.fx.filter(cx, now);
    const sy = this.fy.filter(cy, now);
    const sSize = this.fs.filter(size, now);
    this.lastSeen = now;

    // Calibrate neutral eye position from ~0.55 s of steady samples.
    if (!this.neutral) {
      this._status('calibrating');
      if (!this.samples.length) this._calT0 = now;
      this.samples.push([sx, sy, sSize]);
      if (now - this._calT0 >= 550 && this.samples.length >= 6) {
        const spread = (axis) => {
          const vals = this.samples.map((s) => s[axis]);
          return Math.max(...vals) - Math.min(...vals);
        };
        const median = (axis) => {
          const vals = this.samples.map((s) => s[axis]).sort((a, b) => a - b);
          return vals[Math.floor(vals.length / 2)];
        };
        const medSize = median(2);
        if (spread(0) > 0.045 || spread(1) > 0.045 || spread(2) / Math.max(medSize, 1e-4) > 0.18) {
          this.samples = [];
          return;
        }
        this.neutral = { x: median(0), y: median(1), size: medSize };
        this._settled = { x: 0, y: 0, z: 1 };
      } else {
        return;
      }
    }

    const n = this.neutral;
    const zRaw = n.size / Math.max(sSize, 1e-4);
    const zPhys = clamp(zRaw, 0.55, 1.85);

    // Exact pinhole back-projection around webcam optical center (0.5, 0.5)
    // using the camera's long-axis FOV so both landscape desktop webcams and
    // portrait mobile front cameras maintain exact 1:1 X/Y physical isotropy.
    const longSpan = 2 * Math.tan((this.camLongFov * Math.PI) / 360);
    const longSide = Math.max(vw, vh, 1);
    const spanX = (longSpan * vw) / longSide;
    const spanY = (longSpan * vh) / longSide;
    const dir = this.mirror ? -1 : 1;

    const rawX = clamp(dir * ((sx - 0.5) * zPhys - (n.x - 0.5)) * spanX * this.gain.x, -0.95, 0.95);
    const rawY = clamp(((0.5 - sy) * zPhys - (0.5 - n.y)) * spanY * this.gain.y, -0.75, 0.75);
    const rawZ = clamp(1 + (zPhys - 1) * this.gain.z, 0.55, 1.75);

    // Continuous trailing-circle hysteresis deadband:
    // locks completely still against webcam sensor noise at any resting head pose,
    // and glides smoothly with zero snap when deliberate movement exceeds the rim.
    const s = this._settled;
    const dxyX = rawX - s.x;
    const dxyY = rawY - s.y;
    const rXY = Math.hypot(dxyX, dxyY);
    if (rXY > this.deadband.xy) {
      const pull = (rXY - this.deadband.xy) / rXY;
      s.x += dxyX * pull;
      s.y += dxyY * pull;
    }

    const dz = rawZ - s.z;
    if (Math.abs(dz) > this.deadband.z) {
      s.z += Math.sign(dz) * (Math.abs(dz) - this.deadband.z);
    }

    this.pose.x = s.x;
    this.pose.y = s.y;
    this.pose.z = s.z;
    this.pose.ok = true;
    this._status('tracking');
  }

  toggleMirror() {
    this.mirror = !this.mirror;
    this._settled.x = -this._settled.x;
    this.pose.x = -this.pose.x;
    return this.mirror;
  }

  recenter() {
    this.neutral = null;
    this.samples = [];
    this._lastCenter = null;
    this._settled = { x: 0, y: 0, z: 1 };
    this.pose = { x: 0, y: 0, z: 1, ok: false };
    this.fx.reset();
    this.fy.reset();
    this.fs.reset();
    if (this.running) this._status('calibrating');
  }

  stop() {
    this.running = false;
    this.starting = false;
    this.session = (this.session || 0) + 1;
    if (this._videoCallback != null) this.video.cancelVideoFrameCallback?.(this._videoCallback);
    if (this._animationCallback != null) cancelAnimationFrame(this._animationCallback);
    this.pose.ok = false;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    if (this.detector) {
      try {
        this.detector.close();
      } catch (e) {}
    }
    this.detector = null;
    this.backend = 'none';
    this.recenter();
    this._status('off');
  }
}

// ---------------------------------------------------------------------------
export class PointerTracker {
  constructor() {
    this.pose = { x: 0, y: 0, z: 1, ok: true };
    this._target = { x: 0, y: 0 };
    this._onMove = (e) => {
      const p = e.touches ? e.touches[0] : e;
      if (!p) return;
      const vw = window.visualViewport?.width || window.innerWidth || 1;
      const vh = window.visualViewport?.height || window.innerHeight || 1;
      const nx = (p.clientX / vw) * 2 - 1;
      const ny = -((p.clientY / vh) * 2 - 1);
      // Same Z_0-relative units as FaceTracker (sweeps cleanly across full window reveal)
      this._target.x = nx * 0.46;
      this._target.y = ny * 0.24;
    };
    this._onLeave = () => {
      this._target.x = 0;
      this._target.y = 0;
    };
  }
  start() {
    window.addEventListener('mousemove', this._onMove, { passive: true });
    window.addEventListener('touchmove', this._onMove, { passive: true });
    document.addEventListener('mouseleave', this._onLeave);
  }
  stop() {
    window.removeEventListener('mousemove', this._onMove);
    window.removeEventListener('touchmove', this._onMove);
    document.removeEventListener('mouseleave', this._onLeave);
  }
  update(dt = 1 / 60) {
    const blend = 1 - Math.exp(-dt * 12);
    this.pose.x += (this._target.x - this.pose.x) * blend;
    this.pose.y += (this._target.y - this.pose.y) * blend;
  }
}

// ---------------------------------------------------------------------------
export class TiltTracker {
  constructor() {
    this.pose = { x: 0, y: 0, z: 1, ok: false };
    this._base = null;
    this._onOrient = (e) => {
      if (e.gamma == null || e.beta == null) return;
      const angle = screen.orientation?.angle ?? window.orientation ?? 0;
      if (angle !== this._angle) {
        this._base = null;
        this._angle = angle;
      }
      const radians = (angle * Math.PI) / 180;
      const gx = e.gamma * Math.cos(radians) + e.beta * Math.sin(radians);
      const gy = e.beta * Math.cos(radians) - e.gamma * Math.sin(radians);
      if (!this._base) this._base = { x: gx, y: gy };
      this.pose.x = clamp((gx - this._base.x) / 55, -0.45, 0.45);
      this.pose.y = clamp(-(gy - this._base.y) / 55, -0.3, 0.3);
      this.pose.ok = true;
    };
  }
  static available() {
    return 'DeviceOrientationEvent' in window;
  }
  async start() {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      try {
        const r = await DeviceOrientationEvent.requestPermission();
        if (r !== 'granted') return false;
      } catch (e) {
        return false;
      }
    }
    window.addEventListener('deviceorientation', this._onOrient, { passive: true });
    return true;
  }
  recenter() {
    this._base = null;
  }
  stop() {
    window.removeEventListener('deviceorientation', this._onOrient);
    this.pose.ok = false;
  }
}
