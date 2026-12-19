const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

const DreameHiddenRoomRecovery = require("../../../../lib/robots/dreame/DreameHiddenRoomRecovery");
const DreameMapResetCapability = require("../../../../lib/robots/dreame/capabilities/DreameMapResetCapability");
const DreameMapSegmentEditCapability = require("../../../../lib/robots/dreame/capabilities/DreameMapSegmentEditCapability");
const DreameSegmentPreferencesCapability = require("../../../../lib/robots/dreame/capabilities/DreameSegmentPreferencesCapability");
const DreameValetudoRobot = require("../../../../lib/robots/dreame/DreameValetudoRobot");
const entities = require("../../../../lib/entities");
const mapEntities = require("../../../../lib/entities/map");
const RobotFirmwareError = require("../../../../lib/core/RobotFirmwareError");
const ValetudoMapSegment = require("../../../../lib/entities/core/ValetudoMapSegment");


const makeCapability = (resultCode = 0, status = entities.state.attributes.StatusStateAttribute.VALUE.DOCKED) => {
    const calls = {
        payloads: []
    };
    const robot = Object.assign(Object.create(DreameValetudoRobot.prototype), {
        dreameMapState: {
            knownMapIds: [64]
        },
        state: {
            map: new mapEntities.ValetudoMap({
                metaData: {dreameRismMapId: 64},
                size: {x: 10, y: 10},
                pixelSize: 5,
                layers: [
                    new mapEntities.MapLayer({
                        type: mapEntities.MapLayer.TYPE.SEGMENT,
                        pixels: [1, 1],
                        metaData: {
                            segmentId: "5",
                            name: "Kitchen",
                            cleanOrder: 2,
                            dreameCleanSet: [3, 16, 2, 2, 0, 33],
                            dreameSuctionLevel: 3,
                            dreameWaterVolume: 16,
                            dreameCleaningTimes: 2,
                            dreameCleaningMode: 0,
                            dreameMoppingSettings: 33,
                            dreameVisibility: true
                        }
                    }),
                    new mapEntities.MapLayer({
                        type: mapEntities.MapLayer.TYPE.SEGMENT,
                        pixels: [2, 2],
                        metaData: {
                            segmentId: "7",
                            name: "Hall",
                            cleanOrder: 1,
                            dreameCleanSet: [1, 10, 1, 1, 2, 546],
                            dreameSuctionLevel: 1,
                            dreameWaterVolume: 10,
                            dreameCleaningTimes: 1,
                            dreameCleaningMode: 2,
                            dreameMoppingSettings: 546,
                            dreameVisibility: false
                        }
                    }),
                    new mapEntities.MapLayer({
                        type: mapEntities.MapLayer.TYPE.SEGMENT,
                        pixels: [3, 3],
                        metaData: {segmentId: "16", name: "Unordered"}
                    }),
                    new mapEntities.MapLayer({
                        type: mapEntities.MapLayer.TYPE.WALL,
                        pixels: [4, 4]
                    })
                ],
                entities: []
            }),
            getFirstMatchingAttribute: () => {
                return {value: status};
            }
        },
        sendDreameMapEditAction: async (payload, miotActions, miotProperties, options) => {
            calls.payloads.push({
                payload: payload,
                miotActions: miotActions,
                miotProperties: miotProperties,
                options: options
            });
            return resultCode;
        },
        pollMap: () => undefined
    });

    return {
        capability: new DreameSegmentPreferencesCapability({
            robot: robot,
            miot_actions: {
                map_edit: {
                    siid: 6,
                    aiid: 2
                }
            },
            miot_properties: {
                mapDetails: {
                    piid: 4
                },
                actionResult: {
                    piid: 6
                }
            }
        }),
        calls: calls,
        robot: robot
    };
};

describe("DreameSegmentPreferencesCapability", function() {
    it("should expose segment clean order from the current map", async function() {
        const {capability} = makeCapability();

        assert.deepEqual((await capability.getState()), {
            segments: [
                {
                    id: "7",
                    name: "Hall",
                    cleanOrder: 1,
                    visibility: "hidden",
                    preferences: {
                        suctionLevel: 1,
                        waterVolume: 10,
                        cleaningTimes: 1,
                        cleaningMode: 2,
                        moppingSettings: 546
                    }
                },
                {
                    id: "5",
                    name: "Kitchen",
                    cleanOrder: 2,
                    visibility: "visible",
                    preferences: {
                        suctionLevel: 3,
                        waterVolume: 16,
                        cleaningTimes: 2,
                        cleaningMode: 0,
                        moppingSettings: 33
                    }
                }
            ]
        });
    });

    it("stores and clears a hidden-room destination without editing the firmware map", async () => {
        const {capability, calls, robot} = makeCapability();
        const settings = new Map();
        robot.config = settings;
        robot.dreameMapState.knownMapIds.push(66);
        await capability.setRecoveryFloor("64", "7", "66");
        const room = async () => (await capability.getState("64")).segments.find(entry => entry.id === "7");
        assert.equal((await room()).recoveryFloorId, "66");
        await assert.rejects(capability.setRecoveryFloor("64", "7", "64"));
        await assert.rejects(capability.setRecoveryFloor("64", "7", "99"));
        await assert.rejects(capability.setRecoveryFloor("64", "5", "66"));
        await capability.setRecoveryFloor("64", "7", null);
        assert.equal((await room()).recoveryFloorId, null);
        assert.equal((await room()).visibility, "hidden");
        assert.deepEqual(calls.payloads, []);
    });

    it("clears a recovery rule when showing a hidden room and keeps it if firmware rejects the change", async () => {
        // Arrange
        const {capability, robot} = makeCapability(0);
        const settings = new Map();
        robot.config = settings;
        robot.dreameMapState.knownMapIds.push(66);
        await capability.setRecoveryFloor("64", "7", "66");

        const {capability: failingCapability, robot: failingRobot} = makeCapability(7);
        const failingSettings = new Map([["dreameHiddenRoomRecovery", [{mapId: "64", segmentId: "7", destinationMapId: "66"}]]]);
        failingRobot.config = failingSettings;
        failingRobot.dreameMapState.knownMapIds.push(66);

        // Act
        await capability.setSegmentVisibility("7", "visible", "64");
        let firmwareError;
        try {
            await failingCapability.setSegmentVisibility("7", "visible", "64");
        } catch (e) {
            firmwareError = e;
        }

        // Assert
        assert.deepEqual(DreameHiddenRoomRecovery.rules(settings), []);
        assert.ok(firmwareError instanceof RobotFirmwareError);
        assert.deepEqual(DreameHiddenRoomRecovery.rules(failingSettings), [
            {mapId: "64", segmentId: "7", destinationMapId: "66"}
        ]);
    });

    it("omits deleted destination floors from state, skips no-op writes, and rejects missing map ids", async () => {
        // Arrange
        const {capability, robot} = makeCapability();
        let writeCount = 0;
        const raw = new Map();
        robot.config = {
            get: key => raw.get(key),
            set: (key, value) => {
                writeCount++;
                raw.set(key, value);
            }
        };
        robot.dreameMapState.knownMapIds.push(66);

        // Act
        await capability.setRecoveryFloor("64", "7", "66");
        await capability.setRecoveryFloor("64", "7", "66");
        let missingMapError;
        try {
            await capability.setRecoveryFloor(undefined, "7", "66");
        } catch (e) {
            missingMapError = e;
        }
        robot.dreameMapState.knownMapIds = [64];
        const stateAfterExternalDelete = await capability.getState("64");

        // Assert
        assert.equal(writeCount, 1);
        assert.ok(missingMapError instanceof Error);
        assert.equal(stateAfterExternalDelete.segments.find(entry => entry.id === "7").recoveryFloorId, null);
    });

    it("parses recovery rules defensively and freezes rule entries", () => {
        // Arrange
        const config = new Map([[
            "dreameHiddenRoomRecovery",
            [
                {mapId: "68", segmentId: "7", destinationMapId: "66"},
                {mapId: "68", segmentId: "7", destinationMapId: "64"},
                {mapId: "68", segmentId: "5", destinationMapId: "68"},
                {mapId: "068", segmentId: "5", destinationMapId: "66"},
                {mapId: "68", segmentId: "bad", destinationMapId: "66"},
                null
            ]
        ]]);

        // Act
        const parsed = DreameHiddenRoomRecovery.rules(config);

        // Assert
        assert.deepEqual(parsed, [{mapId: "68", segmentId: "7", destinationMapId: "64"}]);
        assert.equal(Object.isFrozen(parsed[0]), true);
        assert.equal(Reflect.set(parsed[0], "destinationMapId", "99"), false);
        assert.equal(parsed[0].destinationMapId, "64");
    });

    it("forgets affected recovery rules when segments are joined, split, or the map is reset", async () => {
        // Arrange
        const {robot} = makeCapability();
        const config = new Map([[
            "dreameHiddenRoomRecovery",
            [
                {mapId: "64", segmentId: "7", destinationMapId: "66"},
                {mapId: "64", segmentId: "5", destinationMapId: "66"},
                {mapId: "68", segmentId: "2", destinationMapId: "64"},
                {mapId: "68", segmentId: "3", destinationMapId: "66"}
            ]
        ]]);
        robot.config = config;
        robot.clearValetudoMap = () => undefined;
        const miotOpts = {
            robot: robot,
            miot_actions: {map_edit: {siid: 6, aiid: 2}},
            miot_properties: {mapDetails: {piid: 4}, actionResult: {piid: 6}}
        };
        const segmentEdit = new DreameMapSegmentEditCapability(miotOpts);
        const mapReset = new DreameMapResetCapability(miotOpts);

        // Act
        await segmentEdit.joinSegments(new ValetudoMapSegment({id: "7"}), new ValetudoMapSegment({id: "16"}), "64");
        const afterJoin = DreameHiddenRoomRecovery.rules(config);

        await segmentEdit.splitSegment(new ValetudoMapSegment({id: "5"}), {x: 10, y: 10}, {x: 20, y: 20}, "64");
        const afterSplit = DreameHiddenRoomRecovery.rules(config);

        await mapReset.reset();
        const afterReset = DreameHiddenRoomRecovery.rules(config);

        // Assert
        assert.deepEqual(afterJoin, [
            {mapId: "64", segmentId: "5", destinationMapId: "66"},
            {mapId: "68", segmentId: "2", destinationMapId: "64"},
            {mapId: "68", segmentId: "3", destinationMapId: "66"}
        ]);
        assert.deepEqual(afterSplit, [
            {mapId: "68", segmentId: "2", destinationMapId: "64"},
            {mapId: "68", segmentId: "3", destinationMapId: "66"}
        ]);
        assert.deepEqual(afterReset, [
            {mapId: "68", segmentId: "3", destinationMapId: "66"}
        ]);
    });

    it("should save persistent segment clean order", async function() {
        const {capability, calls} = makeCapability();

        await capability.setSegmentOrder(["5", "7"]);

        assert.deepEqual(calls.payloads[0].payload, {cleanOrder: [5, 7]});
        assert.deepEqual(calls.payloads[0].miotActions, {map_edit: {siid: 6, aiid: 2}});
        assert.deepEqual(calls.payloads[0].miotProperties, {
            mapDetails: {piid: 4},
            actionResult: {piid: 6}
        });
        assert.deepEqual(calls.payloads[0].options, {timeout: 5000});
    });

    it("should target saved maps by explicit map id", async function() {
        const {capability, calls} = makeCapability();

        await capability.setSegmentOrder(["5", "7"], "64");

        assert.deepEqual(calls.payloads[0].payload, {cleanOrder: [5, 7], mapid: 64});
        await assert.rejects(capability.setSegmentOrder(["5", "7"], "68"), {
            message: "No full editable saved map available for map '68'."
        });
        assert.equal(calls.payloads.length, 1);
    });

    it("should reject unknown segment ids before sending a firmware command", async function() {
        const {capability, calls} = makeCapability();

        try {
            await capability.setSegmentOrder(["5", "99"]);
            throw new Error("Expected setSegmentOrder to throw");
        } catch (e) {
            assert.equal(e.message, "Unknown segment '99'.");
        }

        assert.equal(calls.payloads.length, 0);
    });

    it("should reject duplicate segment ids before sending a firmware command", async function() {
        const {capability, calls} = makeCapability();

        try {
            await capability.setSegmentOrder(["5", "5"]);
            throw new Error("Expected setSegmentOrder to throw");
        } catch (e) {
            assert.equal(e.message, "Duplicate segment '5'.");
        }

        assert.equal(calls.payloads.length, 0);
    });

    it("should reject unordered transient segments in clean order payloads", async function() {
        const {capability, calls} = makeCapability();

        try {
            await capability.setSegmentOrder(["5", "7", "16"]);
            throw new Error("Expected setSegmentOrder to throw");
        } catch (e) {
            assert.equal(e.message, "Segment '16' does not have persistent clean order metadata.");
        }

        assert.equal(calls.payloads.length, 0);
    });

    it("should reject incomplete clean order payloads", async function() {
        const {capability, calls} = makeCapability();

        try {
            await capability.setSegmentOrder(["5"]);
            throw new Error("Expected setSegmentOrder to throw");
        } catch (e) {
            assert.equal(e.message, "Clean order must include every ordered segment exactly once.");
        }

        assert.equal(calls.payloads.length, 0);
    });

    it("should save persistent segment suction preference with the full cleanset table", async function() {
        const {capability, calls} = makeCapability();

        await capability.setSegmentPreference("7", "suctionLevel", 2);

        assert.deepEqual(calls.payloads[0].payload, {
            customeClean: [
                [5, 3, 16, 2, 0, 33],
                [7, 2, 10, 1, 2, 546]
            ]
        });
    });

    it("should reject unknown segment preference keys before sending a firmware command", async function() {
        const {capability, calls} = makeCapability();

        try {
            await capability.setSegmentPreference("7", "notASetting", 2);
            throw new Error("Expected setSegmentPreference to throw");
        } catch (e) {
            assert.equal(e.message, "Unknown segment preference 'notASetting'.");
        }

        assert.equal(calls.payloads.length, 0);
    });

    it("should reject clean order changes while the robot is active", async function() {
        const {capability} = makeCapability(0, entities.state.attributes.StatusStateAttribute.VALUE.CLEANING);

        try {
            await capability.setSegmentOrder(["5", "7"]);
            throw new Error("Expected setSegmentOrder to throw");
        } catch (e) {
            assert.equal(e.message, "Cannot edit segment preferences while the robot is active.");
        }
    });

    it("should throw firmware errors for failed clean order changes", async function() {
        const {capability} = makeCapability(7);

        try {
            await capability.setSegmentOrder(["5", "7"]);
            throw new Error("Expected setSegmentOrder to throw");
        } catch (e) {
            assert.ok(e instanceof RobotFirmwareError);
        }
    });

    it("should save segment visibility", async function() {
        const {capability, calls} = makeCapability();

        await capability.setSegmentVisibility("5", "hidden");

        assert.deepEqual(calls.payloads[0].payload, {delsr: [5, 7]});
    });
});
