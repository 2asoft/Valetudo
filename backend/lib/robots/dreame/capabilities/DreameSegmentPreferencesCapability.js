const entities = require("../../../entities");
const mapEntities = require("../../../entities/map");
const RobotFirmwareError = require("../../../core/RobotFirmwareError");
const SegmentPreferencesCapability = require("../../../core/capabilities/SegmentPreferencesCapability");
const {rules, setDestination} = require("../DreameHiddenRoomRecovery");

/**
 * @extends SegmentPreferencesCapability<import("../DreameValetudoRobot")>
 */
class DreameSegmentPreferencesCapability extends SegmentPreferencesCapability {
    /**
     * @param {object} options
     * @param {import("../DreameValetudoRobot")} options.robot
     * @param {object} options.miot_actions
     * @param {object} options.miot_properties
     */
    constructor(options) {
        super(options);

        this.miot_actions = options.miot_actions;
        this.miot_properties = options.miot_properties;
    }

    /**
     * @param {string} [mapId]
     * @returns {Promise<import("../../../core/capabilities/SegmentPreferencesCapability").SegmentPreferencesState>}
     */
    async getState(mapId) {
        const edit = await this.robot.prepareDreameMapEdit({}, mapId);

        const knownMapIds = this.robot.dreameMapState?.knownMapIds ?? [];
        const roomRules = mapId !== undefined ?
            rules(this.robot.config).filter(rule => {
                return rule.mapId === mapId &&
                    rule.destinationMapId !== mapId &&
                    knownMapIds.includes(Number(rule.destinationMapId));
            }) :
            [];
        return {
            segments: this.getPreferenceLayers(edit.map)
                .map(layer => {
                    const entry = {
                        id: layer.metaData.segmentId,
                        name: layer.metaData.name,
                        cleanOrder: layer.metaData.cleanOrder
                    };

                    if (mapId !== undefined) {
                        entry.recoveryFloorId = roomRules.find(rule => rule.segmentId === entry.id)?.destinationMapId ?? null;
                    }
                    if (layer.metaData.dreameVisibility !== undefined) {
                        entry.visibility = layer.metaData.dreameVisibility === false ? "hidden" : "visible";
                    }

                    if (layer.metaData.dreameCleanSet !== undefined) {
                        entry.preferences = {};
                        [
                            ["suctionLevel", layer.metaData.dreameSuctionLevel],
                            ["waterVolume", layer.metaData.dreameWaterVolume],
                            ["cleaningTimes", layer.metaData.dreameCleaningTimes],
                            ["cleaningMode", layer.metaData.dreameCleaningMode],
                            ["moppingSettings", layer.metaData.dreameMoppingSettings]
                        ].forEach(([key, value]) => {
                            if (value !== undefined) {
                                entry.preferences[key] = value;
                            }
                        });
                    }

                    return entry;
                })
                .sort((a, b) => {
                    return (a.cleanOrder ?? Number.MAX_SAFE_INTEGER) - (b.cleanOrder ?? Number.MAX_SAFE_INTEGER);
                })
        };
    }

    /**
     * @param {Array<string>} segmentIds
     * @param {string} [mapId]
     * @returns {Promise<void>}
     */
    async setSegmentOrder(segmentIds, mapId) {
        this.assertSegmentPreferencesAllowed();
        const edit = await this.robot.prepareDreameMapEdit({}, mapId);

        const knownSegmentIds = this.getSegmentLayers(edit.map).map(layer => layer.metaData.segmentId);
        const orderableSegmentIds = this.getOrderableSegmentLayers(edit.map).map(layer => layer.metaData.segmentId);
        const seenSegmentIds = new Set();
        const parsedSegmentIds = segmentIds.map(segmentId => {
            if (seenSegmentIds.has(segmentId)) {
                throw new Error(`Duplicate segment '${segmentId}'.`);
            }
            seenSegmentIds.add(segmentId);

            if (!knownSegmentIds.includes(segmentId)) {
                throw new Error(`Unknown segment '${segmentId}'.`);
            }

            if (!orderableSegmentIds.includes(segmentId)) {
                throw new Error(`Segment '${segmentId}' does not have persistent clean order metadata.`);
            }

            const parsedSegmentId = parseInt(segmentId, 10);

            if (!Number.isSafeInteger(parsedSegmentId)) {
                throw new Error(`Invalid segment '${segmentId}'.`);
            }

            return parsedSegmentId;
        });

        if (parsedSegmentIds.length !== orderableSegmentIds.length) {
            throw new Error("Clean order must include every ordered segment exactly once.");
        }

        await this.sendSegmentPreferencesPayload(
            {cleanOrder: parsedSegmentIds},
            "setting segment clean order",
            edit
        );
    }

    /**
     * @param {string} segmentId
     * @param {string} key
     * @param {number} value
     * @param {string} [mapId]
     * @returns {Promise<void>}
     */
    async setSegmentPreference(segmentId, key, value, mapId) {
        this.assertSegmentPreferencesAllowed();
        const edit = await this.robot.prepareDreameMapEdit({}, mapId);

        const column = DreameSegmentPreferencesCapability.PREFERENCE_WRITE_COLUMN[key];

        if (column === undefined) {
            throw new Error(`Unknown segment preference '${key}'.`);
        }

        const segmentLayer = this.getKnownSegmentLayer(segmentId, edit.map);

        if (!Number.isSafeInteger(value)) {
            throw new Error(`Invalid segment preference value '${value}'.`);
        }

        if (segmentLayer.metaData.dreameCleanSet === undefined) {
            throw new Error(`No cleaning preferences available for segment '${segmentId}'.`);
        }

        const cleanSet = this.getSegmentLayers(edit.map)
            .filter(layer => layer.metaData.dreameCleanSet !== undefined)
            .map(layer => {
                const settings = layer.metaData.dreameCleanSet;
                // The firmware write format omits index 3 from the read format.
                const row = [parseInt(layer.metaData.segmentId, 10), settings[0], settings[1], settings[2], ...settings.slice(4)];
                if (layer === segmentLayer) {
                    row[column] = value;
                }
                return row;
            });

        await this.sendSegmentPreferencesPayload(
            {customeClean: cleanSet},
            `setting segment preference '${key}'`,
            edit
        );
    }

    /**
     * @param {string} segmentId
     * @param {"visible"|"hidden"} visibility
     * @param {string} [mapId]
     * @returns {Promise<void>}
     */
    async setSegmentVisibility(segmentId, visibility, mapId) {
        this.assertSegmentPreferencesAllowed();
        const edit = await this.robot.prepareDreameMapEdit({}, mapId);
        this.getKnownSegmentLayer(segmentId, edit.map);

        if (!["visible", "hidden"].includes(visibility)) {
            throw new Error(`Invalid segment visibility '${visibility}'.`);
        }

        const hiddenSegmentIds = this.getSegmentLayers(edit.map)
            .filter(layer => {
                if (layer.metaData.segmentId === segmentId) {
                    return visibility === "hidden";
                }

                return layer.metaData.dreameVisibility === false;
            })
            .map(layer => parseInt(layer.metaData.segmentId, 10));

        await this.sendSegmentPreferencesPayload(
            {delsr: hiddenSegmentIds},
            "setting segment visibility",
            edit
        );
        const rismMapId = edit.map?.metaData?.dreameRismMapId;
        if (visibility === "visible" && Number.isSafeInteger(rismMapId)) {
            setDestination(this.robot.config, String(rismMapId), segmentId, null);
        }
    }

    async setRecoveryFloor(mapId, segmentId, destinationMapId) {
        if (typeof mapId !== "string") {
            throw new Error("A saved map id is required.");
        }
        this.assertSegmentPreferencesAllowed();
        const edit = await this.robot.prepareDreameMapEdit({}, mapId);
        const room = this.getKnownSegmentLayer(segmentId, edit.map);
        if (destinationMapId !== null) {
            if (room.metaData.dreameVisibility !== false) {
                throw new Error("Hide the source room before assigning a recovery floor.");
            }
            if (typeof destinationMapId !== "string" || destinationMapId === mapId ||
                !this.robot.dreameMapState.knownMapIds.some(id => String(id) === destinationMapId)) {
                throw new Error("Choose a different saved floor for this room.");
            }
        }
        setDestination(this.robot.config, mapId, segmentId, destinationMapId);
    }

    /**
     * @private
     * @param {object} payload
     * @param {string} description
     * @param {{map: import("../../../entities/map/ValetudoMap"), payload: object}} edit
     * @returns {Promise<void>}
     */
    async sendSegmentPreferencesPayload(payload, description, edit) {
        const resultCode = await this.robot.sendDreameMapEditAction(
            {...edit.payload, ...payload},
            this.miot_actions,
            this.miot_properties,
            {timeout: 5000}
        );

        switch (resultCode) {
            case 0:
                this.robot.pollMap();
                return;
            default:
                throw new RobotFirmwareError("Got error " + resultCode + " while " + description + ".");
        }
    }

    /**
     * @private
     * @param {string} segmentId
     * @param {import("../../../entities/map/ValetudoMap")} targetMap
     * @returns {import("../../../entities/map/MapLayer")}
     */
    getKnownSegmentLayer(segmentId, targetMap) {
        const segmentLayer = this.getSegmentLayers(targetMap).find(layer => layer.metaData.segmentId === segmentId);

        if (segmentLayer === undefined) {
            throw new Error(`Unknown segment '${segmentId}'.`);
        }

        return segmentLayer;
    }

    /**
     * @private
     * @param {import("../../../entities/map/ValetudoMap")} targetMap
     * @returns {Array<import("../../../entities/map/MapLayer")>}
     */
    getPreferenceLayers(targetMap) {
        return this.getSegmentLayers(targetMap).filter(layer => {
            return layer.metaData.cleanOrder !== undefined || layer.metaData.dreameCleanSet !== undefined || layer.metaData.dreameVisibility !== undefined;
        });
    }

    /**
     * @private
     * @param {import("../../../entities/map/ValetudoMap")} targetMap
     * @returns {Array<import("../../../entities/map/MapLayer")>}
     */
    getOrderableSegmentLayers(targetMap) {
        return this.getSegmentLayers(targetMap).filter(layer => layer.metaData.cleanOrder !== undefined);
    }

    /**
     * @private
     * @param {import("../../../entities/map/ValetudoMap")} targetMap
     * @returns {Array<import("../../../entities/map/MapLayer")>}
     */
    getSegmentLayers(targetMap) {
        return (targetMap?.layers ?? []).filter(layer => {
            return layer.type === mapEntities.MapLayer.TYPE.SEGMENT && layer.metaData.segmentId !== undefined;
        });
    }

    /**
     * @private
     */
    assertSegmentPreferencesAllowed() {
        const status = this.robot.state.getFirstMatchingAttribute({
            attributeClass: entities.state.attributes.StatusStateAttribute.name
        });

        if (![
            entities.state.attributes.StatusStateAttribute.VALUE.DOCKED,
            entities.state.attributes.StatusStateAttribute.VALUE.IDLE
        ].includes(status?.value)) {
            throw new Error("Cannot edit segment preferences while the robot is active.");
        }
    }
}

DreameSegmentPreferencesCapability.PREFERENCE_WRITE_COLUMN = Object.freeze({
    suctionLevel: 1,
    waterVolume: 2,
    cleaningTimes: 3,
    cleaningMode: 4,
    moppingSettings: 5
});

module.exports = DreameSegmentPreferencesCapability;
