import test from 'node:test';
import assert from 'node:assert/strict';
import { FaceTracker, PointerTracker, TiltTracker } from '../js/tracking.js';

const detection = (x = 0.5, y = 0.4, width = 0.25) => ({
  boundingBox: { originX: (x - width / 2) * 640, originY: y * 480, width: width * 640, height: width * 480 },
  keypoints: [{ x: x - width / 5, y }, { x: x + width / 5, y }],
});
function tracker() {
  const statuses = [];
  const face = new FaceTracker({ video: { videoWidth: 640, videoHeight: 480 }, onStatus: s => statuses.push(s) });
  face.running = true;
  return { face, statuses };
}
function feed(face, det, start = 100, count = 31) {
  for (let i = 0; i < count; i++) face._ingest({ detections: [det] }, start + i * 33.34);
}

test('requires stable calibration before reporting tracking', () => {
  const { face, statuses } = tracker();
  feed(face, detection(), 100, 8);
  assert.equal(face.pose.ok, false);
  assert.equal(face.status, 'calibrating');
  feed(face, detection(), 400);
  assert.equal(face.pose.ok, true);
  assert.ok(Math.abs(face.pose.x) < 1e-6);
  assert.ok(Math.abs(face.pose.z - 1) < 1e-6);
  assert.deepEqual(statuses, ['calibrating', 'tracking']);
});
test('mirrored camera right/up and near/far have correct signs and bounded range', () => {
  const { face } = tracker();
  feed(face, detection());
  feed(face, detection(0.42, 0.34, 0.3), 1200, 90);
  assert.ok(face.pose.x > 0, 'moving right in the real world moves left in raw camera pixels');
  assert.ok(face.pose.y > 0);
  assert.ok(face.pose.z < 1 && face.pose.z >= 0.8);
  feed(face, detection(0.52, 0.44, 0.18), 4500, 90);
  assert.ok(face.pose.z > 1 && face.pose.z <= 1.3);
  assert.ok(Math.abs(face.pose.x) <= 0.55 && Math.abs(face.pose.y) <= 0.4);
});
test('face loss invalidates pose and reacquisition restores it without automatic recenter', () => {
  const { face } = tracker(); feed(face, detection());
  const neutral = face.neutral;
  face._ingest({ detections: [] }, 2100);
  assert.equal(face.pose.ok, false);
  assert.equal(face.status, 'searching');
  feed(face, detection(), 2200, 1);
  assert.equal(face.pose.ok, true);
  assert.equal(face.neutral, neutral);
  face.recenter();
  assert.equal(face.pose.ok, false);
  assert.equal(face.neutral, null);
  assert.equal(face.fx.x, null);
});
test('multiple faces keep the existing viewer when result order changes', () => {
  const { face } = tracker(); feed(face, detection());
  face._ingest({ detections: [detection(0.8), detection(0.5)] }, 1200);
  assert.ok(Math.abs(face.pose.x) < 1e-6);
});
test('stop releases stream, detector, video and calibration', () => {
  const { face } = tracker(); let stopped = 0, closed = 0, canceled = 0;
  face.stream = { getTracks: () => [{ stop: () => stopped++ }] };
  face.detector = { close: () => closed++ };
  face.video.cancelVideoFrameCallback = () => canceled++;
  face._videoCallback = 3;
  face.stop();
  assert.equal(stopped, 1); assert.equal(closed, 1); assert.equal(canceled, 1);
  assert.equal(face.video.srcObject, null); assert.equal(face.running, false);
});
test('camera play failure releases acquired camera', async () => {
  let stopped = false;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => { stopped = true; } }] }) } } });
  const face = new FaceTracker({ video: { play: async () => { throw new Error('play failed'); } } });
  await assert.rejects(face.start(), /play failed/);
  assert.equal(stopped, true); assert.equal(face.video.srcObject, null);
});
test('canceling while camera permission is pending disposes late stream', async () => {
  let resolve, stopped = false;
  globalThis.navigator.mediaDevices.getUserMedia = () => new Promise(r => { resolve = r; });
  const face = new FaceTracker({ video: {} });
  const start = face.start(); face.stop();
  resolve({ getTracks: () => [{ stop: () => { stopped = true; } }] });
  await start;
  assert.equal(stopped, true); assert.equal(face.running, false);
});
test('pointer smoothing has equal response at 30 and 120 Hz', () => {
  const a = new PointerTracker(), b = new PointerTracker();
  a._target.x = b._target.x = 0.28;
  for (let i = 0; i < 30; i++) a.update(1 / 30);
  for (let i = 0; i < 120; i++) b.update(1 / 120);
  assert.ok(Math.abs(a.pose.x - b.pose.x) < 1e-9);
});
test('tilt resets its baseline after orientation changes', () => {
  globalThis.window = {}; globalThis.screen = { orientation: { angle: 0 } };
  const tilt = new TiltTracker();
  tilt._onOrient({ beta: 40, gamma: 0 });
  tilt._onOrient({ beta: 40, gamma: 10 });
  assert.ok(tilt.pose.x > 0);
  screen.orientation.angle = 90;
  tilt._onOrient({ beta: 40, gamma: 10 });
  assert.equal(tilt.pose.x, 0);
});
