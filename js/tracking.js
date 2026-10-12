// ---------------------------------------------------------------------------
// Head tracking.
//
// Produces a normalised viewer position relative to the screen:
//   x : left/right   (-1 .. 1, positive = viewer moved to their right)
//   y : down/up      (-1 .. 1, positive = viewer moved up)
//   z : distance     (1 = where they started; <1 closer, >1 further)
//
// Three sources, same interface:
//   FaceTracker     — webcam + MediaPipe face detector, runs locally
//   PointerTracker  — mouse / touch fallback
//   TiltTracker     — phone gyroscope fallback
// ---------------------------------------------------------------------------

// One Euro filter (Casiez et al.) — kills jitter at rest without adding lag in motion.
class OneEuro {
  constructor(minCutoff = 1.2, beta = 0.015, dCutoff = 1.0) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
    this.x = null; this.raw = null; this.dx = 0; this.t = null;
  }
  static alpha(dt, cutoff) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  filter(v, t) {
    if (this.x === null) { this.x = v; this.raw = v; this.t = t; return v; }
    const dt = Math.max((t - this.t) / 1000, 1e-3); this.t = t;
    const dxRaw = (v - this.raw) / dt;
    this.raw = v;
    const aD = OneEuro.alpha(dt, this.dCutoff);
    this.dx = aD * dxRaw + (1 - aD) * this.dx;
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const a = OneEuro.alpha(dt, cutoff);
    this.x = a * v + (1 - a) * this.x;
    return this.x;
  }
  reset() { this.x = null; this.raw = null; this.dx = 0; this.t = null; }
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ---------------------------------------------------------------------------
export class FaceTracker {
  constructor({ video, onStatus } = {}) {
    this.video = video;
    this.onStatus = onStatus || (() => {});
    this.pose = { x: 0, y: 0, z: 1, ok: false };
    this.running = false;
    this.fx = new OneEuro(1.0, 0.02); this.fy = new OneEuro(1.0, 0.02); this.fw = new OneEuro(0.8, 0.01);
    this.neutral = null;        // {x, y, w} captured over the first second
    this.samples = [];
    this.lastSeen = 0;
    this.gain = { x: 1.6, y: 1.4, z: 1.0 };
    this.mirror = true;
    this.stats = { frames: 0, hits: 0 };
  }

  async start() {
    if (this.running || this.starting) return;
    const session = this.session = (this.session || 0) + 1;
    this.starting = true;
    this.recenter();
    this._status('starting');
    try {
    // 1. Camera
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
      audio: false,
    });
    if (session !== this.session) { stream.getTracks().forEach(t => t.stop()); return; }
    this.stream = stream;
    this.video.srcObject = stream;
    await this.video.play();
    if (session !== this.session) return;

    // 2. Detector (vendored MediaPipe Tasks Vision, runs on-device)
    const mp = await import('../vendor/mediapipe/vision_bundle.mjs');
    const wasmBase = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
    const modelPath = new URL('../vendor/models/blaze_face_short_range.tflite', import.meta.url).href;
    const vision = await mp.FilesetResolver.forVisionTasks(wasmBase);
    let detector;
    try {
      detector = await mp.FaceDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: modelPath, delegate: 'GPU' },
        runningMode: 'VIDEO', minDetectionConfidence: 0.5,
      });
    } catch (e) {
      detector = await mp.FaceDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: modelPath, delegate: 'CPU' },
        runningMode: 'VIDEO', minDetectionConfidence: 0.5,
      });
    }
    if (session !== this.session) { detector.close(); return; }
    this.detector = detector;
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
          try { res = this.detector.detectForVideo(v, now); } catch (e) { /* frame skipped */ }
          this.stats.frames++;
          this._ingest(res, now);
        }
      }
      if (typeof v.requestVideoFrameCallback === 'function') this._videoCallback = v.requestVideoFrameCallback(step);
      else this._animationCallback = requestAnimationFrame(step);
    };
    step();
  }

  _ingest(res, now) {
    // Do not jump between people. Keep the nearest detection to the last eye position.
    const detections = res?.detections || [];
    const center = d => d.keypoints?.length >= 2
      ? [(d.keypoints[0].x + d.keypoints[1].x) / 2, (d.keypoints[0].y + d.keypoints[1].y) / 2]
      : [(d.boundingBox.originX + d.boundingBox.width / 2) / this.video.videoWidth, (d.boundingBox.originY + d.boundingBox.height / 2) / this.video.videoHeight];
    const det = [...detections].sort((a, b) => {
      if (!this._lastCenter) return b.boundingBox.width - a.boundingBox.width;
      const distance = d => { const c = center(d); return Math.hypot(c[0] - this._lastCenter[0], c[1] - this._lastCenter[1]); };
      return distance(a) - distance(b);
    })[0];
    if (det) this.stats.hits++;
    if (!det) {
      if (now - this.lastSeen > 600) {
        this.pose.ok = false;
        this._status('searching');
        if (!this.neutral) this.samples = [];
      }
      return;
    }
    const vw = this.video.videoWidth, vh = this.video.videoHeight;
    const bb = det.boundingBox;
    // Prefer the eye keypoints for position (steadier than the box).
    let cx, cy;
    if (det.keypoints && det.keypoints.length >= 2) {
      cx = (det.keypoints[0].x + det.keypoints[1].x) / 2;
      cy = (det.keypoints[0].y + det.keypoints[1].y) / 2;
    } else {
      cx = (bb.originX + bb.width / 2) / vw; cy = (bb.originY + bb.height / 2) / vh;
    }
    const w = bb.width / vw;             // face width as a fraction of the frame → distance proxy
    if (![cx, cy, w].every(Number.isFinite) || w < 0.04 || w > 0.95) return;
    if (this._lastCenter && now - this.lastSeen < 600 && Math.hypot(cx - this._lastCenter[0], cy - this._lastCenter[1]) > 0.2) {
      if (now - this.lastSeen > 250) this.pose.ok = false;
      return;
    }
    if (now - this.lastSeen > 600) { this.fx.reset(); this.fy.reset(); this.fw.reset(); }
    this._lastCenter = [cx, cy];

    const sx = this.fx.filter(cx, now), sy = this.fy.filter(cy, now), sw = this.fw.filter(w, now);
    this.lastSeen = now;

    // Calibrate the neutral position from the first second of detections.
    if (!this.neutral) {
      this._status('calibrating');
      if (!this.samples.length) this._calT0 = now;
      this.samples.push([sx, sy, sw]);
      if (now - this._calT0 >= 800 && this.samples.length >= 8) {
        const spread = axis => { const values = this.samples.map(s => s[axis]); return Math.max(...values) - Math.min(...values); };
        if (spread(0) > 0.035 || spread(1) > 0.035 || spread(2) > 0.04) { this.samples = []; return; }
        const m = [0, 1, 2].map(axis => this.samples.map(s => s[axis]).sort((a, b) => a - b)[Math.floor(this.samples.length / 2)]);
        this.neutral = { x: m[0], y: m[1], w: m[2] };
      } else {
        return;
      }
    }
    const n = this.neutral;
    const z = clamp(n.w / Math.max(sw, 1e-3), 0.8, 1.3);
    const dir = this.mirror ? -1 : 1;
    // Lateral offsets scale with distance: the same pixel shift is a bigger move when further away.
    const x = clamp(dir * (sx - n.x) * this.gain.x * z, -0.55, 0.55);
    const y = clamp((n.y - sy) * this.gain.y * z, -0.4, 0.4);
    this.pose.x = x; this.pose.y = y; this.pose.z = z; this.pose.ok = true;
    this._status('tracking');
  }

  recenter() {
    this.neutral = null; this.samples = []; this._lastCenter = null;
    this.pose = { x: 0, y: 0, z: 1, ok: false };
    this.fx.reset(); this.fy.reset(); this.fw.reset();
    if (this.running) this._status('calibrating');
  }

  stop() {
    this.running = false;
    this.starting = false;
    this.session = (this.session || 0) + 1;
    if (this._videoCallback != null) this.video.cancelVideoFrameCallback?.(this._videoCallback);
    if (this._animationCallback != null) cancelAnimationFrame(this._animationCallback);
    this.pose.ok = false;
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    if (this.detector) { try { this.detector.close(); } catch (e) {} }
    this.detector = null;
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
      const nx = (p.clientX / window.innerWidth) * 2 - 1;
      const ny = -((p.clientY / window.innerHeight) * 2 - 1);
      this._target.x = nx * 0.28; this._target.y = ny * 0.18;
    };
    this._onLeave = () => { this._target.x = 0; this._target.y = 0; };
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
    const blend = 1 - Math.exp(-dt * 8);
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
      // Landscape/portrait handling: use whichever axis is horizontal.
      const angle = screen.orientation?.angle ?? window.orientation ?? 0;
      if (angle !== this._angle) { this._base = null; this._angle = angle; }
      const radians = angle * Math.PI / 180;
      let gx = e.gamma * Math.cos(radians) + e.beta * Math.sin(radians);
      let gy = e.beta * Math.cos(radians) - e.gamma * Math.sin(radians);
      if (!this._base) this._base = { x: gx, y: gy };
      this.pose.x = clamp((gx - this._base.x) / 70, -0.3, 0.3);
      this.pose.y = clamp(-(gy - this._base.y) / 70, -0.2, 0.2);
      this.pose.ok = true;
    };
  }
  static available() { return 'DeviceOrientationEvent' in window; }
  async start() {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      try { const r = await DeviceOrientationEvent.requestPermission(); if (r !== 'granted') return false; } catch (e) { return false; }
    }
    window.addEventListener('deviceorientation', this._onOrient, { passive: true });
    return true;
  }
  recenter() { this._base = null; }
  stop() { window.removeEventListener('deviceorientation', this._onOrient); this.pose.ok = false; }
}
