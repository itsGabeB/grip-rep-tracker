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
3. Adjust the sliders in the top right if reps aren't being counted:
   - **Finger Close Threshold** – how small the average fingertip-to-palm distance must get to count as "closed"
   - **Gripper Squeeze Threshold** – how small the wrist-to-knuckle distance must get to count as "squeezed"
4. Turn on **Debug Overlay** to see the live distance value on screen, which makes tuning easier.
5. Click **⬇️ Export CSV** to download the rep log.

### CSV columns

| Column | Meaning |
|---|---|
| Timestamp | ISO time (webcam) or `Video Time: N.NNs` (uploaded video) |
| Rep Type | `Finger` or `Gripper` |
| Rep Count | Running count for that rep type |
| Confidence | MediaPipe handedness score at the moment of the rep |
| Threshold Used | Slider value when the rep was counted |

## Project structure

```
.
├── index.html      # Page layout: panels, buttons, sliders
├── css/
│   └── styles.css  # All styling
└── js/
    └── app.js      # MediaPipe setup, rep-counting logic, CSV export, input handling
```

`js/app.js` is organised into sections (Configuration & State, MediaPipe Setup, Main Processing Loop, Repetition Logic, CSV Export, Rendering, Input Handling), so partners can split work by section.

## Working together

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch / pull-request workflow.

## Known issues / ideas for next steps

- `detectHandState()` runs twice per frame (once in `onResults`, once inside `countFingerReps`); the first call's result is unused.
- There's no **Reset** button. Counters only reset when switching to webcam or loading a new video.
- Gripper distance is measured in normalised image coordinates, so it changes with how close the hand is to the camera. Dividing by palm size (e.g. wrist → middle-finger MCP) would make thresholds more consistent.
- Only one hand is tracked (`maxNumHands: 1`).
- Uploaded video is processed at playback speed, so fast reps can be missed on slower machines.
