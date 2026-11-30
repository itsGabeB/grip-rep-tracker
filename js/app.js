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
    gripperState: document.getElementById('gripper-state'),
    gripperReps: document.getElementById('gripper-reps'),
    gripperDist: document.getElementById('gripper-dist'),
    fingerThresh: document.getElementById('finger-thresh'),
    gripperThresh: document.getElementById('gripper-thresh')
};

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
        const landmarks = results.multiHandLandmarks[0];
        const handedness = results.multiHandedness[0];
        
        // Update Confidence
        analytics.confidence = handedness.score;
        els.conf.innerText = analytics.confidence.toFixed(2);

        // Draw Skeleton
        drawConnectors(canvasCtx, landmarks, HAND_CONNECTIONS, {color: '#00ff9d', lineWidth: 2});
        drawLandmarks(canvasCtx, landmarks, {color: '#ffffff', lineWidth: 1, radius: 3});

        // Run Logic
        detectHandState(landmarks);
        const gripperData = estimateGripperPoints(landmarks);
        
        countFingerReps(landmarks);
        countGripperReps(gripperData.dist);

        // Draw Visuals
        drawGripperOverlay(gripperData);
    } else {
        analytics.confidence = 0;
        els.conf.innerText = "0.00";
    }
    canvasCtx.restore();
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
        threshold: threshold
    });
    
    console.log(`Logged ${type} Rep #${count}`);
}

function detectHandState(landmarks) {
    // Palm Center: Avg of Wrist(0), IndexMCP(5), PinkyMCP(17)
    const palmCenter = {
        x: (landmarks[0].x + landmarks[5].x + landmarks[17].x) / 3,
        y: (landmarks[0].y + landmarks[5].y + landmarks[17].y) / 3
    };
    const tips = [4, 8, 12, 16, 20];
    let totalDist = 0;
    tips.forEach(idx => { totalDist += distance(landmarks[idx], palmCenter); });
    return totalDist / 5;
}

function countFingerReps(landmarks) {
    const avgTipDistance = detectHandState(landmarks);
    const threshold = parseFloat(els.fingerThresh.value);
    const buffer = 0.03; 

    if (avgTipDistance < threshold) {
        if (!analytics.finger.isClosed) {
            analytics.finger.isClosed = true;
            els.handState.innerText = "CLOSED";
            els.handState.style.color = "var(--danger)";
        }
    } else if (avgTipDistance > (threshold + buffer)) {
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

function estimateGripperPoints(landmarks) {
    // Back Handle: Wrist (0)
    const backHandle = { x: landmarks[0].x, y: landmarks[0].y };
    // Front Handle: Avg of PIPs (6, 10, 14, 18)
    const pips = [6, 10, 14, 18]; 
    let fx = 0, fy = 0;
    pips.forEach(i => { fx += landmarks[i].x; fy += landmarks[i].y; });
    const frontHandle = { x: fx / 4, y: fy / 4 };
    
    const dist = distance(frontHandle, backHandle);
    const midPoint = { x: (backHandle.x + frontHandle.x) / 2, y: (backHandle.y + frontHandle.y) / 2 };
    
    return { front: frontHandle, back: backHandle, mid: midPoint, dist: dist };
}

function countGripperReps(currentDist) {
    const threshold = parseFloat(els.gripperThresh.value);
    const buffer = 0.02;

    els.gripperDist.innerText = currentDist.toFixed(3);

    if (currentDist < threshold) {
        if (!analytics.gripper.isSqueezed) {
            analytics.gripper.isSqueezed = true;
            els.gripperState.innerText = "SQUEEZED";
            els.gripperState.style.color = "var(--secondary)";
        }
    } else if (currentDist > (threshold + buffer)) {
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
    csvContent += "Timestamp,Rep Type,Rep Count,Confidence,Threshold Used\r\n";

    // CSV Rows
    repLogs.forEach(function(row) {
        let rowStr = `${row.timestamp},${row.type},${row.count},${row.confidence},${row.threshold}`;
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
function drawGripperOverlay(data) {
    const w = canvasElement.width;
    const h = canvasElement.height;

    canvasCtx.beginPath();
    canvasCtx.moveTo(data.back.x * w, data.back.y * h);
    canvasCtx.lineTo(data.front.x * w, data.front.y * h);
    canvasCtx.strokeStyle = "rgba(0, 184, 255, 0.8)";
    canvasCtx.lineWidth = 4;
    canvasCtx.stroke();

    drawPoint(data.back, "orange", 6);
    drawPoint(data.front, "cyan", 6);

    if (showDebug) {
        canvasCtx.fillStyle = "white";
        canvasCtx.font = "16px Arial";
        canvasCtx.fillText(`Dist: ${data.dist.toFixed(2)}`, data.mid.x * w + 10, data.mid.y * h);
    }
}

function drawPoint(pt, color, size) {
    canvasCtx.beginPath();
    canvasCtx.arc(pt.x * canvasElement.width, pt.y * canvasElement.height, size, 0, 2 * Math.PI);
    canvasCtx.fillStyle = color;
    canvasCtx.fill();
}

function distance(p1, p2) {
    return Math.sqrt(Math.pow(p1.x - p2.x, 2) + Math.pow(p1.y - p2.y, 2));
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
