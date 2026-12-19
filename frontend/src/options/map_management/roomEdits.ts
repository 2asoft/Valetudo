import {SegmentPreferencesEntry} from "../../api";
import {cleanOrderIds, RoomPreferences, withOrder} from "./rooms";

/** A room table write the editor shows before the robot's table reports it. */
export type RoomEdit = Readonly<
    {kind: "order", segmentIds: ReadonlyArray<string>} |
    {kind: "setting", roomId: string, key: keyof RoomPreferences, value: number} |
    {kind: "visibility", roomId: string, hidden: boolean}
>;

export type TrackedEdit = Readonly<{
    id: number,
    edit: RoomEdit,
    /** When the backend accepted the write. undefined while it is in flight. */
    acceptedAt: number | undefined
}>;

// How long an accepted write stays on screen without the table reporting it. The firmware
// normally reports a change within a second or two; after this the table is shown as it is.
export const CONFIRMATION_WAIT_MS = 10_000;

export const applyEdit = (
    entries: ReadonlyArray<SegmentPreferencesEntry>,
    edit: RoomEdit
): ReadonlyArray<SegmentPreferencesEntry> => {
    switch (edit.kind) {
        case "order":
            return withOrder(entries, edit.segmentIds);
        case "setting":
            return entries.map(entry => {
                if (entry.id !== edit.roomId || entry.preferences === undefined) {
                    return entry;
                }

                return {...entry, preferences: {...entry.preferences, [edit.key]: edit.value}};
            });
        case "visibility":
            return entries.map(entry => {
                return entry.id === edit.roomId ? {...entry, visibility: edit.hidden ? "hidden" : "visible"} : entry;
            });
        default: {
            const unhandled: never = edit;

            return unhandled;
        }
    }
};

// Whether the table reports the edit. A room the table no longer lists has nothing left to show.
export const tableReports = (entries: ReadonlyArray<SegmentPreferencesEntry>, edit: RoomEdit): boolean => {
    switch (edit.kind) {
        case "order": {
            const current = cleanOrderIds(entries);

            return current.length === edit.segmentIds.length && current.every((id, index) => id === edit.segmentIds[index]);
        }
        case "setting": {
            const entry = entries.find(candidate => candidate.id === edit.roomId);

            return entry?.preferences === undefined || entry.preferences[edit.key] === edit.value;
        }
        case "visibility": {
            const entry = entries.find(candidate => candidate.id === edit.roomId);

            // The firmware reports no visibility once no room on the floor is hidden.
            return entry === undefined || (entry.visibility === "hidden") === edit.hidden;
        }
        default: {
            const unhandled: never = edit;

            return unhandled;
        }
    }
};

// Same room and field: a newer edit replaces an older one.
export const sameTarget = (a: RoomEdit, b: RoomEdit): boolean => {
    switch (a.kind) {
        case "order":
            return b.kind === "order";
        case "setting":
            return b.kind === "setting" && a.roomId === b.roomId && a.key === b.key;
        case "visibility":
            return b.kind === "visibility" && a.roomId === b.roomId;
        default: {
            const unhandled: never = a;

            return unhandled;
        }
    }
};

// Drops accepted edits that the table reports or that waited too long. In-flight edits stay.
export const pendingEdits = (
    edits: ReadonlyArray<TrackedEdit>,
    entries: ReadonlyArray<SegmentPreferencesEntry>,
    now: number
): ReadonlyArray<TrackedEdit> => {
    return edits.filter(tracked => {
        return tracked.acceptedAt === undefined ||
            (!tableReports(entries, tracked.edit) && now - tracked.acceptedAt < CONFIRMATION_WAIT_MS);
    });
};
