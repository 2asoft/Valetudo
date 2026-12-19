const assert = require("node:assert/strict");
const {it} = require("node:test");

const MiioValetudoRobot = require("../../../lib/robots/MiioValetudoRobot");

it("retains the eight most recent named uploads for firmware map references", () => {
    // Arrange
    const robot = Object.create(MiioValetudoRobot.prototype);
    robot.uploadedFDSObjectsByName = new Map();
    for (let i = 0; i < 8; i++) {
        robot.storeUploadedFDSData(Buffer.from([i]), {objectName: `map-${i}`});
    }

    // Act
    robot.storeUploadedFDSData(Buffer.from([8]), {objectName: "map-8"});
    robot.storeUploadedFDSData(Buffer.from([9]), {});

    // Assert
    assert.equal(robot.getUploadedFDSData("map-0"), undefined);
    for (let i = 1; i <= 8; i++) {
        assert.deepEqual(robot.getUploadedFDSData(`map-${i}`), Buffer.from([i]));
    }
});
