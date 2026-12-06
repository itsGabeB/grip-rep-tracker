const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

// Load the real file into a fresh context so each test starts with no saved range.
function load() {
    const context = { Date, Math, JSON };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "grip-strength.js"), "utf8"), context);
    return vm.runInContext("gripStrength", context);
}

// Feed `angleAt(tMs)` into the engine every 33 ms for `ms` milliseconds, starting at `t0`.
function run(gs, t0, ms, angleAt) {
    let t = t0;
    for (; t < t0 + ms; t += 33) gs.update(angleAt(t - t0), t);
    return t;
}

// Calibrate to open = 40 deg, closed = 10 deg.
function calibrate(gs, t0 = 0) {
    gs.startCalibration(t0);
    let t = run(gs, t0, 3100, () => 40);            // hold open
    t = run(gs, t, 4100, () => 10);                 // squeeze shut
    return t;
}

// One attempt: wait out the countdown, then squeeze with the given angle function.
function attempt(gs, t0, lb, hand, angleAt) {
    assert.equal(gs.startAttempt(t0, lb, hand), null);
    let t = run(gs, t0, 3100, () => 40);            // countdown
    t = run(gs, t, 6100, angleAt);                  // squeeze window
    return t;
}

test("calibration records the open and closed angles", () => {
    const gs = load();
    calibrate(gs);
    const r = gs.getRange();
    assert.equal(Math.round(r.open), 40);
    assert.equal(Math.round(r.closed), 10);
    assert.equal(gs.isBusy(), false);
});

test("an attempt that closes fully and holds counts as closed", () => {
    const gs = load();
    let t = calibrate(gs);
    attempt(gs, t, 60, "Right", () => 10);
    const [a] = gs.attempts();
    assert.equal(a.closed, true);
    assert.equal(a.peakPct, 100);
    assert.ok(a.holdS >= 1);
    assert.equal(gs.estimates().Right, 60);
});

test("an attempt that stalls part-way does not count as closed", () => {
    const gs = load();
    let t = calibrate(gs);
    attempt(gs, t, 100, "Right", () => 22);         // 60% of the way closed
    const [a] = gs.attempts();
    assert.equal(a.closed, false);
    assert.equal(a.peakPct, 60);
    assert.equal(gs.estimates().Right, null);
});

test("closing only briefly (shorter than the required hold) does not count", () => {
    const gs = load();
    let t = calibrate(gs);
    attempt(gs, t, 80, "Left", ms => (ms > 1000 && ms < 1500 ? 10 : 30));
    assert.equal(gs.attempts()[0].closed, false);
});

test("losing the gripper mid-hold breaks the hold", () => {
    const gs = load();
    let t = calibrate(gs);
    // closed, but the gripper disappears every 500 ms, so no 1 s run is possible
    attempt(gs, t, 70, "Right", ms => (Math.floor(ms / 500) % 2 === 0 ? 10 : null));
    assert.equal(gs.attempts()[0].closed, false);
});

test("estimate is the heaviest closed setting per hand", () => {
    const gs = load();
    let t = calibrate(gs);
    t = attempt(gs, t, 40, "Right", () => 10);
    t = attempt(gs, t, 80, "Right", () => 10);
    t = attempt(gs, t, 100, "Right", () => 25);     // fails
    t = attempt(gs, t, 50, "Left", () => 10);
    const e = gs.estimates();
    assert.equal(e.Right, 80);
    assert.equal(e.Left, 50);
});

test("attempt needs a calibrated range and a setting", () => {
    const gs = load();
    assert.match(gs.startAttempt(0, 50, "Right"), /Calibrate/);
    calibrate(gs);
    assert.match(gs.startAttempt(0, 0, "Right"), /setting/);
});

test("calibration with no gripper visible fails and keeps the old range", () => {
    const gs = load();
    let t = calibrate(gs);
    gs.startCalibration(t);
    t = run(gs, t, 3100, () => null);
    assert.equal(gs.isBusy(), false);
    assert.equal(Math.round(gs.getRange().open), 40);
});

test("a calibration with too small a range is rejected", () => {
    const gs = load();
    gs.startCalibration(0);
    let t = run(gs, 0, 3100, () => 20);
    run(gs, t, 4100, () => 18);
    assert.equal(gs.getRange(), null);
});

test("a partial closure on a heavy setting is turned into a strength estimate", () => {
    const gs = load();
    let t = calibrate(gs);                          // open 40, closed 10
    // angle 23.8 deg is 54% of the way from 40 to 10
    attempt(gs, t, 120, "Right", () => 23.8);
    const [a] = gs.attempts();
    assert.equal(a.closed, false);
    assert.equal(a.peakPct, 54);
    assert.equal(a.estLb, 65);                      // 120 lb * 0.54
    const s = gs.strength().Right;
    assert.equal(s.lb, 65);
    assert.equal(s.partial, true);
    assert.match(s.basis, /54% closed at 120 lb/);
});

test("a heavier closed setting beats a partial estimate, a lighter one does not", () => {
    // closed 80 lb, then 54% at 120 lb (about 65 lb) -> 80 lb wins
    let gs = load();
    let t = calibrate(gs);
    t = attempt(gs, t, 80, "Right", () => 10);
    attempt(gs, t, 120, "Right", () => 23.8);
    assert.equal(gs.strength().Right.lb, 80);
    assert.equal(gs.strength().Right.partial, false);

    // closed 40 lb, then 54% at 120 lb (about 65 lb) -> the partial estimate wins
    gs = load();
    t = calibrate(gs);
    t = attempt(gs, t, 40, "Right", () => 10);
    attempt(gs, t, 120, "Right", () => 23.8);
    assert.equal(gs.strength().Right.lb, 65);
    assert.equal(gs.strength().Right.partial, true);
});

test("strength is tracked separately for each hand", () => {
    const gs = load();
    let t = calibrate(gs);
    t = attempt(gs, t, 60, "Right", () => 10);
    attempt(gs, t, 100, "Left", () => 25);          // 50% -> 50 lb
    const s = gs.strength();
    assert.equal(s.Right.lb, 60);
    assert.equal(s.Left.lb, 50);
});

test("no attempts means no strength estimate", () => {
    const gs = load();
    assert.deepEqual(JSON.parse(JSON.stringify(gs.strength())), { Left: null, Right: null });
});
