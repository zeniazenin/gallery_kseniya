# Kseniya Galper — Paintings

A showcase site: eight paintings, each hanging in its own **3D Gaussian Splat**
room rendered in Three.js via **SparkJS**. The screen behaves like a physical
window — with the camera on, on-device 3D eye-position tracking drives a
physically scaled off-axis projection so leaning left, right, up, down, or
closer reveals true depth parallax and occlusion around the architecture and
artwork. All text sits flat on the front glass over the room.

## Run it

The site is static, but it must be served over HTTP (ES modules, WebWorkers,
and the camera do not work from `file://`). Any of these works from this folder:

    serve.cmd                      (Windows — uses Python, falls back to Node)
    python -m http.server 8080
    npx serve .

Then open <http://localhost:8080>. Camera access needs `localhost` or HTTPS, so
when you deploy, use a host with HTTPS (GitHub Pages, Netlify, Cloudflare
Pages, Vercel — deploy the `dist/` folder produced by `npm run build`).

## Controls

| Input                        | Action                                   |
|------------------------------|------------------------------------------|
| ← → / scroll / swipe         | previous / next room                     |
| Click a dot, or the wordmark | jump to a room / back to the first       |
| C                            | turn head tracking on or off             |
| R                            | re-centre head tracking                  |
| M                            | flip webcam horizontal mirror            |
| Esc                          | close the About panel                    |
| `#3` in the URL              | deep link to room 3                      |

Without the camera the view follows the cursor on desktop and the gyroscope on
phones.

## Architecture

### 3D Gaussian Splat rooms (`SparkJS`)
Each room interior (`rooms/room1.spz` – `rooms/room8.spz`) is a compressed 3D
Gaussian Splat (SPZ v3) reconstructed from the architectural room renders in
`rooms/originals/` via Apple's SHARP monocular view-synthesis model and
transcoded with SparkJS.

* `SparkRenderer` renders the active `SplatMesh` with WebGL2 depth-buffer
  integration alongside real lit Three.js 3D meshes (`MeshStandardMaterial`)
  for each oil-on-wood painting, recessed floater frame, suspension cables,
  and grounded contact shadow.
* Each room entry in `js/gallery-data.js` stores its measured metric geometry
  (`fNorm`, `nearZ`, `backWallZ`, `floorY`, `ceilingY`, `wallBox`) and
  room-matched directional/hemisphere lighting so the splat aligns cleanly
  behind the screen plane (`z = 0`) with ~26% peripheral overscan and zero
  black edge borders during parallax.
* Neighbouring `.spz` payloads are prefetched in memory while active GPU
  `SplatMesh` instances are bounded by an LRU cache (`MAX_ACTIVE_SPLATS = 3`).

### Off-axis projection & head tracking (`MediaPipe FaceLandmarker`)
* Uses vendored MediaPipe Tasks Vision with **FaceLandmarker** (478 3D face
  landmarks, falling back to BlazeFace `FaceDetector` if unavailable), running
  entirely on-device.
* Tracks the midpoint of the iris centers (landmarks `468`, `473`) for sub-pixel
  eye-position stability and computes depth from **3D yaw-invariant
  inter-ocular distance** (eliminating fake zoom when turning your head).
* Uses exact pinhole back-projection around the webcam optical center
  `(0.5, 0.5)` with webcam aspect compensation before subtracting the
  calibrated neutral position — eliminating phantom lateral/vertical drift
  when leaning closer or farther, and producing exact 1:1 X/Y isotropy in
  physical screen-width units.
* Feeds a responsive single-stage One Euro filter directly into a Kooima
  off-axis asymmetric frustum anchored at `z = 0`.

## Edit the content

Everything editable lives in `js/gallery-data.js`:

* `ARTIST` — name, statement (About panel), Instagram link.
* `WORKS` — one entry per painting: `title`, `display` (`wall` or `suspended`
  with `depth` and `scale`), `medium`, optional `year`/`size`, painting
  `image`, and the `room` block (`splat`, measured bounds, `light`, `frame`).

## Files

    index.html            page, import map + flat text layer
    css/style.css         typography and layout
    js/app.js             SparkJS splat rooms, lit paintings, off-axis projection
    js/tracking.js        FaceLandmarker / pointer / tilt head tracking
    js/gallery-data.js    works, measured room metrics, per-room lighting
    Paintings/            the artwork
    rooms/                compressed 3DGS .spz rooms (+ jpg previews, originals, prompts)
    vendor/three          three.js r180 + Pass.js addon (local copy, no CDN)
    vendor/spark          @sparkjsdev/spark 2.4.0 (local copy, no CDN)
    vendor/mediapipe      MediaPipe Tasks Vision WASM runtime
    vendor/models         face_landmarker.task (+ blaze_face_short_range.tflite fallback)

## Privacy

Face landmark detection runs entirely in the browser with local vendored models.
No video frames are uploaded or stored; the video element is hidden and the
camera stream is released when tracking is turned off.

## Verification & build

* `npm test` runs unit tests in `tests/tracking.test.mjs` covering calibration,
  mirrored signs, pinhole lean-in drift elimination, yaw-invariant 3D IPD
  depth, mirror toggling, legacy BlazeFace fallback, face loss/recovery,
  multi-face locking, camera cleanup, pointer smoothing, and tilt orientation.
* `tests/vision.html` verifies local WASM + `face_landmarker.task` inference
  in the browser without requesting camera access.
* `npm run build` prepares the deployable static output in `dist/`.
