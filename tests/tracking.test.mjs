import test from 'node:test';
import assert from 'node:assert/strict';
import { FaceTracker, PointerTracker, TiltTracker } from '../js/tracking.js';

// Legacy FaceDetector synthetic fixture
const detection = (x = 0.5, y = 0.4, width = 0.25) => ({
  boundingBox: { originX: (x - width / 2) * 640, originY: y * 480, width: width * 640, height: width * 480 },
  keypoints: [
    { x: x - width / 5, y },
    { x: x + width / 5, y },
  ],
});

// FaceLandmarker 478-point synthetic fixture using rigid bony landmarks:
// 33/133 (right eye outer/inner), 362/263 (left eye inner/outer), 168/6 (nose bridge),
// plus optional independent iris offset to verify gaze-saccade immunity.
function landmarkerFace({ x = 0.5, y = 0.42, ipd = 0.10, yaw = 0, irisShiftX = 0, irisShiftY = 0 } = {}) {
  const lm = new Array(478).fill(null).map(() => ({ x, y, z: 0 }));
  const halfX = (ipd * 0.5) * Math.cos(yaw);
  const halfZ = (ipd * 0.5) * Math.sin(yaw);
  lm[33] = { x: x - halfX * 1.25, y, z: -halfZ * 1.25 };
  lm[133] = { x: x - halfX * 0.75, y, z: -halfZ * 0.75 };
  lm[362] = { x: x + halfX * 0.75, y, z: +halfZ * 0.75 };
  lm[263] = { x: x + halfX * 1.25, y, z: +halfZ * 1.25 };
  lm[168] = { x, y: y - 0.004, z: 0 };
  lm[6] = { x, y: y + 0.004, z: 0 };
  lm[468] = { x: x - halfX + irisShiftX, y: y + irisShiftY, z: -halfZ };
  lm[473] = { x: x + halfX + irisShiftX, y: y + irisShiftY, z: +halfZ };
  return lm;
}

function tracker(vw = 640, vh = 480) {
  const statuses = [];
  const face = new FaceTracker({ video: { videoWidth: vw, videoHeight: vh }, onStatus: (s) => statuses.push(s) });
  face.running = true;
  return { face, statuses };
}

function feed(face, payload, start = 100, count = 25) {
  const res = Array.isArray(payload) ? { faceLandmarks: payload } : { detections: [payload] };
  for (let i = 0; i < count; i++) face._ingest(res, start + i * 33.34);
}

test('requires stable calibration before reporting tracking', () => {
  const { face, statuses } = tracker();
  feed(face, [landmarkerFace()], 100, 6);
  assert.equal(face.pose.ok, false);
  assert.equal(face.status, 'calibrating');
  feed(face, [landmarkerFace()], 350, 20);
  assert.equal(face.pose.ok, true);
  assert.ok(Math.abs(face.pose.x) < 1e-6);
  assert.ok(Math.abs(face.pose.y) < 1e-6);
  assert.ok(Math.abs(face.pose.z - 1) < 1e-6);
  assert.deepEqual(statuses, ['calibrating', 'tracking']);
});

test('mirrored camera right/up and near/far have correct signs and isotropy', () => {
  const { face } = tracker(640, 480);
  feed(face, [landmarkerFace({ x: 0.5, y: 0.5, ipd: 0.10 })], 100, 25);
  // Viewer moves right -> face moves left in raw webcam image (x < 0.5); viewer moves up -> y < 0.5; closer -> ipd > 0.10
  feed(face, [landmarkerFace({ x: 0.42, y: 0.40, ipd: 0.125 })], 1200, 120);
  assert.ok(face.pose.x > 0, 'moving right in real world moves left in raw webcam pixels');
  assert.ok(face.pose.y > 0, 'moving up in real world moves up in webcam pixels');
  assert.ok(face.pose.z < 1 && face.pose.z >= 0.65);

  // Move further away
  feed(face, [landmarkerFace({ x: 0.52, y: 0.54, ipd: 0.075 })], 6000, 150);
  assert.ok(face.pose.z > 1 && face.pose.z <= 1.55);
});

test('pinhole back-projection eliminates phantom X/Y drift when leaning straight forward from off-center neutral', () => {
  const { face } = tracker(640, 480);
  const nx = 0.62, ny = 0.34, ipd0 = 0.10;
  feed(face, [landmarkerFace({ x: nx, y: ny, ipd: ipd0 })], 100, 25);
  assert.equal(face.pose.ok, true);

  // Lean straight toward camera to zPhys = 0.75 without moving laterally or vertically
  const zTrue = 0.75;
  const sx = 0.5 + (nx - 0.5) / zTrue;
  const sy = 0.5 + (ny - 0.5) / zTrue;
  const ipd1 = ipd0 / zTrue;
  feed(face, [landmarkerFace({ x: sx, y: sy, ipd: ipd1 })], 1200, 180);

  assert.ok(face.pose.z < 0.92, `expected closer z, got ${face.pose.z}`);
  assert.ok(Math.abs(face.pose.x) < 0.015, `expected near-zero phantom X drift, got ${face.pose.x}`);
  assert.ok(Math.abs(face.pose.y) < 0.015, `expected near-zero phantom Y drift, got ${face.pose.y}`);
});

test('3D rigid eye-corner span keeps z invariant under head yaw', () => {
  const { face } = tracker(640, 480);
  feed(face, [landmarkerFace({ x: 0.5, y: 0.45, ipd: 0.10, yaw: 0 })], 100, 25);
  // Turn head 35 degrees sideways at the exact same distance
  feed(face, [landmarkerFace({ x: 0.5, y: 0.45, ipd: 0.10, yaw: (35 * Math.PI) / 180 })], 1200, 120);
  assert.ok(Math.abs(face.pose.z - 1) < 0.01, `expected yaw-invariant z ~ 1, got ${face.pose.z}`);
});

test('eye saccades (iris motion) do not move the 3D view when head is still', () => {
  const { face } = tracker(640, 480);
  feed(face, [landmarkerFace({ x: 0.5, y: 0.45, ipd: 0.10 })], 100, 25);
  // Dart irises wildly left, right, up, down while skull remains stationary
  for (let i = 0; i < 60; i++) {
    const s = Math.sin(i * 0.7) * 0.015;
    const c = Math.cos(i * 0.9) * 0.012;
    face._ingest({ faceLandmarks: [landmarkerFace({ x: 0.5, y: 0.45, ipd: 0.10, irisShiftX: s, irisShiftY: c })] }, 1200 + i * 33.34);
  }
  assert.equal(face.pose.x, 0);
  assert.equal(face.pose.y, 0);
  assert.equal(face.pose.z, 1);
});

test('rest micro-jitter is completely suppressed by OneEuro + hysteresis deadband', () => {
  const { face } = tracker(640, 480);
  feed(face, [landmarkerFace({ x: 0.5, y: 0.45, ipd: 0.10 })], 100, 25);
  // Feed realistic ±2 px webcam landmark noise around rest
  let maxX = 0, maxY = 0, maxZ = 0;
  for (let i = 0; i < 120; i++) {
    const jx = Math.sin(i * 1.9) * 0.003;
    const jy = Math.cos(i * 2.3) * 0.003;
    const jIpd = Math.sin(i * 1.7) * 0.0018;
    face._ingest({ faceLandmarks: [landmarkerFace({ x: 0.5 + jx, y: 0.45 + jy, ipd: 0.10 + jIpd })] }, 1200 + i * 33.34);
    maxX = Math.max(maxX, Math.abs(face.pose.x));
    maxY = Math.max(maxY, Math.abs(face.pose.y));
    maxZ = Math.max(maxZ, Math.abs(face.pose.z - 1));
  }
  assert.equal(maxX, 0, `expected rock-steady X at rest, got ${maxX}`);
  assert.equal(maxY, 0, `expected rock-steady Y at rest, got ${maxY}`);
  assert.equal(maxZ, 0, `expected rock-steady Z at rest, got ${maxZ}`);
});

test('portrait mobile camera (480x640) maintains 1:1 X/Y isotropy and recenters on rotation', () => {
  const { face } = tracker(480, 640);
  // Calibrate at center
  feed(face, [landmarkerFace({ x: 0.5, y: 0.5, ipd: 0.14 })], 100, 25);
  assert.equal(face.pose.ok, true);
  // Equal physical displacement along X and Y corresponds to dx_px == dy_px:
  // dx_norm = 48/480 = 0.10, dy_norm = 48/640 = 0.075
  feed(face, [landmarkerFace({ x: 0.40, y: 0.425, ipd: 0.14 })], 1200, 140);
  const ratio = (face.pose.x / face.gain.x) / (face.pose.y / face.gain.y);
  assert.ok(Math.abs(ratio - 1) < 0.05, `expected isotropic X/Y on portrait camera, got ratio ${ratio}`);

  // Rotate phone camera to landscape (640x480) -> should automatically recenter cleanly
  face.video.videoWidth = 640;
  face.video.videoHeight = 480;
  face._ingest({ faceLandmarks: [landmarkerFace({ x: 0.5, y: 0.5, ipd: 0.14 })] }, 7000);
  assert.equal(face.neutral, null);
  assert.equal(face.pose.ok, false);
});

test('toggleMirror reverses horizontal tracking sign', () => {
  const { face } = tracker();
  feed(face, [landmarkerFace({ x: 0.5, y: 0.45, ipd: 0.10 })], 100, 25);
  feed(face, [landmarkerFace({ x: 0.40, y: 0.45, ipd: 0.10 })], 1200, 120);
  const before = face.pose.x;
  assert.ok(before > 0);
  assert.equal(face.toggleMirror(), false);
  assert.ok(Math.abs(face.pose.x + before) < 1e-6);
});

test('legacy BlazeFace detections remain supported as fallback', () => {
  const { face } = tracker();
  feed(face, detection(0.5, 0.4, 0.25), 100, 25);
  assert.equal(face.pose.ok, true);
  feed(face, detection(0.40, 0.32, 0.31), 1200, 150);
  assert.ok(face.pose.x > 0 && face.pose.y > 0 && face.pose.z < 1);
});

test('face loss invalidates pose and reacquisition restores it without automatic recenter', () => {
  const { face } = tracker();
  feed(face, [landmarkerFace()], 100, 25);
  const neutral = face.neutral;
  face._ingest({ faceLandmarks: [] }, 2100);
  assert.equal(face.pose.ok, false);
  assert.equal(face.status, 'searching');
  feed(face, [landmarkerFace()], 2200, 1);
  assert.equal(face.pose.ok, true);
  assert.equal(face.neutral, neutral);
  face.recenter();
  assert.equal(face.pose.ok, false);
  assert.equal(face.neutral, null);
  assert.equal(face.fx.x, null);
});

test('multiple faces keep the existing viewer when result order changes', () => {
  const { face } = tracker();
  feed(face, [landmarkerFace({ x: 0.5 })], 100, 25);
  face._ingest({ faceLandmarks: [landmarkerFace({ x: 0.8 }), landmarkerFace({ x: 0.5 })] }, 1200);
  assert.ok(Math.abs(face.pose.x) < 1e-6);
});

test('stop releases stream, detector, video and calibration', () => {
  const { face } = tracker();
  let stopped = 0, closed = 0, canceled = 0;
  face.stream = { getTracks: () => [{ stop: () => stopped++ }] };
  face.detector = { close: () => closed++ };
  face.video.cancelVideoFrameCallback = () => canceled++;
  face._videoCallback = 3;
  face.stop();
  assert.equal(stopped, 1);
  assert.equal(closed, 1);
  assert.equal(canceled, 1);
  assert.equal(face.video.srcObject, null);
  assert.equal(face.running, false);
});

test('camera play failure releases acquired camera', async () => {
  let stopped = false;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => { stopped = true; } }] }) } },
  });
  const face = new FaceTracker({ video: { play: async () => { throw new Error('play failed'); } } });
  await assert.rejects(face.start(), /play failed/);
  assert.equal(stopped, true);
  assert.equal(face.video.srcObject, null);
});

test('canceling while camera permission is pending disposes late stream', async () => {
  let resolve, stopped = false;
  globalThis.navigator.mediaDevices.getUserMedia = () => new Promise((r) => { resolve = r; });
  const face = new FaceTracker({ video: {} });
  const start = face.start();
  face.stop();
  resolve({ getTracks: () => [{ stop: () => { stopped = true; } }] });
  await start;
  assert.equal(stopped, true);
  assert.equal(face.running, false);
});

test('pointer smoothing has equal response at 30 and 120 Hz', () => {
  const a = new PointerTracker(), b = new PointerTracker();
  a._target.x = b._target.x = 0.42;
  for (let i = 0; i < 30; i++) a.update(1 / 30);
  for (let i = 0; i < 120; i++) b.update(1 / 120);
  assert.ok(Math.abs(a.pose.x - b.pose.x) < 1e-9);
});

test('tilt resets its baseline after orientation changes', () => {
  globalThis.window = {};
  globalThis.screen = { orientation: { angle: 0 } };
  const tilt = new TiltTracker();
  tilt._onOrient({ beta: 40, gamma: 0 });
  tilt._onOrient({ beta: 40, gamma: 10 });
  assert.ok(tilt.pose.x > 0);
  screen.orientation.angle = 90;
  tilt._onOrient({ beta: 40, gamma: 10 });
  assert.equal(tilt.pose.x, 0);
});
