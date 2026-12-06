# CV Analytics: Grip Rep Tracker

A browser-based computer-vision tool that uses [MediaPipe Hands](https://developers.google.com/mediapipe/solutions/vision/hand_landmarker) to track a hand from a webcam or uploaded video and count two kinds of reps:

- **Finger reps** – full open → close → open cycles of the hand
- **Gripper reps** – squeezes of a hand gripper, measured either from hand landmarks or from the opening angle of colored tape markers attached to the gripper

Every completed rep is logged and can be downloaded as a CSV for analysis.

No build step, no install: it's plain HTML, CSS and JavaScript. MediaPipe loads from a CDN, so you need an internet connection.

## Running it

**Easiest:** open `index.html` in Chrome or Edge.

**If the webcam or video upload doesn't work that way**, serve the folder locally instead:

```bash
# from the project folder
python3 -m http.server 8000
# then open http://localhost:8000
```

**Live demo:** once GitHub Pages is turned on (Settings → Pages → Deploy from branch → `main` / root), the app runs at `https://<your-username>.github.io/<repo-name>/`. Pages uses HTTPS, which browsers require for webcam access.

## How to use

The video fills the left side of the window and nothing is drawn over it except the tracking overlay. Everything else is in the sidebar on the right, grouped into cards: **Input**, **Live Reps**, **Gripper Tape** and **Settings**, with **Reset Reps** and **Export CSV** pinned at the bottom. The two tabs at the top switch the app between modes:

- **Rep Counting** – finger reps and gripper reps, described below.
- **Grip Strength** – a closure test on an adjustable gripper, described in [Grip Strength mode](#grip-strength-mode).

1. Click **Webcam** or **Upload Video**.
2. Hold your hand in view. The skeleton overlay shows what's being tracked.
3. To count gripper reps, attach three small strips of the same bright-colored tape to the gripper: one near the hinge and one on each handle. Click **Calibrate Tape**, then click one of the strips in the video. The app samples its color and looks for all three strips near the tracked hand. The calibration is saved in this browser. Use a bright colour that doesn't resemble skin, such as neon green; orange is too close to skin tones and causes false detections. Place the two handle strips the same distance from the hinge, because the tracker identifies the hinge strip as the one equally far from both handle strips (it also remembers where the hinge was last frame, and uses the thumb-index web only as a tie-breaker). While all three strips are visible, an inverted V is drawn on the gripper, with its apex on the hinge strip and one arm to each handle strip. An arc and the live angle in degrees are shown at the hinge. The V is blue when released and red when squeezed.
4. Choose what the gripper is **measured by**:
   - **V angle (tape)** *(default)* – uses the opening angle of the V, in degrees, measured at the hinge strip between the two handle strips. It comes from the tape on the real gripper, so closing a fist without the gripper cannot change it.
   - **Hand landmarks** – uses the wrist-to-finger-joints distance. Holding a gripper keeps the fingers curled, so this value can stay below the threshold the whole time; V angle is usually more reliable.
   Either way, gripper reps only count while all three tape strips are tracked, including before the tape is calibrated.
   Gripper reps pause while the gripper is not detected.
5. Pick a **Measurement Mode**:
   - **World 3D (palm-normalised)** *(default)* – measures on MediaPipe's 3D world landmarks and divides by palm length (wrist → middle-finger knuckle). The values are ratios, so they stay the same when you move closer to or farther from the camera, rotate your hand, use a different video shape, or have bigger/smaller hands.
   - **Image 2D (original)** – the first version's method: 2D distances in normalised screen coordinates. Kept so the same clips can be compared under both methods.
   Switching modes resets the counters, because the thresholds mean different things in each mode.
6. Adjust the sliders if reps aren't being counted:
   - **Finger close threshold** – how small the average fingertip-to-palm distance must get to count as "closed"
   - **Gripper squeeze threshold** – how small the V angle (default **10°**, range 5–90°) or the landmark distance must get to count as "squeezed." A rep counts when the value rises back above the threshold plus a small buffer (4° for the angle), so the open angle must be at least that much above the threshold. If the state is stuck on SQUEEZED, the threshold is above your open reading, so lower it. The live readouts in the Live Reps cards show the current values; set each threshold between the open and closed values.
7. Turn on the **Debug overlay** switch to show the handle gap, the landmark-based estimate and yellow rings around every tape blob the tracker found near the hand.
8. Click **Reset Reps** to clear the counters and rep log, or **Export CSV** to download the log.

### CSV columns

| Column | Meaning |
|---|---|
| Timestamp | ISO time (webcam) or `Video Time: N.NNs` (uploaded video) |
| Rep Type | `Finger` or `Gripper` |
| Rep Count | Running count for that rep type |
| Confidence | MediaPipe handedness score at the moment of the rep |
| Threshold Used | Slider value when the rep was counted |
| Measurement Value | Measured value when the rep completed on release |
| Minimum Phase Value | Lowest measurement during the closed/squeezed phase |
| Measurement Source | `landmarks` or `angle` for gripper reps; `landmarks` for finger reps |
| Measurement Unit | `palm_ratio`, `normalized_image`, or `degrees` |
| Measurement Mode | `world` or `image` |

## Grip Strength mode

A camera cannot measure force, so this mode measures what it can see: whether the gripper's handles fully **close** at a setting you know. That is how adjustable grippers are rated (a "60 lb" setting is one you can only close with about 60 lb of grip), so the test is a ladder. Your estimated strength is the heaviest setting you can fully close.

1. Calibrate the tape as usual (it is shared with Rep Counting).
2. **Calibrate Range** with the gripper on its lightest setting: hold it open for 3 s, then squeeze it fully shut for 4 s. This records the V angle for "open" and "closed" and is saved in the browser.
3. Set the gripper to a known resistance, enter that **setting in lb** and the **hand**, then press **Start Attempt**. After a 3 s countdown you have 6 s to squeeze. The meter shows live closure (0% = open, 100% = fully shut).
4. An attempt counts as **Closed** if the V reached 90% of the way from open to closed and stayed there for 1 s. Losing sight of the tape breaks the hold. Otherwise it is logged as **Missed** with the peak closure reached, and the app turns that closure into a strength estimate (see below).
5. Step the setting up gradually. The **Results** card shows an estimated strength for each hand and a table of every attempt. **Export CSV** saves the attempts (setting, hand, peak closure, hold time, result, estimated strength, calibrated angles).

**How the estimate works.** If you fully close a setting, your strength is *at least* that setting, shown as `80+ lb`. If you stall part-way on a heavier setting, the spring is still pushing back with a known fraction of its rating at the closure you reached, so the app estimates `rating × closure`. Stalling at 54% closed on a 120 lb setting gives about `~65 lb`. Your reported strength is the best of all your attempts, so a closed 80 lb attempt beats a 65 lb partial estimate, while a closed 40 lb attempt is beaten by it.

The partial estimate assumes the spring's force rises in proportion to how far it is closed, with no force when open. Real springs have some preload, so the true force at partial closure is a bit higher and this estimate errs low (conservative). The assumption is the `PRELOAD_FRACTION` constant at the top of [js/grip-strength.js](js/grip-strength.js). It is a model, not a measurement, so treat `~` values as rough.

Limits: the result is only as accurate as the gripper's own rating (adjustable grippers are often 10–20% off) and has the resolution of its settings. The V angle is measured in 2D, so keep the camera in the same position between calibration and attempts. Rep counting is paused in this mode so heavy attempts don't add to the rep log. Warm up first, and don't jump straight to your heaviest setting.

## Project structure

```
.
├── index.html      # Page layout: panels, buttons, sliders
├── css/
│   └── styles.css  # All styling
└── js/
    ├── app.js      # MediaPipe setup, rep-counting logic, CSV export, input handling, mode switching
    ├── marker-tracker.js # Colored-tape detection and gripper tracking
    └── grip-strength.js  # Grip Strength closure test (pure logic, unit-tested)
```

`js/app.js` is organised into sections (Configuration & State, MediaPipe Setup, Main Processing Loop, Measurement, Repetition Logic, CSV Export, Rendering, Measurement Mode & Sliders, Input Handling), so partners can split work by section.

## Resources and attribution

### External libraries

- [MediaPipe Hands](https://developers.google.com/mediapipe/solutions/vision/hand_landmarker) provides hand landmark detection. The app loads its Hands, camera, and drawing utilities from the MediaPipe packages on [jsDelivr](https://www.jsdelivr.com/package/npm/@mediapipe/hands).

### Team implementation

- `js/app.js` handles landmark measurements, rep counting and hysteresis, webcam/video input, the interface, and CSV analytics/export.
- `js/marker-tracker.js` contains the project's colored-tape tracker: color calibration and HSV filtering, connected-component blob detection, hand-proximity filtering, hinge selection by shape/memory/hand-position cost, marker smoothing, and gripper V-angle measurement.
- `js/grip-strength.js` contains the grip-strength closure test: range calibration, the countdown and attempt state machine, hold-time scoring and per-hand strength estimates.
- `index.html` and `css/styles.css` define the interface and its styling.

The project uses MediaPipe for hand detection; the rep-counting logic and tape-marker tracking are implemented in the project code.

## Validation

Run the automated rep-logging regression checks with Node.js (no additional packages required):

```bash
node --test
```

Use a self-recorded clip with a manually counted number of reps. Start with a controlled clip, then repeat with one challenging condition at a time (for example, faster reps, a rotated hand, or dimmer lighting). Keep the thresholds and measurement settings noted for each run.

Compare detected counts with the manual count. Calculate **count error** as `|detected count - ground-truth count|`, and inspect the CSV timestamps to identify missed or extra reps even when the totals match. Report only results from runs you actually performed.

| Trial | Condition | Rep type | Ground truth | Detected | Count error | Notes |
|---|---|---|---:|---:|---:|---|
| 1 | Controlled | Finger |  |  |  |  |
| 1 | Controlled | Gripper |  |  |  |  |

## Working together

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch / pull-request workflow.

## Known issues / ideas for next steps

- The World 3D default thresholds are estimates from typical hand proportions and still need tuning on real clips.
- Gripper tracking depends on bright tape, lighting, and the markers remaining visible. Occlusion or similar colors in the background can affect detection; skin-like colours such as orange are a poor choice.
- Hinge selection relies on the handle strips being the same distance from the hinge. When the V opens near 60° the shape cue can't separate the three strips, so the choice falls back on last-frame memory and the thumb-index web.
- The V angle is measured in the 2D image, so tilting the gripper toward or away from the camera shifts it slightly. The 10° default threshold is an estimate; tune it from the live angle readout.
- The landmark-based gripper measurement changes less in 3D than the finger measurement does, because bending at the knuckles mostly moves those joints sideways rather than closer to the wrist. Joint bend angles might be a stronger signal.
- Only one hand is tracked (`maxNumHands: 1`).
- Uploaded video is processed at playback speed, so fast reps can be missed on slower machines.
