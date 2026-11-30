# CV Analytics: Grip Rep Tracker

A browser-based computer-vision tool that uses [MediaPipe Hands](https://developers.google.com/mediapipe/solutions/vision/hand_landmarker) to track a hand from a webcam or uploaded video and count two kinds of reps:

- **Finger reps** – full open → close → open cycles of the hand
- **Gripper reps** – squeezes of a hand gripper, estimated from the distance between the wrist and the middle finger joints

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
2. Hold your hand (or gripper) in view. The skeleton overlay shows what's being tracked; the orange → cyan line is the estimated gripper span.
3. Pick a **Measurement Mode** (top right):
   - **World 3D (palm-normalised)** *(default)* – measures on MediaPipe's 3D world landmarks and divides by palm length (wrist → middle-finger knuckle). The values are ratios, so they stay the same when you move closer to or farther from the camera, rotate your hand, use a different video shape, or have bigger/smaller hands.
   - **Image 2D (original)** – the first version's method: 2D distances in normalised screen coordinates. Kept so the same clips can be compared under both methods.
   Switching modes resets the counters, because the thresholds mean different things in each mode.
4. Adjust the sliders if reps aren't being counted:
   - **Finger Close Threshold** – how small the average fingertip-to-palm distance must get to count as "closed"
   - **Gripper Squeeze Threshold** – how small the wrist-to-knuckle distance must get to count as "squeezed"
   The **Finger Dist** and **Gripper Dist** readouts show the live values, so set each threshold between the open and closed values you see.
5. Turn on **Debug Overlay** to also draw the gripper value on the video.
6. Click **⬇️ Export CSV** to download the rep log.

### CSV columns

| Column | Meaning |
|---|---|
| Timestamp | ISO time (webcam) or `Video Time: N.NNs` (uploaded video) |
| Rep Type | `Finger` or `Gripper` |
| Rep Count | Running count for that rep type |
| Confidence | MediaPipe handedness score at the moment of the rep |
| Threshold Used | Slider value when the rep was counted |
| Measurement Mode | `world` or `image` |

## Project structure

```
.
├── index.html      # Page layout: panels, buttons, sliders
├── css/
│   └── styles.css  # All styling
└── js/
    └── app.js      # MediaPipe setup, rep-counting logic, CSV export, input handling
```

`js/app.js` is organised into sections (Configuration & State, MediaPipe Setup, Main Processing Loop, Measurement, Repetition Logic, CSV Export, Rendering, Measurement Mode & Sliders, Input Handling), so partners can split work by section.

## Working together

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch / pull-request workflow.

## Known issues / ideas for next steps

- There's no **Reset** button. Counters only reset when switching to webcam, loading a new video, or changing measurement mode.
- The World 3D default thresholds are estimates from typical hand proportions and still need tuning on real clips.
- The gripper measurement (wrist → middle finger joints) changes less in 3D than the finger measurement does, because bending at the knuckles mostly moves those joints sideways rather than closer to the wrist. Joint bend angles might be a stronger signal.
- Only one hand is tracked (`maxNumHands: 1`).
- Uploaded video is processed at playback speed, so fast reps can be missed on slower machines.
