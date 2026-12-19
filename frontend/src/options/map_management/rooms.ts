import {PaletteMode} from "@mui/material";
import {RawMapData, RawMapLayer, RawMapLayerMaterial, SegmentPreferencesEntry} from "../../api";
import {FourColorTheoremSolver} from "../../map/utils/colors/FourColorTheoremSolver";
import {COLORS, DARK_COLORS} from "../../map/MapLayerManagerUtils";

export type RoomPreferences = NonNullable<SegmentPreferencesEntry["preferences"]>;

/** One room of the loaded floor, joined from the map and the room preference table. */
export type Room = Readonly<{
    id: string;
    label: string;
    material: RawMapLayerMaterial | undefined;
    areaSquareMeters: number;
    /** The room's fill color on the editor map. */
    color: string;
    hidden: boolean;
    /**
     * The room can be hidden or shown. Dreame reports visibility only once a room on the floor
     * is hidden, so a recovery entry, which the same backend adds to every room, also counts.
     */
    visibilityEditable: boolean;
    /** 1-based position among shown rooms in full-floor cleaning. */
    cleaningPosition: number | undefined;
    /** The firmware keeps a persistent clean order entry for this room. */
    ordered: boolean;
    preferences: RoomPreferences | undefined;
    /** undefined: the backend cannot redirect from this room. null: the firmware default applies. */
    recoveryFloorId: string | null | undefined;
}>;

export const roomLabel = (id: string, name: string | undefined): string => {
    return name?.trim() || `Room ${id}`;
};

const isOrdered = (entry: SegmentPreferencesEntry | undefined): boolean => {
    return typeof entry?.cleanOrder === "number";
};

const segmentLayers = (map: RawMapData): Array<RawMapLayer & {metaData: {segmentId: string}}> => {
    return map.layers.filter((layer): layer is RawMapLayer & {metaData: {segmentId: string}} => {
        return layer.type === "segment" && typeof layer.metaData.segmentId === "string";
    });
};

// Colors match the editor map, which assigns them with the same solver.
export const roomColors = (map: RawMapData, paletteMode: PaletteMode): Readonly<Record<string, string>> => {
    const solver = new FourColorTheoremSolver(map.layers, map.pixelSize);
    const palette = paletteMode === "dark" ? DARK_COLORS : COLORS;

    return Object.freeze(Object.fromEntries(segmentLayers(map).map(layer => {
        const color = palette.segments[solver.getColor(layer.metaData.segmentId)] ?? palette.segments[palette.segments.length - 1];

        return [layer.metaData.segmentId, color ? `rgb(${color.r}, ${color.g}, ${color.b})` : "transparent"];
    })));
};

// Identifies the room data of a map frame. Frames that differ only in robot pose, paths or
// the active flag share a signature, so they need no new room table.
export const roomSignature = (map: RawMapData): string => {
    return JSON.stringify(segmentLayers(map).map(layer => {
        const {active: _active, ...metaData} = layer.metaData;

        return metaData;
    }));
};

// The firmware validates order writes against the current map, including rooms split since the last table read.
export const tableRowsOnMap = (
    map: RawMapData,
    entries: ReadonlyArray<SegmentPreferencesEntry>
): ReadonlyArray<SegmentPreferencesEntry> => {
    const settings = new Map(entries.map(entry => [entry.id, entry]));

    return segmentLayers(map).map<SegmentPreferencesEntry>(({metaData}) => ({
        ...settings.get(metaData.segmentId),
        id: metaData.segmentId,
        cleanOrder: metaData.cleanOrder,
        visibility: metaData.dreameVisibility === undefined ? undefined : metaData.dreameVisibility === false ? "hidden" : "visible"
    })).sort((a, b) => (a.cleanOrder ?? Number.MAX_SAFE_INTEGER) - (b.cleanOrder ?? Number.MAX_SAFE_INTEGER));
};

export const describeRooms = ({map, entries, colors, floorIds}: {
    map: RawMapData,
    entries: ReadonlyArray<SegmentPreferencesEntry>,
    colors: Readonly<Record<string, string>>,
    /** Saved floors other than this one. A rule that leads elsewhere is stale. */
    floorIds: ReadonlyArray<string>
}): ReadonlyArray<Room> => {
    const layers = new Map(segmentLayers(map).map(layer => [layer.metaData.segmentId, layer]));
    let position = 0;

    return Object.freeze(entries.map(entry => {
        const id = entry.id;
        const layer = layers.get(id);
        const hidden = entry.visibility === "hidden";
        const ordered = isOrdered(entry);
        const recoveryFloorId = entry.recoveryFloorId;

        if (ordered && !hidden) {
            position++;
        }

        return Object.freeze({
            id: id,
            label: roomLabel(id, layer?.metaData.name),
            material: layer?.metaData.material,
            areaSquareMeters: (layer?.metaData.area ?? 0) / 10000,
            color: colors[id] ?? "transparent",
            hidden: hidden,
            visibilityEditable: entry.visibility !== undefined || recoveryFloorId !== undefined,
            cleaningPosition: ordered && !hidden ? position : undefined,
            ordered: ordered,
            preferences: hidden ? undefined : entry.preferences,
            recoveryFloorId: typeof recoveryFloorId === "string" && !floorIds.includes(recoveryFloorId) ? null : recoveryFloorId
        });
    }));
};

export type RoomMove = Readonly<{roomId: string, direction: -1 | 1}>;

// Each click moves a room one visible position in the latest order. Hidden rooms keep their slots.
export const applyRoomMoves = (
    entries: ReadonlyArray<SegmentPreferencesEntry>,
    moves: ReadonlyArray<RoomMove>
): ReadonlyArray<SegmentPreferencesEntry> => {
    if (moves.length === 0) {
        return entries;
    }

    const rows = entries.slice();
    const movable = (entry: SegmentPreferencesEntry) => isOrdered(entry) && entry.visibility !== "hidden";
    for (const {roomId, direction} of moves) {
        const from = rows.findIndex(entry => entry.id === roomId && movable(entry));
        if (from < 0) {
            continue;
        }

        let to = from + direction;
        while (to >= 0 && to < rows.length && !movable(rows[to])) {
            to += direction;
        }
        if (to >= 0 && to < rows.length) {
            [rows[from], rows[to]] = [rows[to], rows[from]];
        }
    }

    return rows;
};

// The firmware rejects an order that names a room without a persistent order entry.
export const cleanOrderIds = (entries: ReadonlyArray<SegmentPreferencesEntry>): Array<string> => {
    return entries.filter(isOrdered).map(entry => entry.id);
};

// Reorders the ordered rows by a requested sequence. Unordered rows keep their places.
export const withOrder = (
    entries: ReadonlyArray<SegmentPreferencesEntry>,
    requested: ReadonlyArray<string>
): ReadonlyArray<SegmentPreferencesEntry> => {
    const rank = (entry: SegmentPreferencesEntry) => {
        const index = requested.indexOf(entry.id);

        return index < 0 ? requested.length : index;
    };
    const sorted = entries.filter(isOrdered).sort((a, b) => rank(a) - rank(b));
    let next = 0;

    return entries.map(entry => isOrdered(entry) ? sorted[next++] ?? entry : entry);
};
