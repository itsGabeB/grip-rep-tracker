/**
 * ==========================================
 * GRIPPER TAPE TRACKER
 * ==========================================
 * Finds two strips of coloured tape stuck on the gripper's handles and
 * reports where they are, so the app can draw an inverted V on the gripper
 * itself and measure how close the handles are.
 *
 * This is our own code, with no library behind it:
 *   1. Shrink the frame to a small working image (fast).
 *   2. Convert each pixel to HSV and keep the pixels near the calibrated tape colour.
 *   3. Group the kept pixels into blobs (connected components).
 *   4. Keep the two biggest blobs that sit near the hand MediaPipe found.
 *
 * Coordinates handed back are normalised [0,1] image coordinates, like the
 * MediaPipe landmarks, so they draw on the canvas the same way.
 */
const markerTracker = (() => {
    const WORK_WIDTH = 320;          // working image width in pixels
    const HUE_TOLERANCE = 14;        // degrees either side of the sampled hue
    const MIN_BLOB_AREA = 10;        // working-image pixels; smaller blobs are noise
    const REQUIRED_MARKERS = 3;      // tape strips that must all be visible: hinge + two handles
    // Weights for picking which strip is the hinge (see hingeCost in track()).
    const SHAPE_WEIGHT = 1.0;        // hinge is equally far from both handle strips
    const MEMORY_WEIGHT = 1.0;       // hinge stays near where it was last frame
    const HAND_WEIGHT = 0.2;         // hinge sits near the thumb-index web (tie-breaker only)
    const NEAR_HAND = 2.2;           // blobs must be within this many palm lengths of the palm
    const HOLD_FRAMES = 6;           // keep showing the V this long after the tape is lost
    const SMOOTHING = 0.5;           // 0 = frozen, 1 = no smoothing
    const MERGED_GAP = 0.6;          // gap (palm lengths) below which one blob counts as "both touching"
    const STORAGE_KEY = 'gripTapeColour';

    const work = document.createElement('canvas');
    const workCtx = work.getContext('2d', { willReadFrequently: true });

    let frame = null;                // latest working-image pixels (ImageData)
    let target = loadTarget();       // calibrated tape colour {h, s, v} or null
    let last = null;                 // last good result, for holding and smoothing
    let lostFrames = 0;
    let blobsForDebug = [];

    function loadTarget() {
        try { return JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) { return null; }
    }

    function rgbToHsv(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const d = max - min;
        let h = 0;
        if (d > 0) {
            if (max === r) h = ((g - b) / d) % 6;
            else if (max === g) h = (b - r) / d + 2;
            else h = (r - g) / d + 4;
            h *= 60;
            if (h < 0) h += 360;
        }
        return { h, s: max === 0 ? 0 : d / max, v: max };
    }

    /** Copy the current video frame into the small working image. */
    function captureFrame(image, width, height) {
        const w = WORK_WIDTH;
        const h = Math.max(1, Math.round(WORK_WIDTH * height / width));
        if (work.width !== w || work.height !== h) { work.width = w; work.height = h; }
        workCtx.drawImage(image, 0, 0, w, h);
        frame = workCtx.getImageData(0, 0, w, h);
    }

    /**
     * Learn the tape colour from the pixels around a click (nx, ny in [0,1]).
     * Returns true on success, false if the colour is too washed-out or dark
     * to separate from skin and background.
     */
    function calibrate(nx, ny) {
        if (!frame) return false;
        const cx = Math.round(nx * (frame.width - 1));
        const cy = Math.round(ny * (frame.height - 1));
        let r = 0, g = 0, b = 0, n = 0;
        for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
                const x = cx + dx, y = cy + dy;
                if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) continue;
                const i = (y * frame.width + x) * 4;
                r += frame.data[i]; g += frame.data[i + 1]; b += frame.data[i + 2];
                n++;
            }
        }
        if (n === 0) return false;
        const hsv = rgbToHsv(r / n, g / n, b / n);
        if (hsv.s < 0.35 || hsv.v < 0.3) return false;
        target = hsv;
        last = null;
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(target)); } catch (e) { /* storage blocked: fine */ }
        return true;
    }

    function clearCalibration() {
        target = null;
        last = null;
        try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    }

    /** Boolean mask: 1 where the pixel matches the tape colour. */
    function buildMask() {
        const { data, width, height } = frame;
        const mask = new Uint8Array(width * height);
        const minS = Math.max(0.3, target.s * 0.55);
        const minV = Math.max(0.25, target.v * 0.5);
        for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
            const hsv = rgbToHsv(data[i], data[i + 1], data[i + 2]);
            let dh = Math.abs(hsv.h - target.h);
            if (dh > 180) dh = 360 - dh;
            if (dh <= HUE_TOLERANCE && hsv.s >= minS && hsv.v >= minV) mask[p] = 1;
        }
        return mask;
    }

    /** Group mask pixels into blobs. Returns [{x, y, area}] with x,y normalised, biggest first. */
    function findBlobs(mask) {
        const { width, height } = frame;
        const seen = new Uint8Array(mask.length);
        const stack = new Int32Array(mask.length);
        const blobs = [];
        for (let start = 0; start < mask.length; start++) {
            if (!mask[start] || seen[start]) continue;
            let top = 0, area = 0, sx = 0, sy = 0;
            stack[top++] = start;
            seen[start] = 1;
            while (top > 0) {
                const p = stack[--top];
                const x = p % width, y = (p - x) / width;
                area++; sx += x; sy += y;
                if (x > 0          && mask[p - 1]     && !seen[p - 1])     { seen[p - 1] = 1;     stack[top++] = p - 1; }
                if (x < width - 1  && mask[p + 1]     && !seen[p + 1])     { seen[p + 1] = 1;     stack[top++] = p + 1; }
                if (y > 0          && mask[p - width] && !seen[p - width]) { seen[p - width] = 1; stack[top++] = p - width; }
                if (y < height - 1 && mask[p + width] && !seen[p + width]) { seen[p + width] = 1; stack[top++] = p + width; }
            }
            if (area >= MIN_BLOB_AREA) {
                blobs.push({ x: sx / area / width, y: sy / area / height, area });
            }
        }
        return blobs.sort((a, b) => b.area - a.area);
    }

    function smooth(prev, next) {
        if (!prev) return next;
        return {
            x: prev.x + (next.x - prev.x) * SMOOTHING,
            y: prev.y + (next.y - prev.y) * SMOOTHING
        };
    }

    /**
     * Find the gripper for this frame, given the hand MediaPipe tracked.
     * `landmarks` are the image landmarks; w/h are the canvas size in pixels
     * (needed so distances and angles aren't skewed by the aspect ratio).
     *
     * Returns null unless all three tape strips are seen near the hand, otherwise
     *   { apex, back, front, gap, angle }
     * (apex = the hinge strip; back/front = the two handle strips)
     * where gap is the handle-to-handle distance in palm lengths (scale-free)
     * and angle is the opening of the V in degrees.
     */
    function track(landmarks, w, h) {
        blobsForDebug = [];
        if (!target || !frame) return null;

        const px = p => ({ x: p.x * w, y: p.y * h });
        const wrist = px(landmarks[0]);
        const palmLength = Math.hypot(wrist.x - landmarks[9].x * w, wrist.y - landmarks[9].y * h);
        const palmCentre = {
            x: (landmarks[0].x + landmarks[5].x + landmarks[17].x) / 3 * w,
            y: (landmarks[0].y + landmarks[5].y + landmarks[17].y) / 3 * h
        };
        if (palmLength < 1) return null;

        // Keep only tape blobs that are on or around the hand, so tape-coloured
        // things elsewhere in the room can't trigger the V.
        const blobs = findBlobs(buildMask());
        const nearHand = blobs.filter(b =>
            Math.hypot(b.x * w - palmCentre.x, b.y * h - palmCentre.y) <= NEAR_HAND * palmLength);
        blobsForDebug = nearHand;

        // All three strips must be visible: one on the hinge, one on each handle.
        const dist = p => Math.hypot(p.x * w - wrist.x, p.y * h - wrist.y);
        const web = {
            x: (landmarks[2].x + landmarks[5].x) / 2,
            y: (landmarks[2].y + landmarks[5].y) / 2
        };
        const between = (p, q) => Math.hypot((p.x - q.x) * w, (p.y - q.y) * h);

        // How far a strip is from where the hinge was last frame, in palm lengths.
        // The hinge barely moves between frames, so this keeps the choice stable.
        const fromLastHinge = p => last ? between(p, last.apex) / palmLength : 0;

        let hinge = null, handleA = null, handleB = null;
        if (nearHand.length >= REQUIRED_MARKERS) {
            // Try each strip as the hinge and keep the one with the lowest cost.
            const three = nearHand.slice(0, REQUIRED_MARKERS);
            let best = Infinity;
            for (let i = 0; i < 3; i++) {
                const [a, b] = three.filter((_, j) => j !== i);
                const cost = hingeCost(three[i], a, b);
                if (cost < best) { best = cost; hinge = three[i]; handleA = a; handleB = b; }
            }
        } else if (nearHand.length === REQUIRED_MARKERS - 1 && last && last.gap < MERGED_GAP) {
            // Squeezed fully shut: the two handle strips touch and become one
            // blob, so we see hinge + one merged blob. The hinge is the blob
            // nearer to where the hinge was.
            const two = nearHand.slice().sort((p, q) => fromLastHinge(p) - fromLastHinge(q));
            hinge = two[0];
            handleA = handleB = two[1];
        }

        /**
         * Cost of calling `cand` the hinge, with `a` and `b` as the handles.
         *  - Shape: both handles are the same length, so the hinge strip is
         *    the same distance from both handle strips (an isosceles V).
         *  - Memory: the hinge should be near where it was last frame.
         *  - Hand: a grip trainer's hinge sits by the thumb-index web; this is
         *    only a weak tie-breaker.
         */
        function hingeCost(cand, a, b) {
            const da = between(cand, a), db = between(cand, b);
            const shape = Math.abs(da - db) / Math.max((da + db) / 2, 1);
            const hand = between(cand, web) / palmLength;
            return SHAPE_WEIGHT * shape + MEMORY_WEIGHT * fromLastHinge(cand) + HAND_WEIGHT * hand;
        }

        if (!hinge) {
            // Tape lost: keep the last V for a few frames so it doesn't flicker.
            if (last && ++lostFrames <= HOLD_FRAMES) return last;
            last = null;
            return null;
        }
        lostFrames = 0;

        // The handle strip nearer the wrist is the "back" handle.
        const [near, far] = dist(handleA) <= dist(handleB) ? [handleA, handleB] : [handleB, handleA];
        const back = smooth(last && last.back, { x: near.x, y: near.y });
        const front = smooth(last && last.front, { x: far.x, y: far.y });
        const apex = smooth(last && last.apex, { x: hinge.x, y: hinge.y });

        const gap = Math.hypot((back.x - front.x) * w, (back.y - front.y) * h) / palmLength;
        const a1 = Math.atan2((back.y - apex.y) * h, (back.x - apex.x) * w);
        const a2 = Math.atan2((front.y - apex.y) * h, (front.x - apex.x) * w);
        let angle = Math.abs(a1 - a2) * 180 / Math.PI;
        if (angle > 180) angle = 360 - angle;

        last = { apex, back, front, gap, angle };
        return last;
    }

    return {
        captureFrame,
        calibrate,
        clearCalibration,
        track,
        isCalibrated: () => target !== null,
        requiredMarkers: REQUIRED_MARKERS,
        debugBlobs: () => blobsForDebug
    };
})();
