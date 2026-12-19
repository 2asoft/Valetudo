const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { describe, it } = require("node:test");

const DreameMapParser = require("../../../../lib/robots/dreame/DreameMapParser");
const DreameValetudoRobot = require("../../../../lib/robots/dreame/DreameValetudoRobot");
const mapEntities = require("../../../../lib/entities/map");
const ValetudoRobot = require("../../../../lib/core/ValetudoRobot");
const {parseRotation, rotateMap} = require("../../../../lib/robots/dreame/DreameMapRotation");


describe("Dreame map edit payload helpers", function() {
    const makeRobot = (dreameMapState) => {
        const robot = Object.create(DreameValetudoRobot.prototype);

        robot.dreameMapState = {mapPreviewDataById: {}, mapPreviewCandidates: [], ...dreameMapState};

        return robot;
    };

    it("should send only the map id explicitly authorized by the caller", async function() {
        const robot = makeRobot({
            selectedMapId: 68,
            knownMapIds: [64, 68]
        });
        let sentPayload;

        Object.defineProperty(robot, "deviceId", {value: 123});
        robot.sendCommand = async(method, parameters) => {
            sentPayload = JSON.parse(parameters.in[0].value);

            return {siid: 6, aiid: 2, out: [{piid: 2, value: 0}]};
        };

        const result = await robot.sendDreameMapEditAction(
            {cm: {}},
            {map_edit: {siid: 6, aiid: 2}},
            {mapDetails: {piid: 1}, actionResult: {piid: 2}}
        );

        assert.equal(result, 0);
        assert.deepEqual(sentPayload, {cm: {}});
    });

    it("should prepare explicit edits only for the authoritative current saved map", async function() {
        const map = new mapEntities.ValetudoMap({
            metaData: {dreameRismMapId: 64},
            size: {x: 10, y: 10},
            pixelSize: 5,
            layers: [],
            entities: []
        });
        const robot = makeRobot({knownMapIds: [64, 68]});
        robot.state = {map: map};

        const prepared = await robot.prepareDreameMapEdit({cm: {}}, "64");

        assert.equal(prepared.map, map);
        assert.deepEqual(prepared.payload, {cm: {}, mapid: 64});
        await assert.rejects(robot.prepareDreameMapEdit({cm: {}}, "68"), {
            message: "No full editable saved map available for map '68'."
        });
        await assert.rejects(robot.prepareDreameMapEdit({cm: {}}, "64junk"), {
            message: "Unknown map '64junk'."
        });
    });

    it("should prefer Dreame RISM map ids for current map state", function() {
        const robot = makeRobot({
            selectedMapId: 68,
            knownMapIds: []
        });

        robot.state = {
            map: {
                metaData: {
                    dreameMapId: 5,
                    dreameRismMapId: 68
                }
            }
        };
        robot.updateDreameMapStateFromParsedMap(robot.state.map);

        assert.equal(robot.getCurrentDreameSavedMapId(), 68);
        assert.deepEqual(robot.dreameMapState.knownMapIds, [68]);
    });

    it("does not treat a raw map index as a saved floor even when the IDs coincide", function() {
        // Arrange
        const robot = makeRobot({selectedMapId: 64, knownMapIds: [2, 64, 68]});
        robot.state = {map: {metaData: {dreameMapId: 2}}};

        // Act
        robot.updateDreameMapStateFromParsedMap(robot.state.map);
        const current = robot.getCurrentDreameSavedMapId();

        // Assert
        assert.equal(current, undefined);
        assert.deepEqual(robot.dreameMapState.knownMapIds, [2, 64, 68]);
    });

    it("should not use saved-map rotation for raw map-list indexes without RISM ids", function() {
        const robot = makeRobot({
            knownMapIds: [64, 68],
            mapInfoById: {
                64: {rotation: 0},
                68: {rotation: 270}
            }
        });

        assert.equal(robot.getDreameMapRotationForParsedMap({metaData: {dreameMapId: 1}}), 0);
    });

    it("should load embedded Dreame backup map ids with divide-map data", function() {
        const originalMapBackupInfoPath = DreameValetudoRobot.MAP_BACKUP_INFO_PATH;
        const originalDivideMapPath = DreameValetudoRobot.DIVIDE_MAP_PATH;
        const mapBackupInfoPath = "/tmp/valetudo-test-map_bak_info.json";
        const divideMapPath = "/tmp/valetudo-test-DivideMap";
        const robot = makeRobot({
            selectedMapId: undefined,
            knownMapIds: [],
            mapInfoById: {}
        });

        fs.writeFileSync(mapBackupInfoPath, JSON.stringify([
            {id: 68, info: [{first: 1}]},
            {id: 62, info: [{first: 1}]}
        ]));
        fs.mkdirSync(`${divideMapPath}/68`, {recursive: true});
        DreameValetudoRobot.MAP_BACKUP_INFO_PATH = mapBackupInfoPath;
        DreameValetudoRobot.DIVIDE_MAP_PATH = divideMapPath;

        try {
            robot.loadEmbeddedDreameMapBackupInfo();
        } finally {
            DreameValetudoRobot.MAP_BACKUP_INFO_PATH = originalMapBackupInfoPath;
            DreameValetudoRobot.DIVIDE_MAP_PATH = originalDivideMapPath;
            fs.unlinkSync(mapBackupInfoPath);
            fs.rmSync(divideMapPath, {recursive: true, force: true});
        }

        assert.deepEqual(robot.dreameMapState.knownMapIds, [68]);
        assert.deepEqual(robot.dreameMapState.mapInfoById, {
            68: {name: undefined}
        });
    });

    it("should load embedded Dreame current map id without adding orphan ids as known saved maps", function() {
        const originalMapInfoPath = DreameValetudoRobot.MAP_INFO_PATH;
        const mapInfoPath = "/tmp/valetudo-test-map_info.bin";
        const robot = makeRobot({
            selectedMapId: undefined,
            knownMapIds: [62, 64],
            mapInfoById: {}
        });

        fs.writeFileSync(mapInfoPath, JSON.stringify({curr_id: 68}));
        DreameValetudoRobot.MAP_INFO_PATH = mapInfoPath;

        try {
            robot.loadEmbeddedDreameMapInfo();
        } finally {
            DreameValetudoRobot.MAP_INFO_PATH = originalMapInfoPath;
            fs.unlinkSync(mapInfoPath);
        }

        assert.equal(robot.dreameMapState.selectedMapId, 68);
        assert.deepEqual(robot.dreameMapState.knownMapIds, [62, 64]);
    });

    it("uses the saved rotation on the first live map even during a concurrent preview request", async t => {
        // Arrange
        const robot = makeRobot({knownMapIds: [66], mapInfoById: {}});
        robot.state = {};
        robot.emitMapUpdated = () => {};
        const map = new mapEntities.ValetudoMap({
            metaData: {dreameRismMapId: 66},
            size: {x: 100, y: 100},
            pixelSize: 5,
            layers: [new mapEntities.MapLayer({type: "floor", pixels: [1, 2, 9, 8]})],
            entities: [new mapEntities.PointMapEntity({type: "robot_position", points: [15, 20]})]
        });
        t.mock.method(fs, "readFileSync", () => JSON.stringify({
            curr_id: 66, mapstr: [{name: "Entry", angle: "180", map: "preview"}]
        }));
        t.mock.method(DreameMapParser, "PREPROCESS", async data => data);
        t.mock.method(DreameMapParser, "PARSE", async () => map);

        // Act
        robot.loadEmbeddedDreameMapInfo();
        const [live, preview] = await Promise.all([robot.parseMap("frame"), robot.getDreameSavedMapPreview(66)]);

        // Assert
        assert.deepEqual(live.entities[0].points, [35, 30]);
        assert.equal(live.metaData.dreameAppliedRotation, preview.metaData.dreameAppliedRotation);
        assert.equal(robot.getDreameSavedMapName(66), "Entry");
    });

    it("should parse a fresh current-map firmware object reference", async function() {
        const robot = makeRobot({});
        const rawMap = Buffer.from("raw-map-object");
        const parsedMap = new mapEntities.ValetudoMap({
            metaData: {dreameRismMapId: 68},
            size: {x: 10, y: 10},
            pixelSize: 5,
            layers: [],
            entities: []
        });

        Object.defineProperty(robot, "deviceId", {value: 123});
        robot.miotServices = {
            MAP: {
                SIID: 6,
                ACTIONS: {POLL: {AIID: 1}},
                PROPERTIES: {
                    MAP_DATA: {PIID: 1},
                    CLOUD_FILE_NAME: {PIID: 3}
                }
            }
        };
        robot.sendCommand = async() => ({code: 0, out: [{piid: 3, value: "current-object"}]});
        robot.getUploadedFDSData = objectName => objectName === "current-object" ? rawMap : undefined;
        robot.preprocessAndParseMap = async(data) => {
            assert.equal(data, rawMap);
            robot.state = {map: parsedMap};
        };
        robot.updateDreameMapStateFromParsedMap = () => {};

        await robot.executeMapPoll();

        assert.equal(robot.state.map, parsedMap);
    });

    it("should reject transient map-list indexes as saved-map edit authority", async function() {
        const map = new mapEntities.ValetudoMap({
            metaData: {dreameMapId: 2},
            size: {x: 10, y: 10},
            pixelSize: 5,
            layers: [],
            entities: []
        });
        const robot = makeRobot({
            knownMapIds: [64, 68]
        });
        robot.state = {map: map};

        await assert.rejects(
            robot.prepareDreameMapEdit({}, "64"),
            {message: "No full editable saved map available for map '64'."}
        );
    });

    it("should not resolve saved-map editing from stale preview data", async function() {
        const rawMap = fs.readFileSync(path.join(__dirname, "res/map/x10plus_1104_with_obstacle.bin"), {encoding: "utf8"});
        const robot = makeRobot({
            selectedMapId: 4,
            knownMapIds: [4],
            mapInfoById: {},
            mapPreviewDataById: {
                4: {map: rawMap, rotation: 90}
            },
            mapPreviewCandidates: []
        });
        robot.state = {map: ValetudoRobot.DEFAULT_MAP};

        await assert.rejects(robot.prepareDreameMapEdit({}, "4"), {
            message: "No full editable saved map available for map '4'."
        });
    });

    it("should not let preview candidates add saved-map identities", async function() {
        const originalPreprocess = DreameMapParser.PREPROCESS;
        const originalParse = DreameMapParser.PARSE;
        const robot = makeRobot({
            knownMapIds: [64],
            mapInfoById: {64: {name: "Known map"}},
            mapPreviewCandidates: [{map: "preview", name: "Unlisted map"}]
        });
        DreameMapParser.PREPROCESS = async data => data;
        DreameMapParser.PARSE = async() => ({metaData: {dreameRismMapId: 68}});

        try {
            await robot.populateDreameSavedMapPreviewCacheFromCandidates();
        } finally {
            DreameMapParser.PREPROCESS = originalPreprocess;
            DreameMapParser.PARSE = originalParse;
        }

        assert.deepEqual(robot.dreameMapState.knownMapIds, [64]);
        assert.equal(robot.dreameMapState.mapInfoById[68], undefined);
        assert.equal(robot.dreameMapState.mapPreviewDataById[68], undefined);
    });

    it("should derive display-only map-list identity from saved backup map headers", async function() {
        const originalPreprocess = DreameMapParser.PREPROCESS;
        const originalParse = DreameMapParser.PARSE;
        const robot = makeRobot({
            selectedMapId: 64,
            knownMapIds: [64],
            mapInfoById: {64: {name: "Lower floor"}}
        });
        robot.state = {map: {metaData: {dreameMapId: 66}}};
        DreameMapParser.PREPROCESS = async data => data;
        DreameMapParser.PARSE = async data => ({
            metaData: {dreameMapId: data === "entry-preview" ? 66 : 68}
        });

        try {
            await robot.handleUploadedDreameMapJson(Buffer.from(JSON.stringify({
                curr_id: 64,
                mapstr: [
                    {name: "Entry floor", angle: "180", map: "entry-preview"},
                    {name: "Upper floor", angle: "0", map: "upper-preview"}
                ]
            })), {}, {});
        } finally {
            DreameMapParser.PREPROCESS = originalPreprocess;
            DreameMapParser.PARSE = originalParse;
        }

        assert.deepEqual(robot.dreameMapState.knownMapIds, [66, 68]);
        assert.deepEqual(robot.dreameMapState.mapInfoById, {
            66: {name: "Entry floor", rotation: 180},
            68: {name: "Upper floor", rotation: 0}
        });
        assert.equal(robot.getCurrentDreameSavedMapId(), undefined);
    });

    it("refreshes list metadata without decoding an unchanged preview", async function(t) {
        const map = fs.readFileSync(path.join(__dirname, "res/map/x10plus_1104_with_obstacle.bin"), "utf8");
        const robot = makeRobot({mapInfoById: {}});
        const upload = name => robot.handleUploadedDreameMapJson(
            Buffer.from(JSON.stringify({mapstr: [{name: name, map: map}]})), {}, {}
        );
        await upload("Lower");
        const [id] = robot.dreameMapState.knownMapIds;
        assert.ok(Number.isSafeInteger(id));
        const preprocess = t.mock.method(DreameMapParser, "PREPROCESS");

        await upload("Downstairs");

        assert.equal(preprocess.mock.callCount(), 0);
        assert.deepEqual(robot.dreameMapState.knownMapIds, [id]);
        assert.equal(robot.dreameMapState.mapInfoById[id].name, "Downstairs");
    });

    it("keeps the latest map list when an earlier upload finishes decoding later", async function() {
        const map = fs.readFileSync(path.join(__dirname, "res/map/x10plus_1104_with_obstacle.bin"), "utf8");
        const robot = makeRobot({mapInfoById: {}});
        const upload = (mapstr, curr_id) => robot.handleUploadedDreameMapJson(
            Buffer.from(JSON.stringify({mapstr: mapstr, curr_id: curr_id})), {}, {}
        );
        const earlier = upload([{name: "Removed floor", map: map}], 3);
        await upload([], 4);
        await earlier;

        assert.equal(robot.dreameMapState.selectedMapId, 4);
        assert.deepEqual(robot.dreameMapState.knownMapIds, []);
        assert.deepEqual(robot.dreameMapState.mapPreviewDataById, {});
    });

    it("should discard stale preview candidates after receiving a fresh Dreame map list", async function() {
        const robot = makeRobot({
            selectedMapId: 64,
            knownMapIds: [64],
            mapInfoById: {64: {name: "Stale map"}},
            mapPreviewCandidates: [{mapIndex: 1, name: "Stale map", map: "stale"}]
        });

        await robot.handleUploadedDreameMapJson(Buffer.from(JSON.stringify({
            curr_id: 68,
            mapstr: []
        })), {}, {});

        assert.deepEqual(robot.dreameMapState.mapPreviewCandidates, []);
    });

    it("should prune stale startup map ids that are not decoded from a fresh Dreame map list", async function() {
        const robot = makeRobot({
            selectedMapId: 66,
            knownMapIds: [62, 66],
            mapInfoById: {
                62: {name: undefined},
                66: {name: "Entry floor"}
            }
        });

        await robot.handleUploadedDreameMapJson(Buffer.from(JSON.stringify({
            curr_id: 66,
            mapstr: []
        })), {}, {});

        assert.deepEqual(robot.dreameMapState.knownMapIds, []);
        assert.equal(robot.dreameMapState.mapInfoById[62], undefined);
        assert.equal(robot.dreameMapState.mapInfoById[66], undefined);
    });

    it("should not use stale map rotation when parsed map identity is unavailable", function() {
        const robot = makeRobot({
            mapInfoById: {
                66: {rotation: 90}
            }
        });

        assert.equal(robot.getDreameMapRotationForParsedMap({metaData: {}}), 0);
    });

    it("should rotate parsed map data to the saved-map angle", function() {
        const robot = makeRobot({
            selectedMapId: 68,
            knownMapIds: [68],
            mapInfoById: {
                68: {rotation: 90}
            }
        });
        const map = new mapEntities.ValetudoMap({
            metaData: {
                dreameRismMapId: 68
            },
            size: {x: 100, y: 100},
            pixelSize: 10,
            layers: [
                new mapEntities.MapLayer({
                    type: mapEntities.MapLayer.TYPE.SEGMENT,
                    metaData: {segmentId: "1"},
                    pixels: [2, 2, 4, 2]
                })
            ],
            entities: [
                new mapEntities.PointMapEntity({
                    type: mapEntities.PointMapEntity.TYPE.ROBOT_POSITION,
                    points: [20, 20],
                    metaData: {angle: 45}
                })
            ]
        });

        const rotated = rotateMap(map, robot.getDreameMapRotationForParsedMap(map));

        assert.equal(rotated.metaData.dreameAppliedRotation, 90);
        assert.deepEqual(mapEntities.MapLayer.DECOMPRESS_PIXELS(rotated.layers[0].compressedPixels), [
            3, 1,
            3, 3
        ]);
        assert.deepEqual(rotated.entities[0].points, [30, 10]);
        assert.equal(rotated.entities[0].metaData.angle, 135);
    });

    it("should not create artificial runs when recompressing rotated pixels", function() {
        const map = new mapEntities.ValetudoMap({
            metaData: {},
            size: {x: 100, y: 100},
            pixelSize: 10,
            layers: [
                new mapEntities.MapLayer({
                    type: mapEntities.MapLayer.TYPE.SEGMENT,
                    metaData: {segmentId: "1"},
                    pixels: [
                        1, 1,
                        2, 1,
                        1, 2
                    ]
                })
            ],
            entities: []
        });

        const rotated = rotateMap(map, 90);

        assert.equal(rotated.layers[0].dimensions.pixelCount, 3);
        assert.deepEqual(mapEntities.MapLayer.DECOMPRESS_PIXELS(rotated.layers[0].compressedPixels), [
            1, 1,
            2, 1,
            2, 2
        ]);
    });

    it("should rotate already rotated map data by the delta", function() {
        const map = new mapEntities.ValetudoMap({
            metaData: {
                dreameAppliedRotation: 90
            },
            size: {x: 100, y: 100},
            pixelSize: 10,
            layers: [
                new mapEntities.MapLayer({
                    type: mapEntities.MapLayer.TYPE.SEGMENT,
                    metaData: {segmentId: "1"},
                    pixels: [3, 1, 3, 3]
                })
            ],
            entities: []
        });

        const rotated = rotateMap(map, 0);

        assert.equal(rotated.metaData.dreameAppliedRotation, 0);
        assert.deepEqual(mapEntities.MapLayer.DECOMPRESS_PIXELS(rotated.layers[0].compressedPixels), [
            2, 2,
            4, 2
        ]);
    });

    it("should parse Dreame map rotations from strings", function() {
        assert.equal(parseRotation("90"), 90);
        assert.equal(parseRotation("45"), undefined);
    });

});
