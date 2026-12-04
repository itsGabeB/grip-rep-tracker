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

1. Click **📷 Webcam** or **📹 Upload Video**.
2. Hold your hand in view. The skeleton overlay shows what's being tracked.
3. To count gripper reps, attach three small strips of the same bright-colored tape to the gripper: one near the hinge and one on each handle. Click **🎯 Calibrate Tape**, then click one of the strips in the video. The app samples its color and looks for all three strips near the tracked hand. The calibration is saved in this browser. The orange → cyan V overlay shows the tracked handles.
4. Choose a **Gripper Source**:
   - **Hand landmarks** *(default)* – uses the wrist-to-finger-joints distance. A calibrated, visible gripper is still required for gripper reps to count.
   - **V angle (tape)** – uses the opening angle between the two gripper handles. This also requires the tape markers to be visible.
   Gripper reps pause while the gripper is not detected.
5. Pick a **Measurement Mode**:
   - **World 3D (palm-normalised)** *(default)* – measures on MediaPipe's 3D world landmarks and divides by palm length (wrist → middle-finger knuckle). The values are ratios, so they stay the same when you move closer to or farther from the camera, rotate your hand, use a different video shape, or have bigger/smaller hands.
   - **Image 2D (original)** – the first version's method: 2D distances in normalised screen coordinates. Kept so the same clips can be compared under both methods.
   Switching modes resets the counters, because the thresholds mean different things in each mode.
6. Adjust the sliders if reps aren't being counted:
   - **Finger Close Threshold** – how small the average fingertip-to-palm distance must get to count as "closed"
   - **Gripper Squeeze Threshold** – how small the landmark distance must get, or how small the V angle must get, to count as "squeezed." The live readouts show the current values; set each threshold between the open and closed values.
7. Turn on **Debug Overlay** to show gripper measurements and detected tape markers.
8. Click **🔄 Reset Reps** to clear the counters and rep log, or **⬇️ Export CSV** to download the log.

### CSV columns

| Column | Meaning |
|---|---|
| Timestamp | ISO time (webcam) or `Video Time: N.NNs` (uploaded video) |
| Rep Type | `Finger` or `Gripper` |
| Rep Count | Running count for that rep type |
| Confidence | MediaPipe handedness score at the moment of the rep |
| Threshold Used | Slider value when the rep was counted |
| Measurement Mode | `world` or `image` |
| Gripper Source | `landmarks` or `angle` for gripper reps; blank for finger reps |

## Project structure

```
.
├── index.html      # Page layout: panels, buttons, sliders
├── css/
│   └── styles.css  # All styling
└── js/
    ├── app.js      # MediaPipe setup, rep-counting logic, CSV export, input handling
    └── marker-tracker.js # Colored-tape detection and gripper tracking
```

`js/app.js` is organised into sections (Configuration & State, MediaPipe Setup, Main Processing Loop, Measurement, Repetition Logic, CSV Export, Rendering, Measurement Mode & Sliders, Input Handling), so partners can split work by section.

## Working together

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch / pull-request workflow.

## Known issues / ideas for next steps

- The World 3D default thresholds are estimates from typical hand proportions and still need tuning on real clips.
- Gripper tracking depends on bright tape, lighting, and the markers remaining visible. Occlusion or similar colors in the background can affect detection.
- The landmark-based gripper measurement changes less in 3D than the finger measurement does, because bending at the knuckles mostly moves those joints sideways rather than closer to the wrist. Joint bend angles might be a stronger signal.
- Only one hand is tracked (`maxNumHands: 1`).
- Uploaded video is processed at playback speed, so fast reps can be missed on slower machines.
