const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function loadApp() {
    const elements = new Map();
    let downloadLink;
    const canvasContext = {
        save() {}, clearRect() {}, drawImage() {}, restore() {},
        beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
        fillText() {}, arc() {}, fill() {}, setLineDash() {}
    };

    function getElement(id) {
        if (!elements.has(id)) {
            elements.set(id, {
                id,
                style: {},
                value: "",
                innerText: "",
                width: 1280,
                height: 720,
                addEventListener() {},
                getContext() { return canvasContext; },
                pause() {},
                load() {},
                play() {}
            });
        }
        return elements.get(id);
    }

    const document = {
        getElementById: getElement,
        createElement() {
            downloadLink = {
                setAttribute(name, value) { this[name] = value; },
                click() {}
            };
            return downloadLink;
        },
        body: { appendChild() {}, removeChild() {} }
    };

    class Hands {
        setOptions() {}
        onResults() {}
    }

    class Camera {}

    const context = {
        document,
        console: { log() {} },
        alert() {},
        Hands,
        Camera,
        drawConnectors() {},
        drawLandmarks() {},
        HAND_CONNECTIONS: [],
        markerTracker: {
            captureFrame() {},
            track() { return null; },
            isCalibrated() { return false; },
            debugBlobs() { return []; },
            requiredMarkers: 3,
            calibrate() { return true; }
        }
    };

    vm.createContext(context);
    vm.runInContext(
        fs.readFileSync(path.join(__dirname, "..", "js", "app.js"), "utf8"),
        context
    );

    return {
        run: (code) => vm.runInContext(code, context),
        getLogs: () => JSON.parse(vm.runInContext("JSON.stringify(repLogs)", context)),
        getDownloadLink: () => downloadLink
    };
}

test("finger reps log the completion value and minimum closed-phase value", () => {
    const app = loadApp();
    app.run("countFingerReps(0.5); countFingerReps(0.42); countFingerReps(0.62); countFingerReps(0.8);");

    const log = app.getLogs()[0];
    assert.match(log.timestamp, /^\d{4}-\d\d-\d\dT/);
    assert.equal(log.type, "Finger");
    assert.equal(log.count, 1);
    assert.equal(log.confidence, "0.0000");
    assert.equal(log.threshold, 0.6);
    assert.equal(log.measurement, "0.8000");
    assert.equal(log.minimumMeasurement, "0.4200");
    assert.equal(log.source, "landmarks");
    assert.equal(log.unit, "palm_ratio");
    assert.equal(log.mode, "world");
});

test("image-mode reps use normalized image units", () => {
    const app = loadApp();
    app.run("setMeasurementMode('image'); countFingerReps(0.1); countFingerReps(0.2);");

    assert.equal(app.getLogs()[0].unit, "normalized_image");
});

test("gripper angle reps record the minimum angle in degrees in the CSV", () => {
    const app = loadApp();
    app.run("gripperSource = 'angle'; els.gripperThresh.value = '30'; countGripperReps(25); countGripperReps(18); countGripperReps(32); countGripperReps(35); exportCSV();");

    const log = app.getLogs()[0];
    assert.equal(log.measurement, "35.0000");
    assert.equal(log.minimumMeasurement, "18.0000");
    assert.equal(log.source, "angle");
    assert.equal(log.unit, "degrees");

    const csv = decodeURI(app.getDownloadLink().href);
    assert.match(csv, /Measurement Value,Minimum Phase Value,Measurement Source,Measurement Unit/);
    assert.match(csv, /,Gripper,1,0\.0000,30,35\.0000,18\.0000,angle,degrees,world/);
});

test("resetting or pausing a partial rep discards its minimum", () => {
    const app = loadApp();
    app.run("countFingerReps(0.4); resetCounters(); countFingerReps(0.5); countFingerReps(0.8);");
    assert.equal(app.getLogs()[0].minimumMeasurement, "0.5000");

    app.run("resetCounters(); gripperSource = 'angle'; els.gripperThresh.value = '30'; countGripperReps(20); pauseGripperCounting(); countGripperReps(35);");
    assert.equal(app.getLogs().length, 0);
});
