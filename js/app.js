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
    gripperDistLabel: document.getElementById('gripper-dist-label'),
    gripperSourceSelect: document.getElementById('gripper-source'),
    fingerThresh: document.getElementById('finger-thresh'),
    gripperThresh: document.getElementById('gripper-thresh'),
    fingerThreshLabel: document.getElementById('finger-thresh-label'),
    gripperThreshLabel: document.getElementById('gripper-thresh-label'),
    modeSelect: document.getElementById('measure-mode'),
    tapeStatus: document.getElementById('tape-status'),
    modeReps: document.getElementById('mode-reps'),
    modeStrength: document.getElementById('mode-strength'),
    tabReps: document.getElementById('tab-reps'),
    tabStrength: document.getElementById('tab-strength'),
    footReps: document.getElementById('foot-reps'),
    footStrength: document.getElementById('foot-strength'),
    strengthRange: document.getElementById('strength-range'),
    strengthCalBtn: document.getElementById('strength-cal-btn'),
    strengthLb: document.getElementById('strength-lb'),
    strengthHand: document.getElementById('strength-hand'),
    strengthStartBtn: document.getElementById('strength-start-btn'),
    strengthStatus: document.getElementById('strength-status'),
    strengthBar: document.getElementById('strength-bar'),
    strengthClosure: document.getElementById('strength-closure'),
    strengthEstRight: document.getElementById('strength-est-right'),
    strengthEstLeft: document.getElementById('strength-est-left'),
    strengthBasisRight: document.getElementById('strength-basis-right'),
    strengthBasisLeft: document.getElementById('strength-basis-left'),
    strengthTable: document.getElementById('strength-table')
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

/**
 * Gripper source: which number drives the gripper rep counter.
 *
 * "landmarks": wrist -> finger-joint distance from the hand skeleton,
 *   in whichever measurement mode is selected above.
 *
 * "angle" (default): the opening angle of the inverted V, in degrees, measured between
 *   the two handle tape strips as seen from the hinge strip. It comes from the
 *   tape on the real gripper, so closing a fist without the gripper can't move
 *   it. The angle doesn't depend on distance from the camera, but it does
 *   shift a little if the gripper is tilted toward or away from the camera.
 *   The default threshold is an estimate; set it between the open and
 *   squeezed values shown in the live readout.
 */
const ANGLE_CONFIG = { min: 5, max: 90, step: 1, value: 10, buffer: 4 };
let gripperSource = 'angle';

/** Slider range/default/hysteresis for the active gripper source. */
function gripperConfig() {
    return gripperSource === 'angle' ? ANGLE_CONFIG : MODES[measurementMode].gripper;
}

// State Variables
let isWebcam = false;
let isVideoFile = false;
let showDebug = false;

// Analytics State
const analytics = {
    finger: { count: 0, isClosed: false, minValue: null },
    gripper: { count: 0, isSqueezed: false, minValue: null },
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
    markerTracker.captureFrame(results.image, canvasElement.width, canvasElement.height);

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
        const gripper = markerTracker.track(landmarks, canvasElement.width, canvasElement.height);

        // Rep counting only runs in Rep Counting mode, so a strength attempt
        // against a heavy gripper can't add reps to the log.
        if (appMode === 'reps') {
            countFingerReps(metrics.finger);

            // Gripper reps only count while all three tape strips are tracked on the
            // gripper in the hand. Without calibration the tracker returns null, so
            // nothing counts until the tape has been calibrated.
            if (gripper) {
                countGripperReps(gripperSource === 'angle' ? gripper.angle : metrics.gripper);
            } else {
                pauseGripperCounting();
            }
        }

        // Grip Strength mode: the V angle drives the closure test.
        stepStrength(gripper ? gripper.angle : null);

        // Draw Visuals (always in image space so it lines up with the video)
        if (showDebug) drawGripperOverlay(gripperHandles(landmarks), metrics.gripper);

        // The V only appears while the taped gripper is in the hand.
        if (gripper) drawGripperV(gripper);
        updateTapeStatus(gripper, markerTracker.debugBlobs().length);
    } else {
        analytics.confidence = 0;
        els.conf.innerText = "0.00";
        if (appMode === 'reps') pauseGripperCounting();
        stepStrength(null);
        updateTapeStatus(null, 0);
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
    // Hinge (apex of the inverted V): the thumb-index web, avg of thumb MCP (2) and index MCP (5).
    // The hinge is only used for drawing; the rep metric still uses back <-> front.
    return {
        back: landmarks[0],
        front: averagePoint(landmarks, [6, 10, 14, 18]),
        hinge: averagePoint(landmarks, [2, 5])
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

function logRep(type, count, threshold, measurementValue, minimumValue) {
    const timestamp = isVideoFile ? `Video Time: ${videoElement.currentTime.toFixed(2)}s` : new Date().toISOString();
    const source = type === "Gripper" ? gripperSource : "landmarks";
    let unit;
    if (type === "Gripper" && gripperSource === "angle") {
        unit = "degrees";
    } else if (measurementMode === "world") {
        unit = "palm_ratio";
    } else {
        unit = "normalized_image";
    }

    repLogs.push({
        timestamp: timestamp,
        type: type,
        count: count,
        confidence: analytics.confidence.toFixed(4),
        threshold: threshold,
        measurement: measurementValue.toFixed(4),
        minimumMeasurement: minimumValue.toFixed(4),
        source: source,
        unit: unit,
        mode: measurementMode,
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
            analytics.finger.minValue = value;
            els.handState.innerText = "CLOSED";
            els.handState.style.color = "var(--danger)";
        } else {
            analytics.finger.minValue = Math.min(analytics.finger.minValue, value);
        }
    } else if (analytics.finger.isClosed) {
        analytics.finger.minValue = Math.min(analytics.finger.minValue, value);
        if (value > (threshold + buffer)) {
            const minimumValue = analytics.finger.minValue;
            analytics.finger.isClosed = false;
            analytics.finger.minValue = null;
            analytics.finger.count++;
            els.fingerReps.innerText = analytics.finger.count;
            els.handState.innerText = "OPEN";
            els.handState.style.color = "white";

            // LOG DATA
            logRep("Finger", analytics.finger.count, threshold, value, minimumValue);
        }
    }
}

function countGripperReps(value) {
    const threshold = parseFloat(els.gripperThresh.value);
    const buffer = gripperConfig().buffer;

    els.gripperDist.innerText = gripperSource === 'angle' ? value.toFixed(0) + "°" : value.toFixed(3);

    if (value < threshold) {
        if (!analytics.gripper.isSqueezed) {
            analytics.gripper.isSqueezed = true;
            analytics.gripper.minValue = value;
            els.gripperState.innerText = "SQUEEZED";
            els.gripperState.style.color = "var(--secondary)";
        } else {
            analytics.gripper.minValue = Math.min(analytics.gripper.minValue, value);
        }
    } else if (analytics.gripper.isSqueezed) {
        analytics.gripper.minValue = Math.min(analytics.gripper.minValue, value);
        if (value > (threshold + buffer)) {
            const minimumValue = analytics.gripper.minValue;
            analytics.gripper.isSqueezed = false;
            analytics.gripper.minValue = null;
            analytics.gripper.count++;
            els.gripperReps.innerText = analytics.gripper.count;
            els.gripperState.innerText = "RELEASED";
            els.gripperState.style.color = "#888";

            // LOG DATA
            logRep("Gripper", analytics.gripper.count, threshold, value, minimumValue);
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
    csvContent += "Timestamp,Rep Type,Rep Count,Confidence,Threshold Used,Measurement Value,Minimum Phase Value,Measurement Source,Measurement Unit,Measurement Mode\r\n";

    // CSV Rows
    repLogs.forEach(function(row) {
        let rowStr = `${row.timestamp},${row.type},${row.count},${row.confidence},${row.threshold},${row.measurement},${row.minimumMeasurement},${row.source},${row.unit},${row.mode}`;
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

    // Landmark-based estimate (wrist -> finger joints). Only a debug aid now:
    // the real gripper is drawn by drawGripperV() from the tape markers.
    canvasCtx.beginPath();
    canvasCtx.moveTo(handles.back.x * w, handles.back.y * h);
    canvasCtx.lineTo(handles.front.x * w, handles.front.y * h);
    canvasCtx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    canvasCtx.lineWidth = 2;
    canvasCtx.setLineDash([6, 6]);
    canvasCtx.stroke();
    canvasCtx.setLineDash([]);

    canvasCtx.fillStyle = "white";
    canvasCtx.font = "14px Arial";
    canvasCtx.fillText(`Landmark dist: ${value.toFixed(2)}`,
        (handles.back.x + handles.front.x) / 2 * w + 10, (handles.back.y + handles.front.y) / 2 * h);
}

/**
 * Inverted V drawn on the gripper itself. `g` comes from markerTracker.track():
 * the apex is the hinge at the thumb-index web, and each arm ends on a tape
 * marker stuck on one of the handles. The V closes as the handles come together.
 */
function drawGripperV(g) {
    const w = canvasElement.width;
    const h = canvasElement.height;
    const apex = { x: g.apex.x * w, y: g.apex.y * h };
    const back = { x: g.back.x * w, y: g.back.y * h };
    const front = { x: g.front.x * w, y: g.front.y * h };

    // Red while squeezed so the state is visible on the video.
    canvasCtx.lineCap = "round";
    canvasCtx.lineJoin = "round";
    canvasCtx.beginPath();
    canvasCtx.moveTo(back.x, back.y);
    canvasCtx.lineTo(apex.x, apex.y);
    canvasCtx.lineTo(front.x, front.y);
    const vColour = analytics.gripper.isSqueezed ? "rgba(255, 70, 70, 0.95)" : "rgba(0, 184, 255, 0.9)";
    canvasCtx.strokeStyle = vColour;
    canvasCtx.lineWidth = 6;
    canvasCtx.stroke();

    drawPoint(g.back, "orange", 7);
    drawPoint(g.front, "cyan", 7);
    drawPoint(g.apex, "white", 6);

    drawAngleReadout(apex, back, front, g.angle, vColour);

    if (showDebug) {
        canvasCtx.fillStyle = "white";
        canvasCtx.font = "14px Arial";
        canvasCtx.fillText(`Gap: ${g.gap.toFixed(2)}`, apex.x + 12, apex.y + 24);
        // Outline every tape blob found near the hand
        markerTracker.debugBlobs().forEach(b => {
            canvasCtx.beginPath();
            canvasCtx.arc(b.x * w, b.y * h, 14, 0, 2 * Math.PI);
            canvasCtx.strokeStyle = "yellow";
            canvasCtx.lineWidth = 2;
            canvasCtx.stroke();
        });
    }
}

/**
 * Live angle on the V: an arc between the two arms at the hinge, and the
 * angle in degrees just outside the V (on the side away from the handles).
 * All points are in canvas pixels.
 */
function drawAngleReadout(apex, back, front, angle, colour) {
    const a1 = Math.atan2(back.y - apex.y, back.x - apex.x);
    const a2 = Math.atan2(front.y - apex.y, front.x - apex.x);
    // Signed sweep from arm 1 to arm 2, taking the short way round.
    let sweep = a2 - a1;
    if (sweep > Math.PI) sweep -= 2 * Math.PI;
    if (sweep < -Math.PI) sweep += 2 * Math.PI;

    const radius = 28;
    canvasCtx.beginPath();
    canvasCtx.arc(apex.x, apex.y, radius, a1, a1 + sweep, sweep < 0);
    canvasCtx.strokeStyle = colour;
    canvasCtx.lineWidth = 3;
    canvasCtx.stroke();

    // Label sits opposite the opening of the V, so it never covers the arms.
    const outward = a1 + sweep / 2 + Math.PI;
    const text = `${angle.toFixed(0)}°`;
    canvasCtx.font = "bold 22px Arial";
    const tw = canvasCtx.measureText(text).width;
    const cx = apex.x + Math.cos(outward) * (radius + 22);
    const cy = apex.y + Math.sin(outward) * (radius + 22);

    canvasCtx.fillStyle = "rgba(0, 0, 0, 0.65)";
    canvasCtx.fillRect(cx - tw / 2 - 8, cy - 15, tw + 16, 30);
    canvasCtx.fillStyle = colour;
    canvasCtx.textAlign = "center";
    canvasCtx.textBaseline = "middle";
    canvasCtx.fillText(text, cx, cy);
    canvasCtx.textAlign = "start";
    canvasCtx.textBaseline = "alphabetic";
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
    analytics.finger.minValue = null;
    analytics.gripper.count = 0;
    analytics.gripper.isSqueezed = false;
    analytics.gripper.minValue = null;

    repLogs = []; // Clear logs

    els.fingerReps.innerText = "0";
    els.gripperReps.innerText = "0";
}

function toggleDebug() { showDebug = !showDebug; }

/**
 * App modes.
 *   "reps"     – Rep Counting: finger reps and gripper reps (everything above).
 *   "strength" – Grip Strength: planned next feature. Its sidebar panel
 *                (#mode-strength in index.html) is a placeholder, and its tab
 *                is disabled until the feature exists.
 */
let appMode = 'reps';

function setAppMode(mode) {
    appMode = mode;
    els.modeReps.style.display = mode === 'reps' ? "" : "none";
    els.modeStrength.style.display = mode === 'strength' ? "" : "none";
    els.footReps.style.display = mode === 'reps' ? "" : "none";
    els.footStrength.style.display = mode === 'strength' ? "" : "none";
    els.tabReps.className = mode === 'reps' ? "tab active" : "tab";
    els.tabStrength.className = mode === 'strength' ? "tab active" : "tab";
    // A half-finished rep from before the switch shouldn't complete afterwards,
    // and leaving Grip Strength mode abandons any attempt in progress.
    pauseGripperCounting();
    if (mode === 'strength') {
        strengthRenderedCount = -1;   // force the results table to redraw
    } else if (typeof gripStrength !== 'undefined') {
        gripStrength.cancel();
    }
}

/**
 * ==========================================
 * GRIP STRENGTH (UI side; the logic is in grip-strength.js)
 * ==========================================
 */
let strengthNotice = { text: "", until: 0 };   // short-lived message, e.g. a validation error
let strengthRenderedCount = -1;                // attempts shown in the table, to redraw only on change

function noticeStrength(text) {
    strengthNotice = { text, until: Date.now() + 3500 };
}

/** Called once per frame with the V angle (degrees), or null if the gripper isn't tracked. */
function stepStrength(angle) {
    if (typeof gripStrength === 'undefined') return;
    const snap = gripStrength.update(angle, Date.now());
    if (appMode === 'strength') renderStrength(snap, angle);
}

function renderStrength(snap, angle) {
    const busy = snap.phase !== 'idle';
    els.strengthCalBtn.disabled = busy;
    els.strengthStartBtn.disabled = busy;

    els.strengthRange.innerText = snap.range
        ? `${snap.range.open.toFixed(0)}° open · ${snap.range.closed.toFixed(0)}° closed`
        : "NOT SET";

    // Headline text
    const secs = Math.ceil(snap.secondsLeft);
    let text, colour = "var(--text)";
    if (snap.phase === 'cal-open')        { text = `Hold OPEN… ${secs}`; }
    else if (snap.phase === 'cal-closed') { text = `SQUEEZE fully… ${secs}`; colour = "var(--secondary)"; }
    else if (snap.phase === 'ready')      { text = `Get ready… ${secs}`; }
    else if (snap.phase === 'squeeze')    { text = `SQUEEZE!  ${snap.secondsLeft.toFixed(1)}s`; colour = "var(--secondary)"; }
    else if (Date.now() < strengthNotice.until) { text = strengthNotice.text; colour = "var(--danger)"; }
    else {
        text = snap.message || "Ready";
        if (text.startsWith("Closed")) colour = "var(--primary)";
        else if (text.startsWith("Did not")) colour = "var(--danger)";
    }
    els.strengthStatus.innerText = text;
    els.strengthStatus.style.color = colour;

    // Live closure meter: 0% = open, 100% = fully shut
    if (snap.closure === null) {
        els.strengthBar.style.width = "0%";
        els.strengthClosure.innerText = angle === null ? "no gripper" : "—";
    } else {
        const pct = Math.round(snap.closure * 100);
        els.strengthBar.style.width = pct + "%";
        els.strengthClosure.innerText = pct + "%" +
            (snap.phase === 'squeeze' ? `  ·  held ${snap.holdS.toFixed(1)}s` : "");
    }

    // Results table and estimates: only redraw when an attempt was added or cleared
    const attempts = gripStrength.attempts();
    if (attempts.length !== strengthRenderedCount) {
        strengthRenderedCount = attempts.length;
        const strength = gripStrength.strength();
        showStrength(els.strengthEstRight, els.strengthBasisRight, strength.Right);
        showStrength(els.strengthEstLeft, els.strengthBasisLeft, strength.Left);
        els.strengthTable.innerHTML = attempts.map((a, i) =>
            `<tr><td>${i + 1}</td><td>${a.hand}</td><td>${a.lb} lb</td><td>${a.peakPct}%</td>` +
            `<td>${a.closed ? a.estLb + "+" : "~" + a.estLb}</td>` +
            `<td class="${a.closed ? "result-closed" : "result-failed"}">${a.closed ? "Closed" : "Missed"}</td></tr>`
        ).reverse().join("");
    }
}

/** Fill one hand's estimate box. "80+ lb" = closed that setting; "~65 lb" = estimated from partial closure. */
function showStrength(valueEl, basisEl, s) {
    if (s === null) {
        valueEl.innerText = "—";
        basisEl.innerHTML = "&nbsp;";
    } else {
        valueEl.innerText = (s.partial ? "~" : "") + s.lb + (s.partial ? "" : "+") + " lb";
        basisEl.innerText = s.basis;
    }
}

function startStrengthCalibration() {
    if (!markerTracker.isCalibrated()) { noticeStrength("Calibrate the tape first."); return; }
    gripStrength.startCalibration(Date.now());
}

function startStrengthAttempt() {
    if (!markerTracker.isCalibrated()) { noticeStrength("Calibrate the tape first."); return; }
    const error = gripStrength.startAttempt(Date.now(), parseFloat(els.strengthLb.value), els.strengthHand.value);
    if (error) noticeStrength(error);
}

function clearStrengthResults() {
    gripStrength.clearAttempts();
    strengthRenderedCount = -1;
}

function exportStrengthCSV() {
    const attempts = gripStrength.attempts();
    if (attempts.length === 0) {
        alert("No strength attempts yet to export.");
        return;
    }
    const k = gripStrength.constants;
    let csv = "data:text/csv;charset=utf-8,";
    csv += "Timestamp,Hand,Gripper Setting (lb),Peak Closure (%),Hold Time (s),Required Hold (s),Close Threshold (% of range),Result,Estimated Strength (lb),Estimate Type,Open Angle (deg),Closed Angle (deg)\r\n";
    attempts.forEach(a => {
        csv += `${a.time},${a.hand},${a.lb},${a.peakPct},${a.holdS.toFixed(2)},${k.REQUIRED_HOLD_S},${k.CLOSE_FRACTION * 100},${a.closed ? "Closed" : "Missed"},${a.estLb},${a.closed ? "at least (closed)" : "partial closure (spring model)"},${a.openAngle.toFixed(1)},${a.closedAngle.toFixed(1)}\r\n`;
    });
    const link = document.createElement("a");
    link.setAttribute("href", encodeURI(csv));
    link.setAttribute("download", `grip_strength_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

/**
 * Called while the gripper isn't in view. Drops any half-finished squeeze
 * without counting it, so putting the gripper down mid-squeeze can't produce
 * a phantom rep when it comes back into view.
 */
function pauseGripperCounting() {
    analytics.gripper.isSqueezed = false;
    analytics.gripper.minValue = null;
    els.gripperState.innerText = markerTracker.isCalibrated() ? "NO GRIPPER" : "CALIBRATE TAPE";
    els.gripperState.style.color = "#888";
}

/**
 * ==========================================
 * GRIPPER TAPE CALIBRATION
 * ==========================================
 * Click "Calibrate Tape", then click one of the tape strips on the video.
 */
let calibratingTape = false;

function startTapeCalibration() {
    calibratingTape = true;
    canvasElement.style.cursor = "crosshair";
    els.tapeStatus.innerText = "Click a tape strip…";
    els.tapeStatus.style.color = "var(--secondary)";
}

canvasElement.addEventListener('click', (e) => {
    if (!calibratingTape) return;
    calibratingTape = false;
    canvasElement.style.cursor = "";
    const rect = canvasElement.getBoundingClientRect();
    const ok = markerTracker.calibrate((e.clientX - rect.left) / rect.width,
                                       (e.clientY - rect.top) / rect.height);
    if (!ok) {
        els.tapeStatus.innerText = "Too dull/dark - use brighter tape";
        els.tapeStatus.style.color = "#ff6b6b";
    }
});

function updateTapeStatus(gripper, found) {
    if (calibratingTape) return;
    const need = markerTracker.requiredMarkers;
    if (!markerTracker.isCalibrated()) {
        els.tapeStatus.innerText = "NOT CALIBRATED";
        els.tapeStatus.style.color = "#888";
    } else if (gripper) {
        els.tapeStatus.innerText = `TRACKING ${need}/${need}`;
        els.tapeStatus.style.color = "var(--primary)";
    } else {
        // How many strips are visible right now, so it's clear which one is hidden.
        els.tapeStatus.innerText = `SEARCHING ${Math.min(found, need)}/${need}`;
        els.tapeStatus.style.color = "#888";
    }
}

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

// The slider names live in index.html; these elements only show the current value.
function updateSliderLabels() {
    els.fingerThreshLabel.innerText = parseFloat(els.fingerThresh.value).toFixed(2);
    const isAngle = gripperSource === 'angle';
    els.gripperThreshLabel.innerText =
        parseFloat(els.gripperThresh.value).toFixed(isAngle ? 0 : 2) + (isAngle ? "°" : "");
    els.gripperDistLabel.innerText = isAngle ? "V Angle" : "Gripper Dist";
}

function setMeasurementMode(mode) {
    measurementMode = mode;
    els.modeSelect.value = mode;
    // Thresholds mean different things in each mode, so swap ranges/defaults
    // and start the count over.
    applySliderConfig(els.fingerThresh, MODES[mode].finger);
    applySliderConfig(els.gripperThresh, gripperConfig());
    updateSliderLabels();
    resetCounters();
}

function setGripperSource(source) {
    gripperSource = source;
    els.gripperSourceSelect.value = source;
    // Degrees and palm-length ratios aren't comparable, so swap the slider and restart the count.
    applySliderConfig(els.gripperThresh, gripperConfig());
    els.gripperDist.innerText = "—";
    updateSliderLabels();
    resetCounters();
}

els.fingerThresh.addEventListener('input', updateSliderLabels);
els.gripperThresh.addEventListener('input', updateSliderLabels);
els.gripperSourceSelect.value = gripperSource;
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
