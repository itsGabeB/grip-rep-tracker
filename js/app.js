/**
 * ==========================================
 * CONFIGURATION & STATE
 * ==========================================
 */
const videoElement = document.getElementById('input_video');
const canvasElement = document.getElementById('output_canvas');
const canvasCtx = canvasElement.getContext('2d');
const loader = document.getElementById('loader');

// UI Elements
const els = {
    conf: document.getElementById('conf-val'),
    handState: document.getElementById('hand-state'),
    fingerReps: document.getElementById('finger-reps'),
    fingerDist: document.getElementById('finger-dist'),
    gripperState: document.getElementById('gripper-state'),
    gripperReps: document.getElementById('gripper-reps'),
    gripperDist: document.getElementById('gripper-dist'),
    fingerThresh: document.getElementById('finger-thresh'),
    gripperThresh: document.getElementById('gripper-thresh'),
    fingerThreshLabel: document.getElementById('finger-thresh-label'),
    gripperThreshLabel: document.getElementById('gripper-thresh-label'),
    modeSelect: document.getElementById('measure-mode')
};

/**
 * Measurement modes.
 *
 * "world" (default): distances are measured on MediaPipe's *world* landmarks,
 *   which are 3D and in metres, centred on the hand. Each distance is then
 *   divided by palm length (wrist -> middle-finger MCP), giving a unitless
 *   ratio. That ratio does not change when the hand moves toward or away
 *   from the camera, when the hand rotates, with the video's aspect ratio,
 *   or between people with bigger or smaller hands.
 *
 * "image" (original method): 2D distances in normalised image coordinates.
 *   Kept so the same clips can be run through both methods and compared.
 *
 * `buffer` is the hysteresis gap: a rep only completes once the value rises
 * above threshold + buffer, so jitter around the threshold can't double-count.
 *
 * The "world" defaults are estimates from typical hand proportions, not
 * measured values. Tune them using the live Finger/Gripper Dist readouts.
 */
const MODES = {
    world: {
        finger:  { min: 0.2,  max: 1.5, step: 0.01, value: 0.6,  buffer: 0.1  },
        gripper: { min: 0.8,  max: 1.6, step: 0.01, value: 1.15, buffer: 0.05 }
    },
    image: {
        finger:  { min: 0.05, max: 0.4, step: 0.01, value: 0.15, buffer: 0.03 },
        gripper: { min: 0.02, max: 0.3, step: 0.01, value: 0.12, buffer: 0.02 }
    }
};
let measurementMode = 'world';

// State Variables
let isWebcam = false;
let isVideoFile = false;
let showDebug = false;

// Analytics State
const analytics = {
    finger: { count: 0, isClosed: false },
    gripper: { count: 0, isSqueezed: false },
    confidence: 0
};

// Data Logging
let repLogs = [];

/**
 * ==========================================
 * MEDIAPIPE SETUP
 * ==========================================
 */
loader.style.display = "block";

const hands = new Hands({locateFile: (file) => {
    return `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`;
}});

hands.setOptions({
    maxNumHands: 1,
    modelComplexity: 1,
    minDetectionConfidence: 0.5,
    minTrackingConfidence: 0.5
});

hands.onResults(onResults);

/**
 * ==========================================
 * MAIN PROCESSING LOOP
 * ==========================================
 */
function onResults(results) {
    loader.style.display = "none";

    canvasCtx.save();
    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);
    canvasCtx.drawImage(results.image, 0, 0, canvasElement.width, canvasElement.height);

    if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
        // Image landmarks: normalised [0,1] screen coords, used for drawing.
        const landmarks = results.multiHandLandmarks[0];
        // World landmarks: 3D, metres, hand-centred. Used for measuring.
        const worldLandmarks = results.multiHandWorldLandmarks
            ? results.multiHandWorldLandmarks[0]
            : null;
        const handedness = results.multiHandedness[0];

        // Update Confidence
        analytics.confidence = handedness.score;
        els.conf.innerText = analytics.confidence.toFixed(2);

        // Draw Skeleton
        drawConnectors(canvasCtx, landmarks, HAND_CONNECTIONS, {color: '#00ff9d', lineWidth: 2});
        drawLandmarks(canvasCtx, landmarks, {color: '#ffffff', lineWidth: 1, radius: 3});

        // Run Logic
        const metrics = computeMetrics(landmarks, worldLandmarks);
        countFingerReps(metrics.finger);
        countGripperReps(metrics.gripper);

        // Draw Visuals (always in image space so it lines up with the video)
        drawGripperOverlay(gripperHandles(landmarks), metrics.gripper);
    } else {
        analytics.confidence = 0;
        els.conf.innerText = "0.00";
    }
    canvasCtx.restore();
}

/**
 * ==========================================
 * MEASUREMENT
 * ==========================================
 */

/**
 * Returns { finger, gripper } for the current measurement mode.
 *   finger  – average fingertip-to-palm-centre distance (small = fist)
 *   gripper – wrist-to-PIP-joints distance (small = squeezed)
 */
function computeMetrics(imageLandmarks, worldLandmarks) {
    if (measurementMode === 'world') {
        if (!worldLandmarks) {
            // Older MediaPipe builds don't return world landmarks.
            alert("This MediaPipe version doesn't provide world landmarks. Switching to Image (2D) mode.");
            setMeasurementMode('image');
        } else {
            const palmLength = distance3D(worldLandmarks[0], worldLandmarks[9]);
            return {
                finger: fingerSpread(worldLandmarks, distance3D) / palmLength,
                gripper: gripperSpan(worldLandmarks, distance3D) / palmLength
            };
        }
    }
    return {
        finger: fingerSpread(imageLandmarks, distance2D),
        gripper: gripperSpan(imageLandmarks, distance2D)
    };
}

function fingerSpread(landmarks, dist) {
    // Palm Center: Avg of Wrist(0), IndexMCP(5), PinkyMCP(17)
    const palmCenter = averagePoint(landmarks, [0, 5, 17]);
    const tips = [4, 8, 12, 16, 20];
    let totalDist = 0;
    tips.forEach(idx => { totalDist += dist(landmarks[idx], palmCenter); });
    return totalDist / tips.length;
}

function gripperHandles(landmarks) {
    // Back Handle: Wrist (0). Front Handle: Avg of PIPs (6, 10, 14, 18)
    return {
        back: landmarks[0],
        front: averagePoint(landmarks, [6, 10, 14, 18])
    };
}

function gripperSpan(landmarks, dist) {
    const h = gripperHandles(landmarks);
    return dist(h.front, h.back);
}

/**
 * ==========================================
 * REPETITION LOGIC & LOGGING
 * ==========================================
 */

function logRep(type, count, threshold) {
    const timestamp = isVideoFile ? `Video Time: ${videoElement.currentTime.toFixed(2)}s` : new Date().toISOString();

    repLogs.push({
        timestamp: timestamp,
        type: type,
        count: count,
        confidence: analytics.confidence.toFixed(4),
        threshold: threshold,
        mode: measurementMode
    });

    console.log(`Logged ${type} Rep #${count}`);
}

function countFingerReps(value) {
    const threshold = parseFloat(els.fingerThresh.value);
    const buffer = MODES[measurementMode].finger.buffer;

    els.fingerDist.innerText = value.toFixed(3);

    if (value < threshold) {
        if (!analytics.finger.isClosed) {
            analytics.finger.isClosed = true;
            els.handState.innerText = "CLOSED";
            els.handState.style.color = "var(--danger)";
        }
    } else if (value > (threshold + buffer)) {
        if (analytics.finger.isClosed) {
            analytics.finger.isClosed = false;
            analytics.finger.count++;
            els.fingerReps.innerText = analytics.finger.count;
            els.handState.innerText = "OPEN";
            els.handState.style.color = "white";

            // LOG DATA
            logRep("Finger", analytics.finger.count, threshold);
        }
    }
}

function countGripperReps(value) {
    const threshold = parseFloat(els.gripperThresh.value);
    const buffer = MODES[measurementMode].gripper.buffer;

    els.gripperDist.innerText = value.toFixed(3);

    if (value < threshold) {
        if (!analytics.gripper.isSqueezed) {
            analytics.gripper.isSqueezed = true;
            els.gripperState.innerText = "SQUEEZED";
            els.gripperState.style.color = "var(--secondary)";
        }
    } else if (value > (threshold + buffer)) {
        if (analytics.gripper.isSqueezed) {
            analytics.gripper.isSqueezed = false;
            analytics.gripper.count++;
            els.gripperReps.innerText = analytics.gripper.count;
            els.gripperState.innerText = "RELEASED";
            els.gripperState.style.color = "#888";

            // LOG DATA
            logRep("Gripper", analytics.gripper.count, threshold);
        }
    }
}

/**
 * ==========================================
 * CSV EXPORT FUNCTIONALITY
 * ==========================================
 */
function exportCSV() {
    if (repLogs.length === 0) {
        alert("No reps detected yet to export.");
        return;
    }

    // CSV Header
    let csvContent = "data:text/csv;charset=utf-8,";
    csvContent += "Timestamp,Rep Type,Rep Count,Confidence,Threshold Used,Measurement Mode\r\n";

    // CSV Rows
    repLogs.forEach(function(row) {
        let rowStr = `${row.timestamp},${row.type},${row.count},${row.confidence},${row.threshold},${row.mode}`;
        csvContent += rowStr + "\r\n";
    });

    // Download Trigger
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);

    // Filename with Date
    const dateStr = new Date().toISOString().slice(0,10);
    link.setAttribute("download", `rep_analytics_${dateStr}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

/**
 * ==========================================
 * RENDERING & UTILS
 * ==========================================
 */
function drawGripperOverlay(handles, value) {
    const w = canvasElement.width;
    const h = canvasElement.height;

    canvasCtx.beginPath();
    canvasCtx.moveTo(handles.back.x * w, handles.back.y * h);
    canvasCtx.lineTo(handles.front.x * w, handles.front.y * h);
    canvasCtx.strokeStyle = "rgba(0, 184, 255, 0.8)";
    canvasCtx.lineWidth = 4;
    canvasCtx.stroke();

    drawPoint(handles.back, "orange", 6);
    drawPoint(handles.front, "cyan", 6);

    if (showDebug) {
        const midX = (handles.back.x + handles.front.x) / 2;
        const midY = (handles.back.y + handles.front.y) / 2;
        canvasCtx.fillStyle = "white";
        canvasCtx.font = "16px Arial";
        canvasCtx.fillText(`Dist: ${value.toFixed(2)}`, midX * w + 10, midY * h);
    }
}

function drawPoint(pt, color, size) {
    canvasCtx.beginPath();
    canvasCtx.arc(pt.x * canvasElement.width, pt.y * canvasElement.height, size, 0, 2 * Math.PI);
    canvasCtx.fillStyle = color;
    canvasCtx.fill();
}

function averagePoint(landmarks, indices) {
    let x = 0, y = 0, z = 0;
    indices.forEach(i => { x += landmarks[i].x; y += landmarks[i].y; z += landmarks[i].z || 0; });
    const n = indices.length;
    return { x: x / n, y: y / n, z: z / n };
}

function distance2D(p1, p2) {
    return Math.hypot(p1.x - p2.x, p1.y - p2.y);
}

function distance3D(p1, p2) {
    return Math.hypot(p1.x - p2.x, p1.y - p2.y, p1.z - p2.z);
}

function resetCounters() {
    analytics.finger.count = 0;
    analytics.finger.isClosed = false;
    analytics.gripper.count = 0;
    analytics.gripper.isSqueezed = false;

    repLogs = []; // Clear logs

    els.fingerReps.innerText = "0";
    els.gripperReps.innerText = "0";
}

function toggleDebug() { showDebug = !showDebug; }

/**
 * ==========================================
 * MEASUREMENT MODE & SLIDERS
 * ==========================================
 */
function applySliderConfig(slider, cfg) {
    slider.min = cfg.min;
    slider.max = cfg.max;
    slider.step = cfg.step;
    slider.value = cfg.value;
}

function updateSliderLabels() {
    const m = MODES[measurementMode];
    els.fingerThreshLabel.innerText =
        `Finger Close Threshold: ${parseFloat(els.fingerThresh.value).toFixed(2)} (${m.finger.min}–${m.finger.max})`;
    els.gripperThreshLabel.innerText =
        `Gripper Squeeze Threshold: ${parseFloat(els.gripperThresh.value).toFixed(2)} (${m.gripper.min}–${m.gripper.max})`;
}

function setMeasurementMode(mode) {
    measurementMode = mode;
    els.modeSelect.value = mode;
    // Thresholds mean different things in each mode, so swap ranges/defaults
    // and start the count over.
    applySliderConfig(els.fingerThresh, MODES[mode].finger);
    applySliderConfig(els.gripperThresh, MODES[mode].gripper);
    updateSliderLabels();
    resetCounters();
}

els.fingerThresh.addEventListener('input', updateSliderLabels);
els.gripperThresh.addEventListener('input', updateSliderLabels);
setMeasurementMode(measurementMode);

/**
 * ==========================================
 * INPUT HANDLING
 * ==========================================
 */
const camera = new Camera(videoElement, {
    onFrame: async () => {
        if(isWebcam) await hands.send({image: videoElement});
    },
    width: 1280, height: 720
});

function startWebcam() {
    isWebcam = true;
    isVideoFile = false;
    videoElement.pause();
    videoElement.src = "";
    resetCounters();
    camera.start();
    canvasElement.width = 1280;
    canvasElement.height = 720;
}

document.getElementById('file-upload').addEventListener('change', function(e) {
    const file = e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    videoElement.src = url;
    videoElement.load();
    isWebcam = false;
    isVideoFile = true;
    resetCounters();
    videoElement.onloadeddata = () => {
        canvasElement.width = videoElement.videoWidth;
        canvasElement.height = videoElement.videoHeight;
        videoElement.play();
        processVideoFile();
    };
});

function processVideoFile() {
    if (!isVideoFile) return;
    function step() {
        if (!isVideoFile) return;
        if (!videoElement.paused && !videoElement.ended) {
            hands.send({image: videoElement}).then(() => requestAnimationFrame(step));
        } else {
            requestAnimationFrame(step);
        }
    }
    step();
}
