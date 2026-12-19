const Capability = require("./Capability");
const crypto = require("crypto");
const entities = require("../../entities");

/**
 * @typedef {import("../ValetudoRobot") & {
 *     miotHelper?: import("../../robots/dreame/DreameMiotHelper"),
 *     dreameMapState?: object,
 *     uploadedFDSObjectsByName?: Map<string, Buffer>,
 *     getUploadedFDSData?: (objectName: string) => Buffer | undefined
 * }} DebugRobot
 */

/**
 * @extends Capability<DebugRobot>
 */
class DebugCapability extends Capability {
    getType() {
        return DebugCapability.TYPE;
    }

    /**
     * @param {object} command
     * @returns {Promise<unknown>}
     */
    async execute(command) {
        switch (command?.action) {
            case "readProperty":
                return this.miot.readProperty(this.parseId(command.siid, "siid"), this.parseId(command.piid, "piid"));
            case "writeProperty":
                this.assertInactive(command.force === true);
                return this.miot.writeProperty(this.parseId(command.siid, "siid"), this.parseId(command.piid, "piid"), command.value);
            case "executeAction":
                this.assertInactive(command.force === true);
                return this.miot.executeAction(this.parseId(command.siid, "siid"), this.parseId(command.aiid, "aiid"), command.params ?? []);
            case "getCurrentMapSummary":
                return this.getCurrentMapSummary();
            case "getDreameMapState":
                return this.robot.dreameMapState ?? null;
            case "listUploadedFDSObjects":
                return this.listUploadedFDSObjects();
            case "getUploadedFDSObject":
                return this.getUploadedFDSObject(command.objectName);
            default:
                throw new Error(`Unknown debug action '${command?.action}'.`);
        }
    }

    /** @private */
    get miot() {
        if (!this.robot.miotHelper) {
            throw new Error("Robot does not expose a MIOT helper.");
        }

        return this.robot.miotHelper;
    }

    /**
     * @private
     * @returns {object}
     */
    getCurrentMapSummary() {
        const map = this.robot.state.map;

        return {
            metaData: map.metaData,
            size: map.size,
            pixelSize: map.pixelSize,
            segments: map.layers
                .filter(layer => layer.type === "segment")
                .map(layer => ({
                    id: layer.metaData.segmentId,
                    name: layer.metaData.name,
                    cleanOrder: layer.metaData.cleanOrder,
                    visible: layer.metaData.dreameVisibility !== false,
                    dreameCleanSet: layer.metaData.dreameCleanSet,
                    dimensions: layer.dimensions
                }))
                .sort((a, b) => (a.cleanOrder ?? Number.MAX_SAFE_INTEGER) - (b.cleanOrder ?? Number.MAX_SAFE_INTEGER))
        };
    }

    /**
     * @private
     * @param {string} objectName
     * @param {Buffer} data
     */
    describeUpload(objectName, data) {
        return {
            objectName: objectName,
            length: data.length,
            sha256: crypto.createHash("sha256").update(data).digest("hex")
        };
    }

    /**
     * @private
     * @returns {Array<object>}
     */
    listUploadedFDSObjects() {
        return Array.from(this.robot.uploadedFDSObjectsByName ?? [], ([name, data]) => this.describeUpload(name, data));
    }

    /**
     * @private
     * @param {string} objectName
     * @returns {object}
     */
    getUploadedFDSObject(objectName) {
        if (typeof objectName !== "string" || objectName.length === 0) {
            throw new Error("Invalid objectName.");
        }

        const data = this.robot.getUploadedFDSData?.(objectName);

        if (!Buffer.isBuffer(data)) {
            throw new Error(`Unknown FDS object '${objectName}'.`);
        }

        return {
            ...this.describeUpload(objectName, data),
            base64: data.toString("base64")
        };
    }

    /**
     * @private
     * @param {boolean} force
     */
    assertInactive(force) {
        if (force) {
            return;
        }

        const status = this.robot.state.getFirstMatchingAttribute({
            attributeClass: entities.state.attributes.StatusStateAttribute.name
        });

        if (!["idle", "docked"].includes(status?.value)) {
            throw new Error(`Debug write/action blocked while robot status is '${status?.value}'.`);
        }
    }

    /**
     * @private
     * @param {unknown} value
     * @param {string} name
     * @returns {number}
     */
    parseId(value, name) {
        if (typeof value !== "number" || !Number.isSafeInteger(value)) {
            throw new Error(`Invalid ${name}.`);
        }

        return value;
    }
}

DebugCapability.TYPE = "DebugCapability";

module.exports = DebugCapability;
