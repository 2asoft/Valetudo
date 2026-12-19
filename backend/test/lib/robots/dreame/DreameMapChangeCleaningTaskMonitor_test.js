const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const {setImmediate: nextTurn} = require("node:timers/promises");

const DreameL10SProUltraHeatValetudoRobot = require("../../../../lib/robots/dreame/DreameL10SProUltraHeatValetudoRobot");
const DreameMapChangeCleaningTaskMonitor = require("../../../../lib/robots/dreame/DreameMapChangeCleaningTaskMonitor");
const entities = require("../../../../lib/entities");

const stateAttrs = entities.state.attributes;

const makeStatus = (value, flag = stateAttrs.StatusStateAttribute.FLAG.NONE) => {
    return new stateAttrs.StatusStateAttribute({
        value: value,
        flag: flag
    });
};

class FakeRobot {
    constructor(mapId, mapNames = {64: "Lower floor", 68: "Upper floor"}) {
        this.mapId = mapId;
        this.mapNames = mapNames;
        this.mapListeners = [];
        this.events = [];
        this.state = new entities.state.RobotState({
            map: {}
        });
        this.state.upsertFirstMatchingAttribute(makeStatus(stateAttrs.StatusStateAttribute.VALUE.DOCKED));
        this.valetudoEventStore = {
            raise: event => {
                this.events.push(event);
            }
        };
    }

    getCurrentDreameSavedMapId() {
        return this.mapId;
    }

    getDreameSavedMapName(mapId) {
        const name = this.mapNames[mapId];

        return typeof name === "string" && name.trim().length > 0 ? name.trim() : undefined;
    }

    onMapUpdated(listener) {
        this.mapListeners.push(listener);
    }

    emitMap(mapId) {
        this.mapId = mapId;
        this.mapListeners.forEach(listener => listener());
    }

    setStatus(value, flag) {
        this.state.upsertFirstMatchingAttribute(makeStatus(value, flag));
    }

    async pollState() {
        return this.state;
    }
}

const makeMonitor = (options = {}) => {
    const robot = options.robot ?? new FakeRobot(64);
    const calls = [];
    let preferenceEnabled = options.preferenceEnabled ?? true;

    const actions = {
        start: async () => {
            calls.push("start");
            await options.onStart?.(robot);
        },
        stop: async () => {
            calls.push("stop");
            if (options.stopLeavesResumable === true) {
                robot.setStatus(
                    stateAttrs.StatusStateAttribute.VALUE.DOCKED,
                    stateAttrs.StatusStateAttribute.FLAG.RESUMABLE
                );
            } else {
                robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.PAUSED);
            }
            await options.onStop?.(robot);
        },
        home: async () => {
            calls.push("home");
            if (options.onHome) {
                await options.onHome(robot);
            } else {
                robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.DOCKED);
            }
        }
    };
    const segmentPreferencesApplyControl = {
        isEnabled: async () => {
            calls.push("read_preferences");

            if (options.preferenceReadError) {
                throw options.preferenceReadError;
            }

            if (options.preferenceReadResults?.length > 0) {
                return options.preferenceReadResults.shift();
            }

            return preferenceEnabled;
        },
        enable: async () => {
            calls.push("enable_preferences");

            await options.onEnablePreferences?.(robot);
            preferenceEnabled = options.preferenceWriteDoesNotApply !== true;
        },
        disable: async () => {
            calls.push("disable_preferences");

            preferenceEnabled = options.preferenceWriteDoesNotApply === true;
        }
    };

    const monitor = new DreameMapChangeCleaningTaskMonitor({
        robot: robot,
        actions: actions,
        selectMap: options.selectMap,
        hasNoCleaningProgress: options.hasNoCleaningProgress,
        segmentPreferencesApplyControl: segmentPreferencesApplyControl,
        pollIntervalMs: 0,
        stopTimeoutMs: 50,
        returnToDockTimeoutMs: 50,
        preferenceTimeoutMs: options.preferenceTimeoutMs ?? 10,
        maxFullCleanupMapChanges: options.maxFullCleanupMapChanges ?? 3
    });

    return {monitor: monitor, robot: robot, calls: calls};
};

const startFullAndMarkActive = async (fixture) => {
    await fixture.monitor.startOrResumeFullCleanup();
    fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
};

describe("DreameMapChangeCleaningTaskMonitor", function() {
    it("should capture the firmware preference source before a fresh full cleanup", async function() {
        const fixture = makeMonitor({preferenceEnabled: true});

        await fixture.monitor.startOrResumeFullCleanup();

        assert.deepEqual(fixture.calls, ["read_preferences", "start"]);
    });

    it("should not START when the initial preference source cannot be read", async function() {
        const readError = new Error("read failed");
        const fixture = makeMonitor({preferenceReadError: readError});

        await assert.rejects(fixture.monitor.startOrResumeFullCleanup(), readError);

        assert.deepEqual(fixture.calls, ["read_preferences"]);
    });

    it("should resume without recapturing or replacing full-clean intent", async function() {
        const fixture = makeMonitor({preferenceEnabled: false});
        await startFullAndMarkActive(fixture);
        fixture.robot.setStatus(
            stateAttrs.StatusStateAttribute.VALUE.PAUSED,
            stateAttrs.StatusStateAttribute.FLAG.RESUMABLE
        );

        await fixture.monitor.startOrResumeFullCleanup();

        assert.deepEqual(fixture.calls, ["read_preferences", "start", "start"]);
    });

    it("should wait for an in-flight resume START before handling a map change", async function() {
        let releaseResumeStart;
        let markResumeStart;
        const resumeStartEntered = new Promise(resolve => {
            markResumeStart = resolve;
        });
        const resumeStartBlocked = new Promise(resolve => {
            releaseResumeStart = resolve;
        });
        const fixture = makeMonitor({
            onStart: async () => {
                if (fixture.calls.filter(call => call === "start").length === 2) {
                    markResumeStart();
                    await resumeStartBlocked;
                }
            }
        });
        await startFullAndMarkActive(fixture);
        fixture.robot.setStatus(
            stateAttrs.StatusStateAttribute.VALUE.PAUSED,
            stateAttrs.StatusStateAttribute.FLAG.RESUMABLE
        );

        const resume = fixture.monitor.startOrResumeFullCleanup();
        await resumeStartEntered;
        fixture.robot.emitMap(68);
        await nextTurn();

        assert.equal(fixture.calls.includes("stop"), false);

        releaseResumeStart();
        await resume;
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.filter(call => call === "start").length, 3);
        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
    });

    it("should wait for an in-flight resume START before external STOP", async function() {
        let releaseResumeStart;
        let markResumeStart;
        const resumeStartEntered = new Promise(resolve => {
            markResumeStart = resolve;
        });
        const resumeStartBlocked = new Promise(resolve => {
            releaseResumeStart = resolve;
        });
        const fixture = makeMonitor({
            onStart: async () => {
                if (fixture.calls.filter(call => call === "start").length === 2) {
                    markResumeStart();
                    await resumeStartBlocked;
                }
            }
        });
        await startFullAndMarkActive(fixture);
        fixture.robot.setStatus(
            stateAttrs.StatusStateAttribute.VALUE.PAUSED,
            stateAttrs.StatusStateAttribute.FLAG.RESUMABLE
        );

        const resume = fixture.monitor.startOrResumeFullCleanup();
        await resumeStartEntered;
        const stop = fixture.monitor.stop();
        await nextTurn();

        assert.equal(fixture.calls.includes("stop"), false);

        releaseResumeStart();
        await Promise.all([resume, stop]);

        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
    });

    it("should recover a handling operation when an in-flight resume START fails", async function() {
        let rejectResumeStart;
        let markResumeStart;
        const resumeStartEntered = new Promise(resolve => {
            markResumeStart = resolve;
        });
        const resumeStartFailed = new Promise((resolve, reject) => {
            rejectResumeStart = reject;
        });
        const fixture = makeMonitor({
            onStart: async () => {
                if (fixture.calls.filter(call => call === "start").length === 2) {
                    markResumeStart();
                    await resumeStartFailed;
                }
            }
        });
        await startFullAndMarkActive(fixture);
        fixture.robot.setStatus(
            stateAttrs.StatusStateAttribute.VALUE.PAUSED,
            stateAttrs.StatusStateAttribute.FLAG.RESUMABLE
        );

        const resume = fixture.monitor.startOrResumeFullCleanup();
        await resumeStartEntered;
        fixture.robot.emitMap(68);
        rejectResumeStart(new Error("resume failed"));

        await assert.rejects(resume, /resume failed/);
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.filter(call => call === "start").length, 3);
        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
    });

    it("should retain monitored intent after a failed resume START", async function() {
        let failResume = true;
        const fixture = makeMonitor({
            onStart: async () => {
                if (fixture.calls.filter(call => call === "start").length === 2 && failResume) {
                    failResume = false;
                    throw new Error("resume failed");
                }
            }
        });
        await startFullAndMarkActive(fixture);
        fixture.robot.setStatus(
            stateAttrs.StatusStateAttribute.VALUE.PAUSED,
            stateAttrs.StatusStateAttribute.FLAG.RESUMABLE
        );

        await assert.rejects(fixture.monitor.startOrResumeFullCleanup(), /resume failed/);

        await fixture.monitor.startOrResumeFullCleanup();
        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.filter(call => call === "start").length, 4);
        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
    });

    it("should wait for an external STOP before accepting a later START", async function() {
        let releaseStop;
        let markStop;
        const stopEntered = new Promise(resolve => {
            markStop = resolve;
        });
        const stopBlocked = new Promise(resolve => {
            releaseStop = resolve;
        });
        const fixture = makeMonitor({
            onStop: async () => {
                markStop();
                await stopBlocked;
            }
        });
        await startFullAndMarkActive(fixture);

        const stop = fixture.monitor.stop();
        await stopEntered;
        const start = fixture.monitor.startOrResumeFullCleanup();
        await nextTurn();

        assert.equal(fixture.calls.filter(call => call === "start").length, 1);

        releaseStop();
        await Promise.all([stop, start]);

        assert.equal(fixture.calls.filter(call => call === "start").length, 2);
        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
    });

    it("should bind the first authoritative map without treating it as a change", async function() {
        const robot = new FakeRobot(undefined);
        const fixture = makeMonitor({robot: robot});
        await startFullAndMarkActive(fixture);

        robot.emitMap(undefined);
        robot.emitMap(64);
        await fixture.monitor.awaitPendingTransition();

        assert.deepEqual(fixture.calls, ["read_preferences", "start"]);
        robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();
        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
    });

    it("should ignore new map epochs and poses on the same saved map", async function() {
        const fixture = makeMonitor();
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(64);
        fixture.robot.emitMap(undefined);
        fixture.robot.emitMap(64);
        await fixture.monitor.awaitPendingTransition();

        assert.deepEqual(fixture.calls, ["read_preferences", "start"]);
    });

    it("should restart a full cleanup with enabled segment preferences after a saved-map change", async function() {
        const fixture = makeMonitor({preferenceEnabled: true});
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        assert.deepEqual(fixture.calls, [
            "read_preferences",
            "start",
            "stop",
            "enable_preferences",
            "read_preferences",
            "start"
        ]);
    });

    it("should wait for the firmware to expose the restored preference source", async function() {
        const fixture = makeMonitor({
            preferenceEnabled: true,
            preferenceReadResults: [true, false, false, true]
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        assert.deepEqual(fixture.calls, [
            "read_preferences",
            "start",
            "stop",
            "enable_preferences",
            "read_preferences",
            "read_preferences",
            "read_preferences",
            "start"
        ]);
    });

    it("should restart a full cleanup with common settings after a saved-map change", async function() {
        const fixture = makeMonitor({preferenceEnabled: false});
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        assert.deepEqual(fixture.calls, [
            "read_preferences",
            "start",
            "stop",
            "disable_preferences",
            "read_preferences",
            "start"
        ]);
    });

    it("should use the latest saved map coalesced during preference restoration", async function() {
        const fixture = makeMonitor({
            onEnablePreferences: async robot => {
                robot.emitMap(66);
            }
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        fixture.robot.emitMap(66);
        await fixture.monitor.awaitPendingTransition();
        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
        assert.equal(fixture.calls.filter(call => call === "start").length, 2);
    });

    it("should coalesce a saved-map flap back to the original map", async function() {
        const fixture = makeMonitor({
            onStop: async robot => {
                robot.emitMap(64);
            }
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        fixture.robot.emitMap(64);
        await fixture.monitor.awaitPendingTransition();
        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
        assert.equal(fixture.calls.filter(call => call === "start").length, 2);
    });

    it("should keep the detected target while transient maps arrive after STOP", async function() {
        const fixture = makeMonitor({
            onStop: async robot => {
                robot.emitMap(undefined);
            }
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();
        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
        assert.equal(fixture.calls.filter(call => call === "start").length, 2);
    });

    it("should fail closed when the captured preference source cannot be reapplied", async function() {
        const fixture = makeMonitor({
            preferenceEnabled: true,
            preferenceWriteDoesNotApply: true
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        assert.deepEqual(fixture.calls.slice(0, 5), [
            "read_preferences",
            "start",
            "stop",
            "enable_preferences",
            "read_preferences"
        ]);
        assert.ok(fixture.calls.filter(call => call === "read_preferences").length > 2);
        assert.deepEqual(fixture.calls.slice(-2), ["stop", "home"]);
        assert.equal(fixture.robot.events.length, 1);
        assert.match(fixture.robot.events[0].message, /could not restart/i);
    });

    it("should fail closed after three full-clean map changes", async function() {
        const fixture = makeMonitor({maxFullCleanupMapChanges: 3});
        await startFullAndMarkActive(fixture);

        for (const mapId of [68, 64, 68]) {
            fixture.robot.emitMap(mapId);
            await fixture.monitor.awaitPendingTransition();
            fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        }

        fixture.robot.emitMap(64);
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.filter(call => call === "start").length, 4);
        assert.equal(fixture.calls.at(-1), "home");
        assert.equal(
            fixture.robot.events[0].message,
            "Full cleanup was stopped after too many saved-map changes. " +
            "Previous map: Upper floor; localized map: Lower floor."
        );
    });

    for (const taskType of ["segment", "zone"]) {
        it(`should abort and dock ${taskType} cleanup after a saved-map change`, async function() {
            const fixture = makeMonitor();

            await fixture.monitor.startMapRelativeCleanup({
                taskType: taskType,
                start: async () => {
                    fixture.calls.push(`start_${taskType}`);
                }
            });
            fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
            fixture.robot.emitMap(68);
            await fixture.monitor.awaitPendingTransition();

            assert.deepEqual(fixture.calls, [`start_${taskType}`, "stop", "home"]);
            assert.equal(fixture.robot.events.length, 1);
            assert.equal(
                fixture.robot.events[0].message,
                `${taskType === "segment" ? "Segment" : "Zone"} cleanup was aborted because localization ` +
                "changed the saved map. Previous map: Lower floor; localized map: Upper floor."
            );
        });
    }

    it("should not expose map ids when saved maps have no names", async function() {
        const fixture = makeMonitor({robot: new FakeRobot(64, {64: 64, 68: " "})});

        await fixture.monitor.startMapRelativeCleanup({
            taskType: "segment",
            start: async () => {
                fixture.calls.push("start_segment");
            }
        });
        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        assert.equal(
            fixture.robot.events[0].message,
            "Segment cleanup was aborted because localization changed the saved map. " +
            "Previous map name unavailable; localized map name unavailable."
        );
        assert.doesNotMatch(fixture.robot.events[0].message, /\b\d+\b/);
    });

    it("should identify named and unnamed maps without exposing an id", async function() {
        const fixture = makeMonitor({robot: new FakeRobot(64, {64: "Lower floor"})});

        await fixture.monitor.startMapRelativeCleanup({
            taskType: "zone",
            start: async () => {
                fixture.calls.push("start_zone");
            }
        });
        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        assert.equal(
            fixture.robot.events[0].message,
            "Zone cleanup was aborted because localization changed the saved map. " +
            "Previous map: Lower floor; localized map name unavailable."
        );
        assert.doesNotMatch(fixture.robot.events[0].message, /\b\d+\b/);
    });

    it("should not expose map ids in a full-cleanup retry-limit notification", async function() {
        const fixture = makeMonitor({
            robot: new FakeRobot(64, {}),
            maxFullCleanupMapChanges: 0
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        assert.equal(
            fixture.robot.events[0].message,
            "Full cleanup was stopped after too many saved-map changes. " +
            "Previous map name unavailable; localized map name unavailable."
        );
        assert.doesNotMatch(fixture.robot.events[0].message, /\b\d+\b/);
    });

    it("should not replace a map-relative task while its map-change abort is pending", async function() {
        const fixture = makeMonitor();

        await fixture.monitor.startMapRelativeCleanup({
            taskType: "segment",
            start: async () => {
                fixture.calls.push("start_segment");
            }
        });
        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        fixture.robot.emitMap(68);

        await assert.rejects(
            fixture.monitor.startMapRelativeCleanup({
                taskType: "zone",
                start: async () => {
                    fixture.calls.push("start_zone");
                }
            }),
            /map change/i
        );
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.includes("start_zone"), false);
        assert.deepEqual(fixture.calls, ["start_segment", "stop", "home"]);
        assert.equal(fixture.robot.events.length, 1);
    });

    it("should cancel a map-relative abort when the map flaps back before STOP", async function() {
        let releaseStart;
        const startBlocked = new Promise(resolve => {
            releaseStart = resolve;
        });
        const fixture = makeMonitor();

        const start = fixture.monitor.startMapRelativeCleanup({
            taskType: "segment",
            start: async () => {
                fixture.calls.push("start_segment");
                await startBlocked;
            }
        });
        await nextTurn();
        fixture.robot.emitMap(68);
        fixture.robot.emitMap(64);
        releaseStart();
        await start;
        await fixture.monitor.awaitPendingTransition();

        assert.deepEqual(fixture.calls, ["start_segment"]);
        assert.equal(fixture.robot.events.length, 0);
    });

    it("should replay active status after a map-relative map flap", async function() {
        let releaseStart;
        const startBlocked = new Promise(resolve => {
            releaseStart = resolve;
        });
        const fixture = makeMonitor();

        const start = fixture.monitor.startMapRelativeCleanup({
            taskType: "segment",
            start: async () => {
                fixture.calls.push("start_segment");
                await startBlocked;
            }
        });
        await nextTurn();
        fixture.robot.emitMap(68);
        fixture.robot.emitMap(64);
        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        releaseStart();
        await start;
        await fixture.monitor.awaitPendingTransition();

        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.DOCKED);
        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();
        assert.deepEqual(fixture.calls, ["start_segment"]);
    });

    it("should replay completion status after a map-relative map flap", async function() {
        const fixture = makeMonitor();

        await fixture.monitor.startMapRelativeCleanup({
            taskType: "zone",
            start: async () => {
                fixture.calls.push("start_zone");
            }
        });
        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        fixture.robot.emitMap(68);
        fixture.robot.emitMap(64);
        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.DOCKED);
        await fixture.monitor.awaitPendingTransition();

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();
        assert.deepEqual(fixture.calls, ["start_zone"]);
    });

    it("should start a requested full cleanup after a map-relative abort finishes", async function() {
        let releaseAbortStop;
        let markAbortStop;
        const abortStopEntered = new Promise(resolve => {
            markAbortStop = resolve;
        });
        const abortStopBlocked = new Promise(resolve => {
            releaseAbortStop = resolve;
        });
        const fixture = makeMonitor({
            onStop: async () => {
                markAbortStop();
                await abortStopBlocked;
            }
        });
        await fixture.monitor.startMapRelativeCleanup({
            taskType: "segment",
            start: async () => {
                fixture.calls.push("start_segment");
            }
        });
        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        fixture.robot.emitMap(68);
        await abortStopEntered;

        const fullStart = fixture.monitor.startOrResumeFullCleanup();
        await nextTurn();
        assert.equal(fixture.calls.filter(call => call === "start").length, 0);

        releaseAbortStop();
        await fullStart;
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.filter(call => call === "start").length, 1);
        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
        assert.equal(fixture.calls.filter(call => call === "home").length, 1);
    });

    it("starts a requested full cleanup after the abort commands without waiting for docking", async () => {
        // Arrange
        const f = makeMonitor({onHome: robot => robot.setStatus("returning")});
        await f.monitor.startMapRelativeCleanup({taskType: "zone", start: async () => f.calls.push("zone")});
        f.robot.setStatus("cleaning");
        f.robot.emitMap(68);
        await nextTurn();

        // Act
        await f.monitor.startOrResumeFullCleanup();

        // Assert
        assert.deepEqual(f.calls, ["zone", "stop", "home", "read_preferences", "start"]);
        assert.equal(f.robot.events.length, 1);
        assert.doesNotMatch(f.robot.events[0].message, /Returning to the dock failed/);
    });

    it("should attempt HOME when STOP does not become non-resumable", async function() {
        const fixture = makeMonitor({stopLeavesResumable: true});

        await fixture.monitor.startMapRelativeCleanup({
            taskType: "segment",
            start: async () => {
                fixture.calls.push("start_segment");
            }
        });
        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        assert.deepEqual(fixture.calls, ["start_segment", "stop", "home"]);
        assert.match(fixture.robot.events[0].message, /stop.*failed/i);
    });

    it("should wait through docked and resumable after STOP", async function() {
        // Arrange
        const fixture = makeMonitor({stopLeavesResumable: true});
        let beforePause;
        fixture.robot.pollState = async () => {
            beforePause = fixture.calls.slice();
            fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.PAUSED);
            return fixture.robot.state;
        };
        await startFullAndMarkActive(fixture);

        // Act
        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(beforePause, ["read_preferences", "start", "stop"]);
        assert.deepEqual(fixture.calls.slice(3), ["enable_preferences", "read_preferences", "start"]);
    });

    it("should reject a map-relative task while full-clean recovery STOP is in flight", async function() {
        let releaseRecoveryStop;
        let markRecoveryStop;
        const recoveryStopEntered = new Promise(resolve => {
            markRecoveryStop = resolve;
        });
        const recoveryStopBlocked = new Promise(resolve => {
            releaseRecoveryStop = resolve;
        });
        const fixture = makeMonitor({
            onStop: async () => {
                markRecoveryStop();
                await recoveryStopBlocked;
            }
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await recoveryStopEntered;
        await assert.rejects(fixture.monitor.startMapRelativeCleanup({
            taskType: "segment",
            start: async () => {
                fixture.calls.push("segment_start");
            }
        }), /map change/i);

        releaseRecoveryStop();
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
        assert.equal(fixture.calls.filter(call => call === "segment_start").length, 0);
    });

    it("should reject a map-relative task while full-clean recovery START is in flight", async function() {
        let releaseRecoveryStart;
        let markRecoveryStart;
        const recoveryStartEntered = new Promise(resolve => {
            markRecoveryStart = resolve;
        });
        const recoveryStartBlocked = new Promise(resolve => {
            releaseRecoveryStart = resolve;
        });
        const fixture = makeMonitor({
            onStart: async () => {
                if (fixture.calls.filter(call => call === "start").length === 2) {
                    markRecoveryStart();
                    await recoveryStartBlocked;
                }
            }
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await recoveryStartEntered;
        await assert.rejects(fixture.monitor.startMapRelativeCleanup({
            taskType: "segment",
            start: async () => {
                fixture.calls.push("segment_start");
            }
        }), /map change/i);

        releaseRecoveryStart();
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.filter(call => call === "start").length, 2);
        assert.equal(fixture.calls.filter(call => call === "segment_start").length, 0);
    });

    it("should not replace full-clean recovery before its STOP is dispatched", async function() {
        const fixture = makeMonitor();
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await assert.rejects(fixture.monitor.startMapRelativeCleanup({
            taskType: "zone",
            start: async () => {
                fixture.calls.push("start_zone");
            }
        }), /map change/i);
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
        assert.equal(fixture.calls.includes("start_zone"), false);
    });

    it("should recover again when the saved map changes during a recovery START", async function() {
        const fixture = makeMonitor({
            onStart: async robot => {
                if (fixture.calls.filter(call => call === "start").length === 2) {
                    robot.emitMap(66);
                }
            }
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.filter(call => call === "start").length, 3);
        assert.equal(fixture.calls.filter(call => call === "stop").length, 2);
    });

    it("should replay active status received during a recovery START", async function() {
        let releaseRecoveryStart;
        let markRecoveryStart;
        const recoveryStartEntered = new Promise(resolve => {
            markRecoveryStart = resolve;
        });
        const recoveryStartBlocked = new Promise(resolve => {
            releaseRecoveryStart = resolve;
        });
        const fixture = makeMonitor({
            onStart: async robot => {
                if (fixture.calls.filter(call => call === "start").length === 2) {
                    robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
                    markRecoveryStart();
                    await recoveryStartBlocked;
                }
            }
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await recoveryStartEntered;
        releaseRecoveryStart();
        await fixture.monitor.awaitPendingTransition();

        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.DOCKED);
        fixture.robot.emitMap(64);
        await fixture.monitor.awaitPendingTransition();
        assert.deepEqual(fixture.calls, ["read_preferences", "start", "stop", "enable_preferences", "read_preferences", "start"]);
    });

    it("should ignore repeated START while a map change is being handled", async function() {
        let releaseStop;
        const stopBlocked = new Promise(resolve => {
            releaseStop = resolve;
        });
        const fixture = makeMonitor({
            onStop: async () => {
                await stopBlocked;
            }
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        await nextTurn();
        await fixture.monitor.startOrResumeFullCleanup();
        releaseStop();
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.filter(call => call === "start").length, 2);
        assert.equal(fixture.calls.includes("home"), false);
    });

    it("should coalesce duplicate map updates into one recovery", async function() {
        let releaseStop;
        const stopBlocked = new Promise(resolve => {
            releaseStop = resolve;
        });
        const fixture = makeMonitor({
            onStop: async () => {
                await stopBlocked;
            }
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        fixture.robot.emitMap(68);
        fixture.robot.emitMap(68);
        releaseStop();
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
        assert.equal(fixture.calls.filter(call => call === "start").length, 2);
    });

    it("should wait for an in-flight START before sending an external STOP", async function() {
        let releaseStart;
        const startBlocked = new Promise(resolve => {
            releaseStart = resolve;
        });
        const fixture = makeMonitor({
            onStart: async () => {
                await startBlocked;
            }
        });

        const start = fixture.monitor.startOrResumeFullCleanup();
        await nextTurn();
        const stop = fixture.monitor.stop();
        await nextTurn();

        assert.deepEqual(fixture.calls, ["read_preferences", "start"]);

        releaseStart();
        await start;
        await stop;

        assert.deepEqual(fixture.calls, ["read_preferences", "start", "stop"]);
    });

    it("should not restart after an external STOP cancels in-flight recovery", async function() {
        let releaseStop;
        const stopBlocked = new Promise(resolve => {
            releaseStop = resolve;
        });
        const fixture = makeMonitor({
            onStop: async () => {
                await stopBlocked;
            }
        });
        await startFullAndMarkActive(fixture);

        fixture.robot.emitMap(68);
        const externalStop = fixture.monitor.stop();
        releaseStop();
        await externalStop;
        await fixture.monitor.awaitPendingTransition();

        assert.equal(fixture.calls.filter(call => call === "start").length, 1);
    });

    it("should not clear an operation from the stale docked state immediately after START", async function() {
        const fixture = makeMonitor();

        await fixture.monitor.startOrResumeFullCleanup();
        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.DOCKED);

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();
        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);

        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        fixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.DOCKED);

        fixture.robot.emitMap(64);
        await fixture.monitor.awaitPendingTransition();
        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
    });

    it("should not treat docked and resumable as completion", async function() {
        const fixture = makeMonitor();
        await startFullAndMarkActive(fixture);

        fixture.robot.setStatus(
            stateAttrs.StatusStateAttribute.VALUE.DOCKED,
            stateAttrs.StatusStateAttribute.FLAG.RESUMABLE
        );

        fixture.robot.emitMap(68);
        await fixture.monitor.awaitPendingTransition();
        assert.equal(fixture.calls.filter(call => call === "stop").length, 1);
    });
});

describe("firmware-initiated full cleaning", () => {
    const setup = () => {
        const robot = Object.create(DreameL10SProUltraHeatValetudoRobot.prototype);
        const fake = new FakeRobot(68);
        Object.assign(robot, fake);
        robot.onMapUpdated = fake.onMapUpdated.bind(fake);
        robot.state.map = {metaData: {dreameMapId: 8, dreameRismMapId: 68}};
        robot.dreameMapState = {knownMapIds: [66, 68], selectedMapId: 68, mapInfoById: {}};
        robot.ephemeralState = {mode: 17, taskStatus: 0, errorCode: "0"};
        robot.pollMap = () => undefined;
        robot.pollState = async () => robot.state;
        robot.sendCloud = async () => undefined;
        robot.emitStateAttributesUpdated = () => undefined;
        robot.setStatus = fake.setStatus.bind(fake);
        const f = makeMonitor({robot: robot});
        robot.cleaningTaskMonitor = f.monitor;
        const report = (mode, task) => robot.onIncomingCloudMessage({
            method: "properties_changed",
            params: [{siid: 4, piid: 1, value: mode}, {siid: 4, piid: 7, value: task}]
        });
        const switchFloor = () => {
            robot.state.map.metaData = {dreameMapId: 9, dreameRismMapId: 66};
            fake.emitMap(66);
        };
        return {...f, report: report, switchFloor: switchFloor};
    };

    it("tracks a physical full start without sending Start until the floor changes", async () => {
        // Arrange
        const f = setup();

        // Act
        f.report(2, 1);
        f.report(2, 1);
        const beforeSwitch = f.calls.slice();
        f.switchFloor();
        await f.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(beforeSwitch, ["read_preferences"]);
        assert.deepEqual(f.calls, ["read_preferences", "stop", "enable_preferences", "read_preferences", "start"]);
    });

    it("adopts the start notification even when a poll observes the task first", async () => {
        // Arrange
        const f = setup();
        f.robot.parseAndUpdateState([{siid: 4, piid: 1, value: 2}, {siid: 4, piid: 7, value: 1}]);

        // Act
        f.report(2, 1);
        f.switchFloor();
        await f.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(f.calls, ["read_preferences", "stop", "enable_preferences", "read_preferences", "start"]);
    });

    it("does not carry a completed segment job into a new full start during the return trip", async () => {
        // Arrange
        const f = setup();
        await f.monitor.startMapRelativeCleanup({taskType: "segment", start: async () => f.report(18, 3)});
        f.report(3, 0);

        // Act
        f.report(2, 1);
        f.switchFloor();
        await f.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(f.calls, ["read_preferences", "stop", "enable_preferences", "read_preferences", "start"]);
    });

    it("does not adopt room, zone, or mapping jobs, or running tasks seen in a poll", async () => {
        // Arrange
        const f = setup();

        // Act
        f.report(18, 3);
        f.report(17, 0);
        f.report(19, 2);
        f.report(17, 0);
        f.report(21, 5);
        f.report(17, 0);
        f.robot.parseAndUpdateState([{siid: 4, piid: 1, value: 2}, {siid: 4, piid: 7, value: 1}]);
        f.switchFloor();
        await f.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(f.calls, []);
    });
});

describe("full cleanup from a configured hidden room", () => {
    const setup = async (options = {}) => {
        const robot = new FakeRobot(68, {64: "Lower floor", 66: "Entry floor", 68: "Upper floor"});
        robot.config = {
            get: () => options.rules ?? [{mapId: "68", segmentId: "7", destinationMapId: "66"}]
        };
        robot.dreameMapState = {knownMapIds: [64, 66, 68], selectedMapId: 68};
        robot.state.map = {metaData: {dreameMapId: 8, dreameRismMapId: 68}};
        let confirmSelection;
        const selection = new Promise(resolve => {
            confirmSelection = resolve;
        });
        const selected = [];
        const fixture = makeMonitor({
            robot: robot,
            onStop: options.onStop ?? (() => robot.setStatus("idle")),
            hasNoCleaningProgress: options.hasNoCleaningProgress,
            selectMap: options.omitSelectMap ? undefined : (async id => {
                selected.push(id);
                robot.dreameMapState.selectedMapId = Number(id);
                confirmSelection();
            }),
            preferenceTimeoutMs: options.preferenceTimeoutMs ?? 50,
            maxFullCleanupMapChanges: options.maxFullCleanupMapChanges
        });
        await startFullAndMarkActive(fixture);
        const fault = (hidden, vendorErrorCode = hidden ? "78" : "62") => robot.state.upsertFirstMatchingAttribute(new stateAttrs.StatusStateAttribute({
            value: "error",
            error: {vendorErrorCode: vendorErrorCode},
            metaData: {dreameHiddenRoomFault: hidden, dreameRouteOnlyFault: !hidden && vendorErrorCode === "62"}
        }));
        const pose = (segmentId, timestamp = Date.now(), epoch = 9) => {
            robot.state.map.metaData = {
                dreameMapId: epoch, dreameRismMapId: 68, dreameHiddenRoomPose: {segmentId: segmentId, timestamp: timestamp}
            };
            robot.emitMap(68);
        };
        return {...fixture, selected: selected, selection: selection, fault: fault, pose: pose};
    };

    it("honors a manual Start while checking an unconfirmed route fault", async () => {
        // Arrange
        const f = await setup();
        f.fault(false);

        // Act
        await f.monitor.startOrResumeFullCleanup();
        await f.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(f.calls.filter(call => call === "start"), ["start", "start"]);
        assert.deepEqual(f.selected, []);
    });

    it("allows a new room job to replace a route fault check before recovery starts", async () => {
        // Arrange
        const f = await setup();
        f.fault(false);

        // Act
        await f.monitor.startMapRelativeCleanup({taskType: "segment", start: async () => f.calls.push("room")});

        // Assert
        assert.deepEqual(f.calls, ["read_preferences", "start", "room"]);
        assert.deepEqual(f.selected, []);
    });

    it("switches a stopped robot with a latched route fault only after verifying zero progress", async () => {
        // Arrange
        const f = await setup({
            hasNoCleaningProgress: async () => true,
            onStop: robot => robot.state.upsertFirstMatchingAttribute(new stateAttrs.StatusStateAttribute({
                value: "error",
                error: {vendorErrorCode: "62"},
                metaData: {dreameRouteOnlyFault: true, dreameStoppedWithRouteFault: true}
            }))
        });
        f.pose("7");
        f.robot.pollState = async () => {
            if (f.robot.mapId === 66) {
                f.robot.setStatus("cleaning");
            }
            return f.robot.state;
        };

        // Act
        f.fault(false);
        await Promise.race([f.selection, f.monitor.awaitPendingTransition()]);
        f.robot.emitMap(66);
        await f.monitor.awaitPendingTransition();
        await f.robot.pollState();
        await f.monitor.trackFirmwareFullCleanup();

        // Assert
        assert.deepEqual(f.selected, ["66"]);
        assert.deepEqual(f.calls, ["read_preferences", "start", "stop", "enable_preferences", "read_preferences", "start"]);
    });

    it("leaves a route fault alone after cleaning progress", async () => {
        // Arrange
        const f = await setup({hasNoCleaningProgress: async () => false});
        f.pose("7");

        // Act
        f.fault(false);
        await f.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(f.calls, ["read_preferences", "start"]);
        assert.deepEqual(f.selected, []);
    });

    it("waits through fault 62 for 78 and restarts once the destination is loaded", async () => {
        // Arrange
        const f = await setup();

        // Act
        f.fault(false);
        f.pose("7");
        await nextTurn();
        const selectedWhileOnly62 = f.selected.slice();
        f.fault(true, "62");
        await f.selection;
        const selectedAfter78 = f.selected.slice();
        const callsBeforeDestinationMap = f.calls.slice();
        f.robot.emitMap(66);
        await f.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(selectedWhileOnly62, []);
        assert.deepEqual(selectedAfter78, ["66"]);
        assert.deepEqual(callsBeforeDestinationMap, ["read_preferences", "start", "stop"]);
        assert.deepEqual(f.calls, ["read_preferences", "start", "stop", "enable_preferences", "read_preferences", "start"]);
    });

    it("survives a transient map frame and resumable idle before switching on fault 78 alone", async () => {
        // Arrange
        let pollCalls = 0;
        const f = await setup({
            onStop: robot => {
                robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.IDLE, stateAttrs.StatusStateAttribute.FLAG.RESUMABLE);
            }
        });
        f.robot.pollState = async () => {
            pollCalls++;
            if (pollCalls === 2) {
                f.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.IDLE, stateAttrs.StatusStateAttribute.FLAG.NONE);
            }
            return f.robot.state;
        };

        // Act
        f.fault(true, "78");
        f.robot.state.map.metaData = {dreameMapId: 9};
        f.robot.emitMap(undefined);
        await nextTurn();
        f.pose("7", Date.now() + 100, 9);
        await f.selection;
        f.robot.emitMap(66);
        await f.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(f.selected, ["66"]);
        assert.deepEqual(f.calls, ["read_preferences", "start", "stop", "enable_preferences", "read_preferences", "start"]);
    });

    it("keeps the original error for stale poses, far-future timestamps, other rooms, or route error alone", async () => {
        // Arrange
        const cases = [
            ["7", 0, 9, true],
            ["7", Date.now() + 60000, 9, true],
            ["7", undefined, 8, true],
            ["5", undefined, 9, true],
            ["7", undefined, 9, false]
        ];

        // Act & Assert
        for (const [room, timestamp, epoch, hidden] of cases) {
            const f = await setup();
            f.pose(room, timestamp, epoch);
            f.fault(hidden);
            await f.monitor.awaitPendingTransition();
            assert.deepEqual(f.selected, []);
            assert.deepEqual(f.calls, ["read_preferences", "start"]);
        }
    });

    it("honors Stop and Home while the selected destination is still loading", async () => {
        // Arrange
        const stopFixture = await setup();
        const homeFixture = await setup();

        // Act
        stopFixture.pose("7");
        stopFixture.fault(true);
        await nextTurn();
        const selectedBeforeStop = stopFixture.selected.slice();
        await stopFixture.monitor.stop();
        stopFixture.robot.emitMap(66);

        homeFixture.pose("7");
        homeFixture.fault(true);
        await nextTurn();
        const selectedBeforeHome = homeFixture.selected.slice();
        await homeFixture.monitor.home();
        homeFixture.robot.emitMap(66);

        // Assert
        assert.deepEqual(selectedBeforeStop, ["66"]);
        assert.deepEqual(stopFixture.calls, ["read_preferences", "start", "stop", "stop"]);

        assert.deepEqual(selectedBeforeHome, ["66"]);
        assert.deepEqual(homeFixture.calls, ["read_preferences", "start", "stop", "home"]);
    });

    it("hands off to normal floor localization if route error 62 clears onto another saved floor", async () => {
        // Arrange
        const f = await setup({preferenceTimeoutMs: 500});

        // Act
        f.fault(false, "62");
        await nextTurn();
        f.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        f.robot.emitMap(64);
        await f.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(f.selected, []);
        assert.deepEqual(f.calls, ["read_preferences", "start", "stop", "enable_preferences", "read_preferences", "start"]);
    });

    it("abandons fault recovery when the original full clean ends, even if another job starts before the next poll", async () => {
        for (const [value, flag] of [["idle"], ["docked"], ["paused"], ["returning"], ["manual_control"],
            ["cleaning", "zone"], ["moving", "mapping"]]) {
            const f = await setup();
            f.fault(false);
            await nextTurn();
            f.robot.setStatus(value, flag);
            f.robot.dreameMapState.selectedMapId = 64;
            f.robot.emitMap(64);
            f.robot.setStatus("cleaning");
            await f.monitor.awaitPendingTransition();

            assert.deepEqual(f.calls, ["read_preferences", "start"]);
        }
    });

    it("exits immediately when fault 62 changes to an unrelated robot error", async () => {
        // Arrange
        const f = await setup({preferenceTimeoutMs: 5000});

        // Act
        const startedAt = Date.now();
        f.fault(false, "62");
        await nextTurn();
        f.fault(false, "5");
        await f.monitor.awaitPendingTransition();
        const elapsedMs = Date.now() - startedAt;

        // Assert
        assert.ok(elapsedMs < 500, `Expected immediate exit on unrelated fault, waited ${elapsedMs}ms`);
        assert.deepEqual(f.selected, []);
    });

    it("rejects a mixed fault list led by 62 both during observation and after Stop", async () => {
        // Gen2 displays the first fault from "62,5" and omits the recovery metadata.
        const reportMixedFault = robot => robot.state.upsertFirstMatchingAttribute(new stateAttrs.StatusStateAttribute({
            value: "error",
            error: {vendorErrorCode: "62", message: "Cannot reach target"},
            metaData: {}
        }));

        const watching = await setup();
        watching.fault(false);
        await nextTurn();
        reportMixedFault(watching.robot);
        await watching.monitor.awaitPendingTransition();
        assert.deepEqual(watching.calls, ["read_preferences", "start"]);

        const stopping = await setup({onStop: reportMixedFault});
        stopping.pose("7");
        stopping.fault(true);
        await stopping.monitor.awaitPendingTransition();
        assert.deepEqual(stopping.selected, []);
        assert.deepEqual(stopping.calls, ["read_preferences", "start", "stop"]);
        assert.match(stopping.robot.events[0].message, /Cannot reach target/);
    });

    it("aborts recovery immediately if an unrelated error occurs after Stop or while waiting for the destination map", async () => {
        // Arrange
        const stopErrorFixture = await setup({
            onStop: robot => {
                robot.state.upsertFirstMatchingAttribute(new stateAttrs.StatusStateAttribute({
                    value: stateAttrs.StatusStateAttribute.VALUE.ERROR,
                    error: {vendorErrorCode: "5", message: "Bumper stuck"}
                }));
            }
        });
        const activeDuringSelectFixture = await setup();

        // Act
        stopErrorFixture.pose("7");
        stopErrorFixture.fault(true);
        await stopErrorFixture.monitor.awaitPendingTransition();
        stopErrorFixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.DOCKED);
        await stopErrorFixture.monitor.startOrResumeFullCleanup();

        activeDuringSelectFixture.pose("7");
        activeDuringSelectFixture.fault(true);
        await nextTurn();
        activeDuringSelectFixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        activeDuringSelectFixture.robot.emitMap(66);
        await activeDuringSelectFixture.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(stopErrorFixture.selected, []);
        assert.deepEqual(stopErrorFixture.calls, ["read_preferences", "start", "stop", "read_preferences", "start"]);
        assert.equal(stopErrorFixture.robot.events.length, 1);
        assert.match(stopErrorFixture.robot.events[0].message, /Bumper stuck/);

        assert.deepEqual(activeDuringSelectFixture.selected, ["66"]);
        assert.deepEqual(activeDuringSelectFixture.calls, ["read_preferences", "start", "stop"]);
        assert.equal(activeDuringSelectFixture.robot.events.length, 1);
    });

    it("bounds recovery to one automatic floor switch and respects the map-change limit without calling Home", async () => {
        // Arrange
        const onceFixture = await setup({
            rules: [
                {mapId: "68", segmentId: "7", destinationMapId: "66"},
                {mapId: "66", segmentId: "3", destinationMapId: "64"}
            ]
        });
        const zeroBudgetFixture = await setup({maxFullCleanupMapChanges: 0});

        // Act
        onceFixture.pose("7");
        onceFixture.fault(true);
        await onceFixture.selection;
        onceFixture.robot.emitMap(66);
        await onceFixture.monitor.awaitPendingTransition();
        onceFixture.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        onceFixture.robot.state.map.metaData = {
            dreameMapId: 10, dreameRismMapId: 66, dreameHiddenRoomPose: {segmentId: "3", timestamp: Date.now()}
        };
        onceFixture.fault(true);
        await onceFixture.monitor.awaitPendingTransition();

        zeroBudgetFixture.pose("7");
        zeroBudgetFixture.fault(true);
        await zeroBudgetFixture.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(onceFixture.selected, ["66"]);

        assert.deepEqual(zeroBudgetFixture.selected, []);
        assert.deepEqual(zeroBudgetFixture.calls, ["read_preferences", "start"]);
        assert.equal(zeroBudgetFixture.robot.events.length, 1);
        assert.match(zeroBudgetFixture.robot.events[0].message, /Hidden-room recovery stopped/);
    });

    it("does not intercept hidden-room faults on robots without a selectMap capability", async () => {
        // Arrange
        const f = await setup({omitSelectMap: true});

        // Act
        f.pose("7");
        f.fault(true);
        await f.monitor.awaitPendingTransition();
        f.robot.setStatus(stateAttrs.StatusStateAttribute.VALUE.CLEANING);
        f.robot.emitMap(64);
        await f.monitor.awaitPendingTransition();

        // Assert
        assert.deepEqual(f.selected, []);
        assert.deepEqual(f.calls, ["read_preferences", "start"]);
    });
});
