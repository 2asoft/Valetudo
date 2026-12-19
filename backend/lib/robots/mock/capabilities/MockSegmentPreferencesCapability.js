const capabilities = require("../../../core/capabilities");

class MockSegmentPreferencesCapability extends capabilities.SegmentPreferencesCapability {
    /**
     * @param {object} options
     * @param {import("../MockValetudoRobot")} options.robot
     */
    constructor(options) {
        super(options);

        /**
         * @type {Array<import("../../../core/capabilities/SegmentPreferencesCapability").SegmentPreferenceEntry>}
         */
        this.segments = [
            {id: "1", name: "Kitchen", cleanOrder: 1, visibility: "visible", preferences: {suctionLevel: 2, waterVolume: 3, cleaningTimes: 1}},
            {id: "2", name: "Hall", cleanOrder: 2, visibility: "visible", preferences: {suctionLevel: 3, waterVolume: 2, cleaningTimes: 1}},
            {id: "3", name: "Guest room", cleanOrder: 3, visibility: "hidden", preferences: {suctionLevel: 1, waterVolume: 1, cleaningTimes: 2}}
        ];
        /** @type {Map<string, string>} */
        this.recoveryFloors = new Map();
    }

    async getState(mapId) {
        const knownMapIds = await this.getKnownMockMapIds();

        return {
            segments: this.segments.map(segment => {
                const entry = {
                    ...segment,
                    preferences: segment.preferences ? {...segment.preferences} : undefined
                };

                if (mapId !== undefined) {
                    const destination = this.recoveryFloors.get(`${mapId}:${segment.id}`);
                    entry.recoveryFloorId = destination !== undefined && destination !== mapId && knownMapIds.includes(destination) ?
                        destination :
                        null;
                }

                return entry;
            })
        };
    }

    async setSegmentOrder(segmentIds) {
        const knownIds = this.segments.map(segment => segment.id);

        if (segmentIds.length !== knownIds.length || segmentIds.some(segmentId => !knownIds.includes(segmentId))) {
            throw new Error("Clean order must include every mock segment exactly once.");
        }

        this.segments.forEach(segment => {
            segment.cleanOrder = segmentIds.indexOf(segment.id) + 1;
        });
    }

    async setSegmentPreference(segmentId, key, value) {
        const segment = this.getSegment(segmentId);

        segment.preferences = {
            ...(segment.preferences ?? {}),
            [key]: value
        };
    }

    async setSegmentVisibility(segmentId, visibility, mapId) {
        const segment = this.getSegment(segmentId);

        segment.visibility = visibility;
        if (visibility === "visible") {
            if (mapId !== undefined) {
                this.recoveryFloors.delete(`${mapId}:${segmentId}`);
            } else {
                for (const key of this.recoveryFloors.keys()) {
                    if (key.endsWith(`:${segmentId}`)) {
                        this.recoveryFloors.delete(key);
                    }
                }
            }
        }
    }

    async setRecoveryFloor(mapId, segmentId, destinationMapId) {
        const knownMapIds = await this.getKnownMockMapIds();
        if (!knownMapIds.includes(mapId)) {
            throw new Error(`Unknown map '${mapId}'.`);
        }

        const segment = this.getSegment(segmentId);
        if (destinationMapId !== null) {
            if (segment.visibility !== "hidden") {
                throw new Error("Hide the source room before assigning a recovery floor.");
            }
            if (destinationMapId === mapId || !knownMapIds.includes(destinationMapId)) {
                throw new Error("Choose a different saved floor for this room.");
            }
            this.recoveryFloors.set(`${mapId}:${segmentId}`, destinationMapId);
        } else {
            this.recoveryFloors.delete(`${mapId}:${segmentId}`);
        }
    }

    async getKnownMockMapIds() {
        const multiMap = this.robot.capabilities[capabilities.MultiMapControlCapability.TYPE];
        if (!multiMap) {
            return [];
        }
        const state = await multiMap.getState();
        return state.maps.map(map => map.id);
    }

    getSegment(segmentId) {
        const segment = this.segments.find(segment => segment.id === segmentId);

        if (!segment) {
            throw new Error(`Unknown segment '${segmentId}'.`);
        }

        return segment;
    }
}

module.exports = MockSegmentPreferencesCapability;
