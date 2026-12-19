const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

const DreameGen2ValetudoRobot = require("../../../../lib/robots/dreame/DreameGen2ValetudoRobot");
const entities = require("../../../../lib/entities");

const stateAttrs = entities.state.attributes;

const makeGen2Robot = () => {
    const robot = Object.create(DreameGen2ValetudoRobot.prototype);
    robot.state = new entities.state.RobotState({map: {}});
    robot.ephemeralState = {
        mode: 0,
        errorCode: "0",
        isCharging: false,
        taskStatus: 0
    };
    robot.valetudoEventStore = {raise: () => undefined};
    robot.hasCapability = () => false;
    robot.getModelDetails = () => ({supportedAttachments: [], supportedDockComponents: []});
    robot.pollMap = () => undefined;
    robot.emitStateAttributesUpdated = () => undefined;
    return robot;
};

describe("DreameGen2ValetudoRobot", function() {
    it("should poll customized cleaning as a read-only preference source signal", function() {
        const robot = Object.create(DreameGen2ValetudoRobot.prototype);
        robot.highResolutionWaterGrades = false;

        const properties = robot.getStatePropertiesToPoll();

        assert.ok(properties.some(property => property.siid === 4 && property.piid === 26));
    });

    it("marks hidden-room faults for 78, 62+78, and reminder+78 without clobbering ephemeral error state", function() {
        // Arrange
        const robot = makeGen2Robot();
        const vacuum2Siid = DreameGen2ValetudoRobot.MIOT_SERVICES.VACUUM_2.SIID;
        const errorPiid = DreameGen2ValetudoRobot.MIOT_SERVICES.VACUUM_2.PROPERTIES.ERROR_CODE.PIID;
        const modePiid = DreameGen2ValetudoRobot.MIOT_SERVICES.VACUUM_2.PROPERTIES.MODE.PIID;
        const readStatus = () => robot.state.getFirstMatchingAttributeByConstructor(stateAttrs.StatusStateAttribute);

        // Act
        robot.parseAndUpdateState([{siid: vacuum2Siid, piid: errorPiid, value: "78"}]);
        const alone = readStatus();

        robot.parseAndUpdateState([{siid: vacuum2Siid, piid: errorPiid, value: "62,78"}]);
        const combined = readStatus();

        robot.parseAndUpdateState([{siid: vacuum2Siid, piid: modePiid, value: 0}]);
        const afterModeUpdate = readStatus();

        robot.parseAndUpdateState([{siid: vacuum2Siid, piid: errorPiid, value: "68, 78,"}]);
        const withReminder = readStatus();

        // Assert
        assert.equal(alone.value, stateAttrs.StatusStateAttribute.VALUE.ERROR);
        assert.equal(alone.metaData.dreameHiddenRoomFault, true);
        assert.equal(combined.value, stateAttrs.StatusStateAttribute.VALUE.ERROR);
        assert.equal(combined.error.vendorErrorCode, "62");
        assert.equal(combined.metaData.dreameHiddenRoomFault, true);
        assert.equal(afterModeUpdate.metaData.dreameHiddenRoomFault, true);
        assert.equal(withReminder.value, stateAttrs.StatusStateAttribute.VALUE.ERROR);
        assert.equal(withReminder.metaData.dreameHiddenRoomFault, true);
    });

    it("only recognizes a latched route fault when the firmware has stopped and ended the task", () => {
        // Arrange
        const robot = makeGen2Robot();
        const report = (mode, task, faults) => {
            robot.parseAndUpdateState([
                {siid: 4, piid: 1, value: mode},
                {siid: 4, piid: 7, value: task},
                {siid: 4, piid: 18, value: faults}
            ]);
            return robot.state.getFirstMatchingAttributeByConstructor(stateAttrs.StatusStateAttribute)
                .metaData.dreameStoppedWithRouteFault;
        };

        // Act
        const states = [
            report(3, 0, "62"), report(17, 1, "62"), report(17, 0, "62,64"), report(17, 0, "62")
        ];

        // Assert
        assert.deepEqual(states, [undefined, undefined, undefined, true]);
    });

    it("does not mark hidden-room faults for route error alone, mixed unrelated faults, or empty error codes", function() {
        // Arrange
        const robot = makeGen2Robot();
        const vacuum2Siid = DreameGen2ValetudoRobot.MIOT_SERVICES.VACUUM_2.SIID;
        const errorPiid = DreameGen2ValetudoRobot.MIOT_SERVICES.VACUUM_2.PROPERTIES.ERROR_CODE.PIID;
        const readStatus = () => robot.state.getFirstMatchingAttributeByConstructor(stateAttrs.StatusStateAttribute);

        // Act
        robot.parseAndUpdateState([{siid: vacuum2Siid, piid: errorPiid, value: "62"}]);
        const routeOnly = readStatus();

        robot.parseAndUpdateState([{siid: vacuum2Siid, piid: errorPiid, value: "62,78,5"}]);
        const mixedFault = readStatus();

        robot.parseAndUpdateState([{siid: vacuum2Siid, piid: errorPiid, value: undefined}]);
        const cleared = readStatus();

        // Assert
        assert.equal(routeOnly.value, stateAttrs.StatusStateAttribute.VALUE.ERROR);
        assert.equal(routeOnly.metaData.dreameHiddenRoomFault, undefined);
        assert.equal(routeOnly.metaData.dreameRouteOnlyFault, true);
        assert.equal(mixedFault.value, stateAttrs.StatusStateAttribute.VALUE.ERROR);
        assert.equal(mixedFault.error.vendorErrorCode, "62");
        assert.equal(mixedFault.metaData.dreameHiddenRoomFault, undefined);
        assert.equal(mixedFault.metaData.dreameRouteOnlyFault, undefined);
        assert.equal(cleared.value, stateAttrs.StatusStateAttribute.VALUE.IDLE);
        assert.equal(cleared.metaData.dreameHiddenRoomFault, undefined);
    });
});
