const CONFIG_KEY = "dreameHiddenRoomRecovery";
const NUMERIC_ID_PATTERN = /^(0|[1-9][0-9]*)$/;

/** @typedef {{mapId: string, segmentId: string, destinationMapId: string}} RecoveryRule */

/**
 * @param {unknown} value
 * @returns {string|undefined}
 */
function parseNumericId(value) {
    if (typeof value !== "string" || !NUMERIC_ID_PATTERN.test(value)) {
        return undefined;
    }
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? value : undefined;
}

/**
 * @param {import("../../Configuration")|undefined} config
 * @returns {Array<RecoveryRule>}
 */
function rules(config) {
    const raw = config?.get(CONFIG_KEY);
    if (!Array.isArray(raw)) {
        return [];
    }

    const bySource = new Map();
    for (const entry of raw) {
        const mapId = parseNumericId(entry?.mapId);
        const segmentId = parseNumericId(entry?.segmentId);
        const destinationMapId = parseNumericId(entry?.destinationMapId);
        if (mapId === undefined || segmentId === undefined || destinationMapId === undefined || destinationMapId === mapId) {
            continue;
        }
        bySource.set(`${mapId}:${segmentId}`, Object.freeze({
            mapId: mapId,
            segmentId: segmentId,
            destinationMapId: destinationMapId
        }));
    }

    return Array.from(bySource.values());
}

function toPlainRules(parsedRules) {
    return parsedRules.map(rule => ({
        mapId: rule.mapId,
        segmentId: rule.segmentId,
        destinationMapId: rule.destinationMapId
    }));
}

/**
 * @param {import("../../Configuration")|undefined} config
 * @param {string} mapId
 * @param {string} segmentId
 * @param {string|null} destinationMapId
 */
function setDestination(config, mapId, segmentId, destinationMapId) {
    const validMapId = parseNumericId(mapId);
    const validSegmentId = parseNumericId(segmentId);
    if (validMapId === undefined || validSegmentId === undefined) {
        throw new Error("Invalid hidden-room recovery source.");
    }

    const validDestination = destinationMapId === null ? null : parseNumericId(destinationMapId);
    if (destinationMapId !== null && (validDestination === undefined || validDestination === validMapId)) {
        throw new Error("Choose a different saved floor for this room.");
    }

    const previous = rules(config);
    const existing = previous.find(rule => rule.mapId === validMapId && rule.segmentId === validSegmentId);
    if ((existing?.destinationMapId ?? null) === validDestination) {
        return;
    }

    const next = toPlainRules(previous.filter(rule => rule.mapId !== validMapId || rule.segmentId !== validSegmentId));
    if (validDestination !== null) {
        next.push({mapId: validMapId, segmentId: validSegmentId, destinationMapId: validDestination});
    }
    config.set(CONFIG_KEY, next);
}

/**
 * @param {import("../../Configuration")|undefined} config
 * @param {string} mapId
 */
function forgetMap(config, mapId) {
    const validMapId = parseNumericId(mapId);
    if (validMapId === undefined) {
        return;
    }

    const previous = rules(config);
    const next = toPlainRules(previous.filter(rule => rule.mapId !== validMapId && rule.destinationMapId !== validMapId));
    if (next.length !== previous.length) {
        config.set(CONFIG_KEY, next);
    }
}

/**
 * @param {import("../../Configuration")|undefined} config
 * @param {string} mapId
 * @param {Array<string>} segmentIds
 */
function forgetSegments(config, mapId, segmentIds) {
    const validMapId = parseNumericId(mapId);
    if (validMapId === undefined || !Array.isArray(segmentIds) || segmentIds.length === 0) {
        return;
    }

    const removed = new Set(segmentIds.map(parseNumericId).filter(id => id !== undefined));
    if (removed.size === 0) {
        return;
    }

    const previous = rules(config);
    const next = toPlainRules(previous.filter(rule => rule.mapId !== validMapId || !removed.has(rule.segmentId)));
    if (next.length !== previous.length) {
        config.set(CONFIG_KEY, next);
    }
}

/**
 * Match the original firmware coordinates before any display rotation.
 * @param {Array<import("../../entities/map/MapLayer")>} layers
 * @param {number} x
 * @param {number} y
 * @returns {string|undefined}
 */
function hiddenRoomAt(layers, x, y) {
    let room;
    for (const layer of layers) {
        if (layer.type !== "segment") {
            continue;
        }
        const runs = layer.compressedPixels;
        for (let i = 0; i < runs.length; i += 3) {
            if (runs[i + 1] === y && x >= runs[i] && x < runs[i] + runs[i + 2]) {
                if (room !== undefined || layer.metaData.dreameVisibility !== false) {
                    return undefined;
                }
                room = layer.metaData.segmentId;
                break;
            }
        }
    }
    return room;
}

module.exports = {
    rules: rules,
    setDestination: setDestination,
    forgetMap: forgetMap,
    forgetSegments: forgetSegments,
    hiddenRoomAt: hiddenRoomAt
};
