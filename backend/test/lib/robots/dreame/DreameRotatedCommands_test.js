const assert = require("node:assert/strict");
const Dreame1CZoneCleaningCapability = require("../../../../lib/robots/dreame/capabilities/Dreame1CZoneCleaningCapability");
const DreameCombinedVirtualRestrictionsCapability = require("../../../../lib/robots/dreame/capabilities/DreameCombinedVirtualRestrictionsCapability");
const DreameMapAnnotationsCapability = require("../../../../lib/robots/dreame/capabilities/DreameMapAnnotationsCapability");
const DreameMapSegmentEditCapability = require("../../../../lib/robots/dreame/capabilities/DreameMapSegmentEditCapability");
const DreameZoneCleaningCapability = require("../../../../lib/robots/dreame/capabilities/DreameZoneCleaningCapability");
const {describe, it} = require("node:test");
const {MapLayer, ValetudoMap} = require("../../../../lib/entities/map");
const {rotateMap} = require("../../../../lib/robots/dreame/DreameMapRotation");

function setup() {
    const calls = [];
    const map = rotateMap(new ValetudoMap({
        size: {x: 6554, y: 6554},
        pixelSize: 5,
        layers: [new MapLayer({type: MapLayer.TYPE.FLOOR, pixels: [600, 620, 680, 700]})],
        entities: []
    }), 90);
    const options = {
        robot: {
            state: {map: map, getFirstMatchingAttribute: () => null},
            pollMap: () => {},
            prepareDreameMapEdit: async (payload, id) => ({payload: {...payload, mapid: Number(id)}}),
            sendDreameMapEditAction: async payload => {
                calls.push(payload);
                return 0;
            },
            sendCommand: async (method, action) => {
                calls.push(action.in.at(-1).value);
                return {code: 0};
            },
            miotHelper: {
                executeAction: async (siid, aiid, params) => calls.push(JSON.parse(params[1].value))
            }
        },
        miot_actions: {start: {siid: 4, aiid: 1}, map_edit: {siid: 6, aiid: 1}},
        miot_properties: {mode: {piid: 1}, additionalCleanupParameters: {piid: 10}, mapDetails: {piid: 4}},
        supportedAnnotationTypes: ["threshold", "curtain", "ramp"]
    };
    return {calls: calls, options: options};
}

describe("Dreame commands on a 90-degree saved map", () => {
    const start = {x: 3300, y: 3250};
    const end = {x: 3250, y: 3330};
    const box = {pA: {x: 3250, y: 3250}, pC: {x: 3300, y: 3330}};
    const coordinates = [-1268, 772, -468, 272];

    it("cleans the selected rectangle with the requested pass count", async () => {
        // Arrange
        const {calls, options} = setup();

        // Act
        await new DreameZoneCleaningCapability(options).start({zones: [{points: box}], iterations: 2});

        // Assert
        assert.deepEqual(calls, [{areas: [[...coordinates, 2, 1, 1]]}]);
    });

    it("sends the same rectangle in the 1C string format", async () => {
        // Arrange
        const {calls, options} = setup();

        // Act
        await new Dreame1CZoneCleaningCapability(options).start({zones: [{points: box}]});

        // Assert
        assert.deepEqual(calls, [coordinates.join(",")]);
    });

    it("cuts the selected room along the drawn line", async () => {
        // Arrange
        const {calls, options} = setup();

        // Act
        await new DreameMapSegmentEditCapability(options).splitSegment({id: "7"}, start, end, "66");

        // Assert
        assert.deepEqual(calls, [{dsr: coordinates, dsrid: [...coordinates, 7], mapid: 66}]);
    });

    it("applies walls and both restriction types to the selected floor", async () => {
        // Arrange
        const {calls, options} = setup();

        // Act
        await new DreameCombinedVirtualRestrictionsCapability(options).setVirtualRestrictions({
            virtualWalls: [{points: {pA: start, pB: end}}],
            restrictedZones: [{type: "regular", points: box}, {type: "mop", points: box}]
        }, "66");

        // Assert
        assert.deepEqual(calls, [{vw: {line: [coordinates], rect: [coordinates], mop: [coordinates]}, mapid: 66}]);
    });

    it("preserves ramp direction and threshold and curtain endpoints", async () => {
        // Arrange
        const {calls, options} = setup();

        // Act
        await new DreameMapAnnotationsCapability(options).setMapAnnotations([
            {type: "threshold", points: [start, end]},
            {type: "curtain", points: [end, start]},
            {type: "ramp", points: [start, box.pC, end, box.pA]}
        ]);

        // Assert
        assert.deepEqual(calls.map(value => JSON.parse(value)), [
            {vws: {vwsl: [coordinates], ramp: [[-1268, 272, -468, 772, 0]]}},
            {curtain: {line: [[-468, 272, -1268, 772]]}}
        ]);
    });
});
