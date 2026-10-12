# Kseniya Galper — Paintings

A showcase site: eight paintings, each hanging in its own 3D room. The screen
behaves like a window — with the camera on, the viewer's head position drives
the perspective, so leaning left reveals the right wall, moving closer widens
the view, and each artwork is either mounted to its wall or suspended within the room.
All text sits flat on the screen, over the room.

## Run it

The site is static, but it must be served over HTTP (ES modules and the camera
do not work from `file://`). Any of these works from this folder:

    serve.cmd                      (Windows — uses Python, falls back to Node)
    python -m http.server 8080
    npx serve .

Then open <http://localhost:8080>. Camera access needs `localhost` or HTTPS, so
when you deploy, use a host with HTTPS (GitHub Pages, Netlify, Cloudflare
Pages, Vercel — just upload this folder as-is; no build step).

## Controls

| Input                       | Action                                   |
|-----------------------------|------------------------------------------|
| ← → / scroll / swipe        | previous / next room                     |
| Click a dot, or the wordmark| jump to a room / back to the first       |
| C                           | turn head tracking on or off             |
| R                           | re-centre head tracking                  |
| Esc                         | close the About panel                    |
| `#3` in the URL             | deep link to room 3                      |

Without the camera the view follows the cursor on desktop and the gyroscope on
phones.

## Edit the content

Everything editable lives in `js/gallery-data.js`:

* `ARTIST` — name, statement (About panel), Instagram link.
* `WORKS` — one entry per painting: `title`, `medium`, optional `year`,
  the painting `image`, and the `room` block.

  The titles are working titles I gave the pieces — replace them with the real
  ones. Add `year: '2021'` or `size: '36 × 48 in'` and it shows under the title.

To add a painting: drop the file in `Paintings/`, generate a room (see
`rooms/PROMPTS.md`), add an entry. Order in the array is the order in the site.

### Room geometry

Each room picture is wrapped onto a real box (back wall, floor, ceiling, two
side walls) by re-projecting it from the point it was "photographed" from.
Two numbers in each `room` block tell the engine how:

* `vp: [x, y]` — the vanishing point in the picture (fractions, y from the top).
* `wall: [left, top, right, bottom]` — the back wall's rectangle in the picture.

Those were measured by eye for the eight generated rooms. If you regenerate a
room and the walls look bent at the corners when you move, nudge these.

### Tuning the effect

In `js/app.js`:

* Per-work `display` in `js/gallery-data.js` chooses `wall` or `suspended`.
  Suspended works have a `depth` fraction (0 = window, 1 = back wall) and all
  works have a `scale`. The Veil, Evening, Headwind and Yellow hang on cables;
  Blue Kimono, Red Dress, Signal and Green Sofa are wall-mounted.
* `HFOV` (70) — the assumed field of view of the room pictures.
* In `js/tracking.js`, `FaceTracker.gain` scales how far the view moves per
  unit of head movement (x, y) — raise for a stronger effect.

## Files

    index.html            page + text layer
    css/style.css         typography and layout
    js/app.js             3D rooms, projection, navigation
    js/tracking.js        head tracking (camera / cursor / tilt)
    js/gallery-data.js    content
    Paintings/            the artwork
    rooms/                generated interiors (+ originals, + prompts)
    vendor/three          three.js r180 (local copy, no CDN)
    vendor/mediapipe      MediaPipe Tasks Vision (face detector, runs on-device)
    vendor/models         BlazeFace short-range model

## Privacy

Face detection runs entirely in the browser with a local model. No frames are
uploaded or stored; the video element is hidden and discarded when tracking is
turned off.

## Tracking behavior and verification

The local BlazeFace model finds a face and its two eye keypoints. Their midpoint
estimates viewer position; this is head/eye-position tracking, **not gaze tracking**.
Distance is estimated from face width, so turning far sideways can affect depth.
Camera tracking waits for at least 800 ms of stable samples and offers a Recenter
button (or R). Lost faces ease back to neutral; camera failures release the stream.
Motion is bounded to avoid stretching the photographed interiors. Reduced-motion
preferences reduce parallax and remove room-transition animation.

Run `npm test` for synthetic tests of calibration, motion direction and distance,
face loss/recovery, multiple faces, camera failure/cancellation and cleanup,
frame-rate-independent smoothing, and phone rotation. These tests do not replace
a live camera check with a person in front of the deployed browser.

## Sites deployment

The Site identity is saved in `.openai/hosting.json`. `npm run build` copies runtime
files into `dist/`, excluding original room PNGs and development documentation.
Publication uses the Sites source workflow to push the exact source and package
that static output. New publication is private to the owner by default.
