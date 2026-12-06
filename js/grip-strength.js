/**
 * ==========================================
 * GRIP STRENGTH CHECK
 * ==========================================
 * A camera cannot measure force. What it can see is whether the handles of an
 * adjustable gripper fully CLOSE. Adjustable grippers are rated by exactly
 * that: "this setting is X lb" means a person has to be able to close it
 * fully against X lb of spring resistance. So the test is a ladder:
 *
 *   1. Calibrate the range once, at a light setting: record the V angle with
 *      the gripper open and with it fully squeezed shut.
 *   2. For each attempt, set the gripper to a known resistance (lb), press
 *      start, and squeeze as hard as you can for a few seconds.
 *   3. The attempt counts as a CLOSE if the V reached CLOSE_FRACTION of the way
 *      from the open angle to the closed angle and stayed there for
 *      REQUIRED_HOLD_S seconds.
 *   4. Estimated grip strength = the heaviest setting you closed, or, if you
 *      stalled part-way on a heavier setting, the force that spring pushes
 *      back with at the closure you reached (see forceAt below). Whichever
 *      is higher is your estimate.
 *
 * This file is pure logic (no DOM) so it can be unit-tested. app.js feeds it
 * the V angle once per frame and draws the results.
 *
 * Accuracy limits worth stating in the write-up: the answer is only as good
 * as the gripper's own rating (adjustable grippers are commonly off by
 * 10-20%), it has the resolution of the gripper's settings, and the V angle is
 * measured in 2D so the camera angle must stay the same between calibration
 * and attempts.
 */
const gripStrength = (() => {
    const CLOSE_FRACTION = 0.9;     // how far toward fully-closed counts as "closed"
    const REQUIRED_HOLD_S = 1.0;    // seconds the gripper must stay closed
    const CAL_OPEN_S = 3;           // calibration: hold the gripper open
    const CAL_CLOSED_S = 4;         // calibration: squeeze it fully shut
    const GET_READY_S = 3;          // countdown before each attempt
    const SQUEEZE_S = 6;            // length of each attempt
    const MIN_RANGE_DEG = 8;        // open and closed angles must differ by at least this
    const MAX_FRAME_GAP_MS = 200;   // longer gaps between frames aren't counted as hold time
    const STORAGE_KEY = 'gripStrengthRange';

    // Partial-closure model. A gripper's spring pushes back harder the further
    // it is closed, so stalling at 54% closed on a 120 lb setting means you were
    // producing about what that spring gives at 54% closed. We model the spring
    // as linear: force = rating * (PRELOAD_FRACTION + (1 - PRELOAD_FRACTION) * closure),
    // where PRELOAD_FRACTION is the share of the rating the spring already
    // pushes with when fully open. 0 assumes no preload, which UNDER-estimates
    // (real springs have some preload), so the estimate is a conservative
    // lower bound. Raise it if you know your gripper has a stiff open position.
    const PRELOAD_FRACTION = 0;

    let range = loadRange();        // { open, closed } in degrees, or null
    let phase = 'idle';             // idle | cal-open | cal-closed | ready | squeeze
    let phaseStart = 0;
    let samples = [];               // angle readings during calibration
    let pendingOpen = null;         // open angle from the first half of a calibration
    let attempt = null;             // the attempt in progress
    let message = '';               // short status text for the UI
    const attempts = [];            // finished attempts, oldest first

    function loadRange() {
        try {
            const r = JSON.parse(localStorage.getItem(STORAGE_KEY));
            return r && r.open > r.closed ? r : null;
        } catch (e) { return null; }
    }

    function saveRange() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(range)); } catch (e) { /* storage blocked: fine */ }
    }

    function percentile(values, p) {
        const sorted = values.slice().sort((a, b) => a - b);
        const i = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
        return sorted[i];
    }

    /** 0 = open, 1 = fully closed, clamped. */
    function closureOf(angle) {
        const c = (range.open - angle) / (range.open - range.closed);
        return Math.min(1, Math.max(0, c));
    }

    /** Force (lb) a gripper rated `lb` pushes back with at `closure` (0..1). */
    function forceAt(lb, closure) {
        return lb * (PRELOAD_FRACTION + (1 - PRELOAD_FRACTION) * closure);
    }

    function startCalibration(now) {
        phase = 'cal-open';
        phaseStart = now;
        samples = [];
        attempt = null;
        message = 'Hold the gripper OPEN';
    }

    /** Returns an error string, or null if the attempt started. */
    function startAttempt(now, lb, hand) {
        if (!range) return 'Calibrate the range first.';
        if (!(lb > 0)) return 'Enter the gripper setting in lb.';
        phase = 'ready';
        phaseStart = now;
        attempt = { lb, hand, peak: 0, run: 0, bestHold: 0, lastT: null };
        message = 'Get ready…';
        return null;
    }

    function cancel() {
        phase = 'idle';
        attempt = null;
        message = '';
    }

    function finishAttempt() {
        const closed = attempt.bestHold >= REQUIRED_HOLD_S * 1000;
        attempts.push({
            time: new Date().toISOString(),
            hand: attempt.hand,
            lb: attempt.lb,
            peakPct: Math.round(attempt.peak * 100),
            holdS: Math.round(attempt.bestHold) / 1000,
            closed,
            // Closed: you can do at least the setting. Missed: the spring force at your peak closure.
            estLb: closed ? attempt.lb : Math.round(forceAt(attempt.lb, attempt.peak)),
            openAngle: range.open,
            closedAngle: range.closed
        });
        const last = attempts[attempts.length - 1];
        message = last.closed
            ? `Closed ${last.lb} lb`
            : `Did not close ${last.lb} lb (peak ${last.peakPct}%) · about ${last.estLb} lb`;
        phase = 'idle';
        attempt = null;
    }

    /**
     * Call once per frame. `angle` is the V angle in degrees, or null when the
     * gripper isn't tracked. `now` is a timestamp in milliseconds.
     */
    function update(angle, now) {
        const elapsed = (now - phaseStart) / 1000;

        if (phase === 'cal-open') {
            if (angle !== null) samples.push(angle);
            if (elapsed >= CAL_OPEN_S) {
                if (samples.length < 5) {
                    phase = 'idle';
                    message = 'Gripper not seen. Check the tape and try again.';
                } else {
                    pendingOpen = percentile(samples, 0.5);
                    phase = 'cal-closed';
                    phaseStart = now;
                    samples = [];
                    message = 'Now SQUEEZE it fully shut';
                }
            }
        } else if (phase === 'cal-closed') {
            if (angle !== null) samples.push(angle);
            if (elapsed >= CAL_CLOSED_S) {
                const open = pendingOpen;
                phase = 'idle';
                if (samples.length < 5) {
                    message = 'Gripper not seen. Check the tape and try again.';
                } else {
                    const closed = percentile(samples, 0.1);
                    if (open - closed < MIN_RANGE_DEG) {
                        message = `Range too small (${(open - closed).toFixed(0)}°). Open it wider or squeeze fully.`;
                    } else {
                        // Only replace the saved range once the whole calibration succeeded.
                        range = { open, closed };
                        saveRange();
                        message = 'Range saved';
                    }
                }
                samples = [];
            }
        } else if (phase === 'ready') {
            if (elapsed >= GET_READY_S) {
                phase = 'squeeze';
                phaseStart = now;
                message = 'SQUEEZE!';
            }
        } else if (phase === 'squeeze') {
            if (angle === null) {
                attempt.run = 0;            // a lost frame breaks the hold
                attempt.lastT = null;
            } else {
                const c = closureOf(angle);
                attempt.peak = Math.max(attempt.peak, c);
                if (c >= CLOSE_FRACTION) {
                    const dt = attempt.lastT === null ? 0 : Math.min(now - attempt.lastT, MAX_FRAME_GAP_MS);
                    attempt.run += dt;
                    attempt.bestHold = Math.max(attempt.bestHold, attempt.run);
                } else {
                    attempt.run = 0;
                }
                attempt.lastT = now;
            }
            if (elapsed >= SQUEEZE_S) finishAttempt();
        }

        return snapshot(angle, now);
    }

    function snapshot(angle, now) {
        const phaseLength = { 'cal-open': CAL_OPEN_S, 'cal-closed': CAL_CLOSED_S, ready: GET_READY_S, squeeze: SQUEEZE_S }[phase];
        return {
            phase,
            message,
            secondsLeft: phaseLength ? Math.max(0, phaseLength - (now - phaseStart) / 1000) : 0,
            closure: range && angle !== null ? closureOf(angle) : null,
            peak: attempt ? attempt.peak : 0,
            holdS: attempt ? attempt.bestHold / 1000 : 0,
            range
        };
    }

    /** Heaviest setting closed so far, per hand: { Left: lb|null, Right: lb|null }. */
    function estimates() {
        const best = { Left: null, Right: null };
        attempts.forEach(a => {
            if (a.closed && (best[a.hand] === null || a.lb > best[a.hand])) best[a.hand] = a.lb;
        });
        return best;
    }

    /**
     * Grip strength estimate per hand: { Left, Right }, each null or
     * { lb, partial, basis }. It is the best attempt by estimated force: a
     * closed attempt counts as its setting, a missed one as the spring force at
     * the closure reached. A closed attempt wins a tie.
     */
    function strength() {
        const out = { Left: null, Right: null };
        attempts.forEach(a => {
            const cur = out[a.hand];
            if (cur === null || a.estLb > cur.lb || (a.estLb === cur.lb && a.closed && cur.partial)) {
                out[a.hand] = {
                    lb: a.estLb,
                    partial: !a.closed,
                    basis: a.closed ? `closed ${a.lb} lb` : `${a.peakPct}% closed at ${a.lb} lb`
                };
            }
        });
        return out;
    }

    return {
        startCalibration,
        startAttempt,
        cancel,
        update,
        estimates,
        strength,
        attempts: () => attempts.slice(),
        clearAttempts: () => { attempts.length = 0; message = ''; },
        getRange: () => range,
        isBusy: () => phase !== 'idle',
        constants: { PRELOAD_FRACTION, CLOSE_FRACTION, REQUIRED_HOLD_S, CAL_OPEN_S, CAL_CLOSED_S, GET_READY_S, SQUEEZE_S }
    };
})();
