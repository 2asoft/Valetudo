const assert = require("node:assert/strict");
const DreameAICameraGoToLocationCapability = require("../../../../lib/robots/dreame/capabilities/DreameAICameraGoToLocationCapability");
const {describe, it} = require("node:test");
const {MapLayer, PointMapEntity, ValetudoMap} = require("../../../../lib/entities/map");
const {rotateMap} = require("../../../../lib/robots/dreame/DreameMapRotation");

describe("Dreame Go To", () => {
    for (const rotations of [[0], [90], [180], [270], [90, 180], [270, 0]]) {
        it(`sends the original target when clicking its restored marker after rotation ${rotations.join(" then ")}`, async () => {
            // Arrange
            const map = new ValetudoMap({
                metaData: {},
                size: {x: 6554, y: 6554},
                pixelSize: 5,
                layers: [new MapLayer({
                    type: MapLayer.TYPE.FLOOR,
                    pixels: [621, 608, 677, 725]
                })],
                entities: [new PointMapEntity({
                    type: PointMapEntity.TYPE.GO_TO_TARGET,
                    points: [3170, 3130]
                })]
            });
            const displayed = rotations.reduce((current, rotation) => {
                const rotated = rotateMap(current, rotation);
                return ValetudoMap.DESERIALIZE(JSON.parse(JSON.stringify(rotated)));
            }, map);
            const [x, y] = displayed.entities[0].points;
            const targets = [];
            const capability = new DreameAICameraGoToLocationCapability({
                robot: {
                    state: {map: displayed},
                    miotHelper: {
                        executeAction: async (service, action, params) => {
                            targets.push(JSON.parse(params[1].value).tpoint);
                        }
                    }
                }
            });

            // Act
            await capability.goTo({coordinates: {x: x, y: y}});

            // Assert
            assert.deepEqual(targets, [[[-1068, 1472, 0, 0]]]);
        });
    }
});
