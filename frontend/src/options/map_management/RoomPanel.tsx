import React from "react";
import {
    Alert,
    Box,
    Button,
    CircularProgress,
    Divider,
    IconButton,
    List,
    ListItem,
    ListItemButton,
    ListItemText,
    Switch,
    Typography
} from "@mui/material";
import {
    ArrowBack as BackIcon,
    ArrowDownward as LaterIcon,
    ArrowUpward as EarlierIcon,
    ContentCut as SplitIcon,
    Dashboard as MaterialIcon,
    VisibilityOff as HiddenIcon
} from "@mui/icons-material";
import {
    MapSegmentMaterial,
    MultiMapEntry,
    RawMapLayerMaterial,
    useRecoveryFloorMutation,
    useRenameSegmentMutation,
    useSetSegmentMaterialMutation
} from "../../api";
import {getMaterialLabel, SegmentMaterialDialog, SegmentRenameDialog} from "../../map/actions/edit_map_actions/SegmentActions";
import {RenameIcon} from "../../components/CustomIcons";
import {savedMapLabel} from "../../map/SavedMapSwitcher";
import {RecoveryFloorPicker} from "./RecoveryFloorPicker";
import {RoomSettings, summarizeRoomSettings} from "./RoomSettings";
import {Room, RoomPreferences} from "./rooms";
import {RoomEdit} from "./roomEdits";

/** What the robot's current state allows. The firmware edits rooms only while the robot rests. */
export type EditAccess = "all" | "settings_only" | "none";

export type RoomCapabilities = Readonly<{
    rename: boolean,
    material: boolean,
    geometry: boolean,
    preferences: boolean
}>;

export type PreferenceTable = Readonly<
    {kind: "unsupported"} | {kind: "loading"} | {kind: "error"} |
    {
        kind: "ready",
        /** Writes the robot's table does not report yet. Further writes wait for them. */
        pending: ReadonlyArray<RoomEdit>,
        /** A reorder waits to be sent. Order changes can continue; other writes wait. */
        orderQueued: boolean
    }
>;

const pendingWrites = (table: PreferenceTable): boolean => table.kind === "ready" && table.pending.length > 0;
const orderSaving = (table: PreferenceTable): boolean => {
    return table.kind === "ready" && (table.orderQueued || table.pending.some(edit => edit.kind === "order"));
};

const materialOf = (material: RawMapLayerMaterial | undefined): MapSegmentMaterial | undefined => {
    return Object.values(MapSegmentMaterial).find(candidate => String(candidate) === material);
};

const ordinal = (n: number): string => {
    const lastTwo = n % 100;
    const suffix = lastTwo >= 11 && lastTwo <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";

    return `${n}${suffix}`;
};

const formatArea = (squareMeters: number): string => {
    return squareMeters >= 10 ? `${Math.round(squareMeters)} m²` : `${squareMeters.toFixed(1)} m²`;
};

const Swatch = ({room, size = 28}: {room: Room, size?: number}): React.ReactElement => {
    return (
        <Box
            aria-hidden
            sx={{
                width: size, height: size, flex: "0 0 auto", borderRadius: "50%",
                display: "flex", alignItems: "center", justifyContent: "center",
                bgcolor: room.hidden ? "transparent" : room.color,
                border: "2px solid", borderColor: room.hidden ? "text.disabled" : room.color,
                color: room.hidden ? "text.secondary" : "#000",
                fontSize: size * 0.45, fontWeight: 600, lineHeight: 1
            }}
        >
            {room.hidden ? <HiddenIcon sx={{fontSize: size * 0.6}}/> : room.cleaningPosition}
        </Box>
    );
};

const roomSummary = (room: Room, floors: ReadonlyArray<MultiMapEntry>): string => {
    const material = materialOf(room.material);
    const parts: Array<string> = [];

    if (room.hidden) {
        const destination = floors.find(floor => floor.id === room.recoveryFloorId);

        parts.push("Hidden");
        if (destination) {
            parts.push(`switches to ${savedMapLabel(destination)}`);
        }
    } else {
        const settings = summarizeRoomSettings(room.preferences);

        if (settings) {
            parts.push(settings);
        }
    }
    if (material && material !== MapSegmentMaterial.Generic) {
        parts.push(getMaterialLabel(material));
    }

    return parts.join(", ");
};

const RoomList = ({rooms, selectedIds, floors, reorderable, disabled, onSelect, onMove}: {
    rooms: ReadonlyArray<Room>,
    selectedIds: ReadonlyArray<string>,
    floors: ReadonlyArray<MultiMapEntry>,
    reorderable: boolean,
    disabled: boolean,
    onSelect: (roomId: string) => void,
    onMove: (roomId: string, direction: -1 | 1) => void
}): React.ReactElement => {
    const [reordering, setReordering] = React.useState(false);
    const shown = rooms.filter(room => room.cleaningPosition !== undefined);

    return (
        <>
            <Box sx={{display: "flex", alignItems: "center", gap: 1, mb: 0.5}}>
                <Typography variant="body2" color="textSecondary" sx={{flex: 1}}>
                    {reordering ?
                        "Full-floor cleaning visits rooms in this order." :
                        "Tap a room on the map or in this list."}
                </Typography>
                {reorderable && (
                    <Button size="small" onClick={() => setReordering(!reordering)} aria-pressed={reordering}>
                        {reordering ? "Done" : "Change order"}
                    </Button>
                )}
            </Box>
            <List disablePadding>
                {rooms.map(room => {
                    const first = shown[0]?.id === room.id;
                    const last = shown[shown.length - 1]?.id === room.id;
                    const movable = reordering && room.cleaningPosition !== undefined;

                    return (
                        <ListItem key={room.id} disablePadding sx={{display: "flex", alignItems: "center"}}>
                            <ListItemButton
                                selected={selectedIds.includes(room.id)}
                                onClick={() => onSelect(room.id)}
                                sx={{borderRadius: 1, gap: 1.5, minWidth: 0}}
                            >
                                <Swatch room={room}/>
                                <ListItemText
                                    primary={room.label}
                                    secondary={roomSummary(room, floors) || undefined}
                                    primaryTypographyProps={{sx: {overflowWrap: "anywhere"}, color: room.hidden ? "textSecondary" : undefined}}
                                />
                            </ListItemButton>
                            {movable && (
                                <Box sx={{display: "flex", flex: "0 0 auto"}}>
                                    <IconButton aria-label={`Clean ${room.label} earlier`} disabled={first || disabled} onClick={() => onMove(room.id, -1)}>
                                        <EarlierIcon/>
                                    </IconButton>
                                    <IconButton aria-label={`Clean ${room.label} later`} disabled={last || disabled} onClick={() => onMove(room.id, 1)}>
                                        <LaterIcon/>
                                    </IconButton>
                                </Box>
                            )}
                        </ListItem>
                    );
                })}
            </List>
        </>
    );
};

const Section = ({title, children}: {title: string, children: React.ReactNode}): React.ReactElement => {
    return (
        <Box component="section" sx={{display: "grid", gap: 1, py: 2}}>
            <Typography variant="overline" color="textSecondary" component="h3" sx={{lineHeight: 1.5}}>{title}</Typography>
            {children}
        </Box>
    );
};

const RoomDetail = ({
    room, rooms, mapId, floors, access, capabilities, preferenceTable, homeUsesCommonSettings, cuttingLine,
    onBack, onMove, onPreferenceChange, onVisibilityChange, onSplit
}: {
    room: Room,
    rooms: ReadonlyArray<Room>,
    mapId: string,
    floors: ReadonlyArray<MultiMapEntry>,
    access: EditAccess,
    capabilities: RoomCapabilities,
    preferenceTable: PreferenceTable,
    homeUsesCommonSettings: boolean,
    /** A cutting line for this room is on the map. */
    cuttingLine: boolean,
    onBack: () => void,
    onMove: (roomId: string, direction: -1 | 1) => void,
    onPreferenceChange: (roomId: string, key: keyof RoomPreferences, value: number) => void,
    onVisibilityChange: (roomId: string, hidden: boolean) => void,
    onSplit: () => void
}): React.ReactElement => {
    const [renameOpen, setRenameOpen] = React.useState(false);
    const [materialOpen, setMaterialOpen] = React.useState(false);
    const {mutate: renameRoom, isPending: renaming} = useRenameSegmentMutation();
    const {mutate: setMaterial, isPending: materialSaving} = useSetSegmentMaterialMutation();
    const {mutate: setRecoveryFloor, isPending: recoverySaving} = useRecoveryFloorMutation(mapId);
    const material = materialOf(room.material);
    const tableReady = preferenceTable.kind === "ready";
    const visibilitySaving = tableReady && preferenceTable.pending.some(edit => edit.kind === "visibility" && edit.roomId === room.id);
    const settingsLocked = access === "none" || !tableReady || pendingWrites(preferenceTable) ||
        preferenceTable.orderQueued || recoverySaving;
    const orderLocked = access === "none" || !tableReady || pendingWrites(preferenceTable) || recoverySaving;
    const shapeLocked = access !== "all";

    // Shape, name and floor type need a docked robot. A dialog opened while docked must not
    // send after the robot leaves.
    React.useEffect(() => {
        if (shapeLocked) {
            setRenameOpen(false);
            setMaterialOpen(false);
        }
    }, [shapeLocked]);
    const shown = rooms.filter(candidate => candidate.cleaningPosition !== undefined);
    const shownCount = shown.length;
    const meta = [
        material ? getMaterialLabel(material) : undefined,
        room.areaSquareMeters > 0 ? formatArea(room.areaSquareMeters) : undefined
    ].filter(part => part !== undefined).join(", ");

    return (
        <Box>
            <Button startIcon={<BackIcon/>} onClick={onBack} sx={{ml: -1}}>All rooms</Button>
            <Box sx={{display: "flex", alignItems: "center", gap: 1.5, mt: 1}}>
                <Swatch room={room} size={36}/>
                <Box sx={{minWidth: 0, flex: 1}}>
                    <Typography variant="h6" component="h2" sx={{overflowWrap: "anywhere", lineHeight: 1.3}}>{room.label}</Typography>
                    {meta && <Typography variant="body2" color="textSecondary">{meta}</Typography>}
                </Box>
            </Box>
            {(capabilities.rename || capabilities.material) && (
                <Box sx={{display: "flex", flexWrap: "wrap", gap: 1, mt: 1.5}}>
                    {capabilities.rename && (
                        <Button variant="outlined" size="small" startIcon={renaming ? <CircularProgress size={16}/> : <RenameIcon/>} disabled={shapeLocked || renaming} onClick={() => setRenameOpen(true)}>
                            Rename
                        </Button>
                    )}
                    {capabilities.material && (
                        <Button variant="outlined" size="small" startIcon={materialSaving ? <CircularProgress size={16}/> : <MaterialIcon/>} disabled={shapeLocked || materialSaving} onClick={() => setMaterialOpen(true)}>
                            Floor type
                        </Button>
                    )}
                </Box>
            )}
            {access === "settings_only" && (capabilities.rename || capabilities.material || capabilities.geometry) && (
                <Typography variant="body2" color="textSecondary" sx={{mt: 1}}>
                    Renaming, floor type and shape changes need the robot on its dock.
                </Typography>
            )}

            {capabilities.preferences && !room.hidden && (
                <>
                    <Divider sx={{mt: 2}}/>
                    <Section title="Cleaning">
                        {room.cleaningPosition !== undefined && (
                            <Box sx={{display: "flex", alignItems: "center", gap: 1}}>
                                <Typography variant="body2" sx={{flex: 1}}>
                                    Cleaned {ordinal(room.cleaningPosition)} of {shownCount} in full-floor cleaning
                                </Typography>
                                <IconButton aria-label={`Clean ${room.label} earlier`} disabled={orderLocked || room.cleaningPosition === 1} onClick={() => onMove(room.id, -1)}>
                                    <EarlierIcon/>
                                </IconButton>
                                <IconButton aria-label={`Clean ${room.label} later`} disabled={orderLocked || room.cleaningPosition === shownCount} onClick={() => onMove(room.id, 1)}>
                                    <LaterIcon/>
                                </IconButton>
                            </Box>
                        )}
                        {room.preferences && (
                            <RoomSettings
                                roomId={room.id}
                                roomLabel={room.label}
                                preferences={room.preferences}
                                disabled={settingsLocked}
                                onPreferenceChange={onPreferenceChange}
                            />
                        )}
                        {room.preferences && homeUsesCommonSettings && (
                            <Typography variant="body2" color="textSecondary">
                                Home starts cleanups with common settings right now. These room settings apply when Home uses room-specific settings.
                            </Typography>
                        )}
                        {preferenceTable.kind === "loading" && <CircularProgress size={20}/>}
                        {preferenceTable.kind === "error" && <Typography variant="body2" color="error">Could not load this room&apos;s cleaning settings.</Typography>}
                    </Section>
                </>
            )}

            {room.visibilityEditable && (
                <>
                    <Divider/>
                    <Section title="Visibility">
                        <Box component="label" sx={{display: "flex", alignItems: "center", gap: 1, cursor: settingsLocked ? "default" : "pointer"}}>
                            <Box sx={{flex: 1}}>
                                <Typography variant="body1">Hide this room</Typography>
                                <Typography variant="body2" color="textSecondary">
                                    {room.hidden ?
                                        "Full-floor cleaning skips this room." :
                                        "Full-floor cleaning skips hidden rooms."}
                                </Typography>
                            </Box>
                            {visibilitySaving && <CircularProgress size={18}/>}
                            <Switch
                                checked={room.hidden}
                                disabled={settingsLocked}
                                onChange={(_, hidden) => onVisibilityChange(room.id, hidden)}
                            />
                        </Box>
                        <Typography variant="body2" color="textSecondary">
                            {room.hidden ?
                                "Showing it again puts it last in the cleaning order. The robot may also reset its fan, water and pass settings." :
                                "If you show it again later, it goes last in the cleaning order and the robot may reset its fan, water and pass settings."}
                            {room.hidden && room.recoveryFloorId ? " The floor switch below is removed." : ""}
                        </Typography>
                    </Section>
                </>
            )}

            {room.hidden && room.recoveryFloorId !== undefined && floors.length > 0 && (
                <>
                    <Divider/>
                    <Section title="Floor switch">
                        <RecoveryFloorPicker
                            roomLabel={room.label}
                            floors={floors}
                            value={room.recoveryFloorId}
                            disabled={settingsLocked}
                            saving={recoverySaving}
                            onChange={floorId => setRecoveryFloor({segmentId: room.id, destination: floorId})}
                        />
                    </Section>
                </>
            )}
            {!room.hidden && room.visibilityEditable && room.recoveryFloorId !== undefined && floors.length > 0 && (
                <Typography variant="body2" color="textSecondary" sx={{pb: 2}}>
                    A hidden room can also send the robot to another floor. Use this when the robot sometimes wakes up on the wrong floor and thinks it is here.
                </Typography>
            )}

            {capabilities.geometry && (
                <>
                    <Divider/>
                    <Section title="Shape">
                        <Box>
                            <Button
                                variant="outlined"
                                size="small"
                                startIcon={<SplitIcon/>}
                                disabled={shapeLocked || cuttingLine}
                                onClick={onSplit}
                            >
                                Split
                            </Button>
                        </Box>
                        <Typography variant="body2" color="textSecondary">
                            {cuttingLine ?
                                `Drag the line on the map across ${room.label}, then press Split there.` :
                                `To join ${room.label} with a neighbour, tap that room on the map, then press Join there.`}
                        </Typography>
                    </Section>
                </>
            )}

            {capabilities.rename && (
                <SegmentRenameDialog
                    open={renameOpen}
                    onClose={() => setRenameOpen(false)}
                    currentName={room.label}
                    onRename={name => {
                        setRenameOpen(false);
                        if (!shapeLocked) {
                            renameRoom({segment_id: room.id, name: name, map_id: mapId});
                        }
                    }}
                />
            )}
            {capabilities.material && (
                <SegmentMaterialDialog
                    open={materialOpen}
                    onClose={() => setMaterialOpen(false)}
                    name={room.label}
                    currentMaterial={material ?? MapSegmentMaterial.Generic}
                    onSubmit={nextMaterial => {
                        setMaterialOpen(false);
                        if (!shapeLocked) {
                            setMaterial({segment_id: room.id, material: nextMaterial, map_id: mapId});
                        }
                    }}
                />
            )}
        </Box>
    );
};

export const RoomPanel = ({
    rooms, selectedIds, mapId, floors, access, robotStateLabel, capabilities, preferenceTable,
    homeUsesCommonSettings, cuttingLine, onSelect, onMove, onPreferenceChange, onVisibilityChange, onSplit
}: {
    rooms: ReadonlyArray<Room>,
    selectedIds: ReadonlyArray<string>,
    mapId: string,
    /** Saved floors other than the loaded one. */
    floors: ReadonlyArray<MultiMapEntry>,
    access: EditAccess,
    robotStateLabel: string,
    capabilities: RoomCapabilities,
    preferenceTable: PreferenceTable,
    homeUsesCommonSettings: boolean,
    cuttingLine: boolean,
    onSelect: (roomIds: ReadonlyArray<string>) => void,
    onMove: (roomId: string, direction: -1 | 1) => void,
    onPreferenceChange: (roomId: string, key: keyof RoomPreferences, value: number) => void,
    onVisibilityChange: (roomId: string, hidden: boolean) => void,
    onSplit: () => void
}): React.ReactElement => {
    const selectedRooms = selectedIds.flatMap(id => rooms.filter(room => room.id === id));
    const focused = selectedRooms.length === 1 ? selectedRooms[0] : undefined;
    const tableReady = preferenceTable.kind === "ready";

    return (
        <Box
            onKeyDown={event => {
                if (event.key === "Escape" && selectedIds.length > 0) {
                    onSelect([]);
                }
            }}
        >
            {access !== "all" && (
                <Alert severity="info" sx={{mb: 1.5}}>
                    {access === "none" ?
                        `The robot is ${robotStateLabel}. You can look through the rooms; changes are possible while it is docked or idle.` :
                        "The robot is idle away from its dock. Cleaning settings, order and visibility can change now."}
                </Alert>
            )}
            {focused ? (
                <RoomDetail
                    key={focused.id}
                    room={focused}
                    rooms={rooms}
                    mapId={mapId}
                    floors={floors}
                    access={access}
                    capabilities={capabilities}
                    preferenceTable={preferenceTable}
                    homeUsesCommonSettings={homeUsesCommonSettings}
                    cuttingLine={cuttingLine}
                    onBack={() => onSelect([])}
                    onMove={onMove}
                    onPreferenceChange={onPreferenceChange}
                    onVisibilityChange={onVisibilityChange}
                    onSplit={onSplit}
                />
            ) : (
                <>
                    {selectedRooms.length === 2 && (
                        <Alert severity="info" sx={{mb: 1.5}} action={<Button color="inherit" size="small" onClick={() => onSelect([])}>Clear</Button>}>
                            {selectedRooms[0]?.label} and {selectedRooms[1]?.label} are selected. Use Join on the map to merge them.
                        </Alert>
                    )}
                    <RoomList
                        rooms={rooms}
                        selectedIds={selectedIds}
                        floors={floors}
                        reorderable={capabilities.preferences && tableReady && rooms.filter(room => room.cleaningPosition !== undefined).length > 1}
                        disabled={access === "none" || !tableReady || pendingWrites(preferenceTable)}
                        onSelect={roomId => onSelect([roomId])}
                        onMove={onMove}
                    />
                    {preferenceTable.kind === "loading" && <CircularProgress size={20} sx={{mt: 1}}/>}
                    {preferenceTable.kind === "error" && (
                        <Typography variant="body2" color="error" sx={{mt: 1}}>Could not load cleaning order and room settings.</Typography>
                    )}
                    {orderSaving(preferenceTable) && (
                        <Typography variant="body2" color="textSecondary" sx={{mt: 1}}>Saving cleaning order...</Typography>
                    )}
                </>
            )}
        </Box>
    );
};
