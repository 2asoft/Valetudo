const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

const capabilities = require("../../../../lib/core/capabilities");
const MockMultiMapControlCapability = require("../../../../lib/robots/mock/capabilities/MockMultiMapControlCapability");
const MockSegmentPreferencesCapability = require("../../../../lib/robots/mock/capabilities/MockSegmentPreferencesCapability");

const makeMockRobot = () => {
    const robot = {capabilities: {}};
    robot.capabilities[capabilities.MultiMapControlCapability.TYPE] = new MockMultiMapControlCapability({robot: robot});
    robot.capabilities[capabilities.SegmentPreferencesCapability.TYPE] = new MockSegmentPreferencesCapability({robot: robot});
    return {
        multiMap: robot.capabilities[capabilities.MultiMapControlCapability.TYPE],
        segmentPrefs: robot.capabilities[capabilities.SegmentPreferencesCapability.TYPE]
    };
};

describe("MockSegmentPreferencesCapability", () => {
    it("supports optional per-room recovery floors on hidden mock rooms and clears them on show or floor deletion", async () => {
        // Arrange
        const {multiMap, segmentPrefs} = makeMockRobot();

        // Act
        const stateWithoutMap = await segmentPrefs.getState();
        await segmentPrefs.setRecoveryFloor("mock-lower", "3", "mock-entry");
        const stateAfterAssign = await segmentPrefs.getState("mock-lower");

        let visibleRoomError;
        try {
            await segmentPrefs.setRecoveryFloor("mock-lower", "1", "mock-entry");
        } catch (e) {
            visibleRoomError = e;
        }

        await multiMap.deleteMap("mock-entry");
        const stateAfterDelete = await segmentPrefs.getState("mock-lower");

        await segmentPrefs.setRecoveryFloor("mock-lower", "3", "mock-upper");
        await segmentPrefs.setSegmentVisibility("3", "visible", "mock-lower");
        const stateAfterShow = await segmentPrefs.getState("mock-lower");

        // Assert
        assert.equal(stateWithoutMap.segments.find(s => s.id === "3").recoveryFloorId, undefined);
        assert.equal(stateAfterAssign.segments.find(s => s.id === "3").recoveryFloorId, "mock-entry");
        assert.ok(visibleRoomError instanceof Error);
        assert.equal(stateAfterDelete.segments.find(s => s.id === "3").recoveryFloorId, null);
        assert.equal(stateAfterShow.segments.find(s => s.id === "3").recoveryFloorId, null);
    });
});
