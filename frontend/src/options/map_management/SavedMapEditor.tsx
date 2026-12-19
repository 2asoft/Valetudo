import React from "react";
import {useParams} from "react-router";
import {Link as RouterLink} from "react-router-dom";
import {Box, Button, CircularProgress, IconButton, Paper, ToggleButton, ToggleButtonGroup, Typography, useTheme} from "@mui/material";
import {ArrowBack as BackIcon} from "@mui/icons-material";
import PaperContainer from "../../components/PaperContainer";
import {
    Capability,
    MultiMapEntry,
    MultiMapState,
    RawMapData,
    StatusState,
    useFloorSelection,
    useMultiMapQuery,
    useRobotMapQuery,
    useRefreshSegmentPreferences,
    useRobotStatusQuery,
    useSegmentOrderMutation,
    useSegmentPreferenceMutation,
    useSegmentPreferencesApplyControlQuery,
    useSegmentPreferencesQuery,
    useSegmentVisibilityMutation,
    useSelectMapMutation
} from "../../api";
import EditMap from "../../map/EditMap";
import SavedMapPreview from "../../map/SavedMapPreview";
import {savedMapLabel} from "../../map/SavedMapSwitcher";
import {SavedMapEditHelp} from "../../map/res/SavedMapEditHelp";
import {useCapabilitiesSupported} from "../../CapabilitiesProvider";
import {useSnackbar} from "notistack";
import {EditAccess, PreferenceTable, RoomPanel} from "./RoomPanel";
import {
    applyRoomMoves,
    cleanOrderIds,
    describeRooms,
    RoomMove,
    roomColors,
    RoomPreferences,
    roomSignature,
    tableRowsOnMap
} from "./rooms";
import {applyEdit, CONFIRMATION_WAIT_MS, pendingEdits, RoomEdit, sameTarget, TrackedEdit} from "./roomEdits";

const SAVED_MAPS_ROUTE = "/options/map_management/saved_maps";
/** How often the map is read again while the list reports the floor loaded but no frame shows it. */
const MAP_REREAD_MS = 3_000;
/** When a floor load counts as stalled and Retry appears. Matches the Home floor menu. */
const LOAD_WAIT_MS = 10_000;
const ORDER_DEBOUNCE_MS = 750;

const editAccess = (status: StatusState): EditAccess => {
    switch (status.value) {
        case "docked":
            return "all";
        case "idle":
            return "settings_only";
        default:
            return "none";
    }
};

const BackToFloors = (): React.ReactElement => {
    return (
        <Button component={RouterLink} to={SAVED_MAPS_ROUTE} startIcon={<BackIcon/>} sx={{ml: -1}}>
            Saved maps
        </Button>
    );
};

const SavedMapEditor = (): React.ReactElement => {
    const {mapId} = useParams();

    return <SavedMapEditorForMap key={mapId} mapId={mapId ?? ""}/>;
};

const SavedMapEditorForMap = ({mapId}: {mapId: string}): React.ReactElement => {
    const {pendingId} = useFloorSelection();
    const {data: currentMapData, isPending: currentMapPending, isError: currentMapError, refetch: refetchMap} = useRobotMapQuery();
    const {data: robotStatus, isPending: robotStatusPending} = useRobotStatusQuery();
    const [awaitingList, setAwaitingList] = React.useState(false);
    const {data: multiMapState, isPending: mapsPending, isError: mapsError, refetch: refetchMaps} = useMultiMapQuery(true, awaitingList ? 1000 : false);
    const floor = multiMapState?.maps.find(candidate => candidate.id === mapId);
    const listedCurrent = floor?.current === true;
    const mapShowsFloor = currentMapData?.metaData.dreameRismMapId?.toString() === mapId;
    const editable = listedCurrent && mapShowsFloor;
    // A successful selection marks the floor selected in the cached list until the robot reports it current.
    const loading = !editable && floor !== undefined && (pendingId === mapId || floor.selected || floor.current);
    const [loadingSince, setLoadingSince] = React.useState<number>();
    const [stalled, setStalled] = React.useState(false);

    React.useEffect(() => {
        setAwaitingList(loading);
        setLoadingSince(loading ? Date.now() : undefined);
    }, [loading]);

    React.useEffect(() => {
        setStalled(false);
        if (loadingSince !== undefined) {
            const timer = window.setTimeout(() => setStalled(true), loadingSince + LOAD_WAIT_MS - Date.now());
            return () => window.clearTimeout(timer);
        }
    }, [loadingSince]);

    // The list can report the floor loaded while the map stream missed its frame. Reading the
    // map again recovers; editing still waits until a frame shows this floor.
    React.useEffect(() => {
        if (listedCurrent && !mapShowsFloor && !stalled) {
            const timer = window.setInterval(() => void refetchMap(), MAP_REREAD_MS);
            return () => window.clearInterval(timer);
        }
    }, [listedCurrent, mapShowsFloor, stalled, refetchMap]);

    const retryLoad = React.useCallback(() => {
        setLoadingSince(Date.now());
        void refetchMap();
        void refetchMaps();
    }, [refetchMap, refetchMaps]);

    if (mapsPending || robotStatusPending || currentMapPending) {
        return <PaperContainer><CircularProgress/></PaperContainer>;
    }

    if (mapsError || !multiMapState) {
        return (
            <PaperContainer>
                <Typography color="error" paragraph>Could not load the saved maps.</Typography>
                <Button variant="outlined" onClick={() => void refetchMaps()}>Retry</Button>
            </PaperContainer>
        );
    }

    if (!floor) {
        return (
            <PaperContainer>
                <BackToFloors/>
                <Typography variant="h6" sx={{mt: 1}}>This saved map no longer exists</Typography>
                <Typography color="textSecondary">The robot may have deleted or replaced it.</Typography>
            </PaperContainer>
        );
    }

    if (!robotStatus) {
        return <PaperContainer><Typography color="error">Could not load the robot status.</Typography></PaperContainer>;
    }

    if (!editable) {
        if (floor.current && currentMapError) {
            return (
                <PaperContainer>
                    <Typography color="error" paragraph>Could not load the map of {savedMapLabel(floor)}.</Typography>
                    <Button variant="outlined" onClick={retryLoad}>Retry</Button>
                </PaperContainer>
            );
        }

        return <FloorNotLoaded floor={floor} robotStatus={robotStatus} loading={loading} stalled={stalled} onRetry={retryLoad}/>;
    }

    return (
        <FloorEditor
            mapId={mapId}
            floor={floor}
            multiMapState={multiMapState}
            rawMap={currentMapData}
            robotStatus={robotStatus}
        />
    );
};

// Saved-map previews carry no room data, so editing waits until the robot loads the floor.
const FloorNotLoaded = ({floor, robotStatus, loading, stalled, onRetry}: {
    floor: MultiMapEntry,
    robotStatus: StatusState,
    loading: boolean,
    stalled: boolean,
    onRetry: () => void
}): React.ReactElement => {
    const {mutate: selectMap, isPending: selectPending} = useSelectMapMutation();
    const canSwitch = robotStatus.value === "docked" || robotStatus.value === "idle";
    const label = savedMapLabel(floor);

    return (
        <PaperContainer>
            <BackToFloors/>
            <Typography variant="h5" component="h1" sx={{mt: 1, overflowWrap: "anywhere"}}>{label}</Typography>
            <Box sx={{height: {xs: "16rem", sm: "22rem"}, my: 2, bgcolor: "background.default", borderRadius: 1, border: "1px solid", borderColor: "divider"}}>
                <SavedMapPreview mapId={floor.id}/>
            </Box>
            {loading && stalled && (
                <Box role="status">
                    <Typography paragraph>
                        The map of {label} has not arrived yet. Retry reads the map and the floor list again without switching floors.
                    </Typography>
                    <Button variant="outlined" onClick={onRetry}>Retry</Button>
                </Box>
            )}
            {loading && !stalled && (
                <Box sx={{display: "flex", alignItems: "center", gap: 1.5}} role="status">
                    <CircularProgress size={20}/>
                    <Typography>The robot is loading {label}. Editing opens once its map arrives.</Typography>
                </Box>
            )}
            {!loading && (
                <>
                    <Typography paragraph>
                        The robot has another floor loaded. To edit the rooms of {label}, load it on the robot. Home and cleanups then use this floor too.
                    </Typography>
                    <Button variant="contained" disabled={!canSwitch || selectPending} onClick={() => selectMap(floor.id)}>
                        Load {label}
                    </Button>
                    {!canSwitch && (
                        <Typography variant="body2" color="textSecondary" sx={{mt: 1}}>
                            Floors can be switched while the robot is docked or idle.
                        </Typography>
                    )}
                </>
            )}
        </PaperContainer>
    );
};

const FloorEditor = ({mapId, floor, multiMapState, rawMap, robotStatus}: {
    mapId: string,
    floor: MultiMapEntry,
    multiMapState: MultiMapState,
    rawMap: RawMapData,
    robotStatus: StatusState
}): React.ReactElement => {
    const theme = useTheme();
    const {enqueueSnackbar} = useSnackbar();
    const editMapRef = React.useRef<EditMap>(null);
    const [
        combinedVirtualRestrictionsSupported,
        segmentEditSupported,
        segmentRenameSupported,
        materialControlSupported,
        preferencesSupported,
        applyControlSupported
    ] = useCapabilitiesSupported(
        Capability.CombinedVirtualRestrictions,
        Capability.MapSegmentEdit,
        Capability.MapSegmentRename,
        Capability.MapSegmentMaterialControl,
        Capability.SegmentPreferences,
        Capability.SegmentPreferencesApplyControl
    );
    const {
        data: segmentPreferences,
        isError: preferencesError
    } = useSegmentPreferencesQuery(mapId, preferencesSupported);
    const refreshTable = useRefreshSegmentPreferences(mapId);
    const {data: applyControl} = useSegmentPreferencesApplyControlQuery(applyControlSupported);
    const {mutateAsync: sendOrder} = useSegmentOrderMutation(mapId);
    const {mutateAsync: sendPreference} = useSegmentPreferenceMutation(mapId);
    const {mutateAsync: sendVisibility} = useSegmentVisibilityMutation(mapId);
    const [edits, setEdits] = React.useState<ReadonlyArray<TrackedEdit>>([]);
    const nextEditId = React.useRef(0);
    const [moves, setMoves] = React.useState<ReadonlyArray<RoomMove>>([]);
    const pendingMoves = React.useRef(moves);
    const orderTimer = React.useRef<number | undefined>(undefined);
    const [selectedIds, setSelectedIds] = React.useState<ReadonlyArray<string>>([]);
    const [cuttingLine, setCuttingLine] = React.useState(false);
    const [tool, setTool] = React.useState<"rooms" | "restrictions">("rooms");
    const panelRef = React.useRef<HTMLElement>(null);
    const restrictionsTool = tool === "restrictions" && combinedVirtualRestrictionsSupported;

    const otherFloors = React.useMemo(() => multiMapState.maps.filter(candidate => candidate.id !== mapId), [multiMapState, mapId]);
    const otherFloorIds = React.useMemo(() => otherFloors.map(candidate => candidate.id), [otherFloors]);
    const tableRows = React.useMemo(() => tableRowsOnMap(rawMap, segmentPreferences?.segments ?? []), [rawMap, segmentPreferences]);

    // The table follows the map. Frames that only move the robot keep the signature.
    const signature = React.useMemo(() => `${roomSignature(rawMap)}|${otherFloorIds.join()}`, [rawMap, otherFloorIds]);
    const tableSignature = React.useRef(signature);
    React.useEffect(() => {
        if (tableSignature.current !== signature) {
            tableSignature.current = signature;
            if (preferencesSupported) {
                void refreshTable();
            }
        }
    }, [signature, preferencesSupported, refreshTable]);

    // An accepted write stays on screen until the table reports it, so a read that raced
    // the firmware cannot flip a control back.
    React.useEffect(() => {
        const prune = () => setEdits(current => {
            const remaining = pendingEdits(current, tableRows, Date.now());

            return remaining.length === current.length ? current : remaining;
        });
        prune();

        const deadlines = edits.flatMap(tracked => tracked.acceptedAt === undefined ? [] : [tracked.acceptedAt + CONFIRMATION_WAIT_MS]);
        if (deadlines.length > 0) {
            const timer = window.setTimeout(prune, Math.max(0, Math.min(...deadlines) - Date.now()));
            return () => window.clearTimeout(timer);
        }
    }, [edits, tableRows]);

    const submit = React.useCallback((edit: RoomEdit) => {
        const id = nextEditId.current++;
        const write = edit.kind === "order" ? sendOrder(edit.segmentIds) :
            edit.kind === "setting" ? sendPreference({segmentId: edit.roomId, key: edit.key, value: edit.value}) :
                sendVisibility({segmentId: edit.roomId, visibility: edit.hidden ? "hidden" : "visible"});

        setEdits(current => [...current.filter(tracked => !sameTarget(tracked.edit, edit)), {id: id, edit: edit, acceptedAt: undefined}]);
        write.then(
            () => setEdits(current => current.map(tracked => tracked.id === id ? {...tracked, acceptedAt: Date.now()} : tracked)),
            () => setEdits(current => current.filter(tracked => tracked.id !== id))
        );
    }, [sendOrder, sendPreference, sendVisibility]);

    const shownRows = React.useMemo(() => {
        const edited = edits.reduce((rows, tracked) => applyEdit(rows, tracked.edit), tableRows);

        return applyRoomMoves(edited, moves);
    }, [tableRows, edits, moves]);

    // Timers and the exit flush read the rooms as they are when the order is sent.
    const latest = React.useRef({tableRows: tableRows, submit: submit});
    React.useLayoutEffect(() => {
        latest.current = {tableRows: tableRows, submit: submit};
    }, [tableRows, submit]);

    const flushOrder = React.useCallback(() => {
        window.clearTimeout(orderTimer.current);
        orderTimer.current = undefined;
        const requested = pendingMoves.current;
        if (requested.length === 0) {
            return;
        }

        pendingMoves.current = [];
        setMoves(pendingMoves.current);
        const {tableRows: rows, submit: write} = latest.current;
        const segmentIds = cleanOrderIds(applyRoomMoves(rows, requested));
        const current = cleanOrderIds(rows);
        if (segmentIds.some((id, index) => id !== current[index])) {
            write({kind: "order", segmentIds: segmentIds});
        }
    }, []);

    React.useEffect(() => {
        return () => {
            if (orderTimer.current !== undefined) {
                flushOrder();
            }
        };
    }, [flushOrder]);

    // A newly selected room starts at the top of the panel.
    React.useEffect(() => {
        panelRef.current?.scrollTo({top: 0});
    }, [selectedIds]);

    const colors = React.useMemo(() => roomColors(rawMap, theme.palette.mode), [rawMap, theme.palette.mode]);
    const rooms = React.useMemo(() => {
        return describeRooms({map: rawMap, entries: shownRows, colors: colors, floorIds: otherFloorIds});
    }, [rawMap, shownRows, colors, otherFloorIds]);
    const hiddenIds = React.useMemo(() => rooms.filter(room => room.hidden).map(room => room.id), [rooms]);

    const onMove = React.useCallback((roomId: string, direction: -1 | 1) => {
        pendingMoves.current = [...pendingMoves.current, {roomId: roomId, direction: direction}];
        setMoves(pendingMoves.current);
        window.clearTimeout(orderTimer.current);
        orderTimer.current = window.setTimeout(flushOrder, ORDER_DEBOUNCE_MS);
    }, [flushOrder]);

    const onPreferenceChange = React.useCallback((roomId: string, key: keyof RoomPreferences, value: number) => {
        submit({kind: "setting", roomId: roomId, key: key, value: value});
    }, [submit]);

    const onVisibilityChange = React.useCallback((roomId: string, hidden: boolean) => {
        submit({kind: "visibility", roomId: roomId, hidden: hidden});
    }, [submit]);

    const preferenceTable: PreferenceTable = !preferencesSupported ? {kind: "unsupported"} :
        segmentPreferences === undefined ? {kind: preferencesError ? "error" : "loading"} :
            {kind: "ready", pending: edits.map(tracked => tracked.edit), orderQueued: moves.length > 0};

    return (
        <Box sx={{flex: 1, minHeight: 0, display: "flex", flexDirection: {xs: "column", md: "row"}, overflow: "hidden"}}>
            <Box sx={{flex: 1, minWidth: 0, minHeight: 0, position: "relative"}}>
                {combinedVirtualRestrictionsSupported && (
                    <ToggleButtonGroup
                        exclusive
                        size="small"
                        value={tool}
                        aria-label="Map tools"
                        onChange={(_, next: "rooms" | "restrictions" | null) => {
                            if (next !== null) {
                                setTool(next);
                                setSelectedIds([]);
                                setCuttingLine(false);
                            }
                        }}
                        sx={{position: "absolute", top: 16, left: 16, zIndex: 2, bgcolor: "background.paper", boxShadow: 2}}
                    >
                        <ToggleButton value="rooms" sx={{px: 2}}>Rooms</ToggleButton>
                        <ToggleButton value="restrictions" sx={{px: 2}}>Restrictions</ToggleButton>
                    </ToggleButtonGroup>
                )}
                <EditMap
                    // Each tool keeps its own structures, so switching tools starts a fresh map view.
                    key={tool}
                    ref={editMapRef}
                    rawMap={rawMap}
                    paletteMode={theme.palette.mode}
                    mode={restrictionsTool ? "virtual_restrictions" : "segments"}
                    helpText={SavedMapEditHelp}
                    robotStatus={robotStatus}
                    enqueueSnackbar={enqueueSnackbar}
                    supportedCapabilities={{
                        [Capability.CombinedVirtualRestrictions]: combinedVirtualRestrictionsSupported,
                        [Capability.MapSegmentEdit]: segmentEditSupported,
                        // The room panel offers these for the selected room.
                        [Capability.MapSegmentRename]: false,
                        [Capability.MapSegmentMaterialControl]: false,
                        [Capability.MapAnnotations]: false
                    }}
                    targetMapId={mapId}
                    hiddenSegmentIds={hiddenIds}
                    onSegmentSelectionChange={setSelectedIds}
                    onCuttingLineChange={setCuttingLine}
                />
            </Box>
            <Paper
                elevation={0}
                square
                component="aside"
                ref={panelRef}
                aria-label={`Rooms of ${savedMapLabel(floor)}`}
                sx={{
                    width: {xs: "100%", md: 400},
                    height: {xs: restrictionsTool ? "auto" : "50%", md: "auto"},
                    flex: "0 0 auto",
                    borderTop: {xs: "1px solid", md: 0},
                    borderLeft: {xs: 0, md: "1px solid"},
                    borderColor: "divider",
                    px: 2,
                    pb: 2,
                    overflow: "auto"
                }}
            >
                <Box sx={{position: "sticky", top: 0, zIndex: 1, bgcolor: "background.paper", pt: 1, pb: 0.5, display: "flex", alignItems: "center", gap: 0.5}}>
                    <IconButton component={RouterLink} to={SAVED_MAPS_ROUTE} aria-label="Saved maps" edge="start">
                        <BackIcon/>
                    </IconButton>
                    <Typography variant="h6" component="h1" noWrap sx={{flex: 1, minWidth: 0}}>{savedMapLabel(floor)}</Typography>
                    <Typography variant="body2" color="textSecondary" sx={{flex: "0 0 auto"}}>{rooms.length} rooms</Typography>
                </Box>
                {restrictionsTool ? (
                    <Box sx={{display: "grid", gap: 1, pb: 1}}>
                        <Typography variant="body2" color="textSecondary">
                            Add virtual walls, no-go areas and no-mop areas with the buttons on the map, drag them into place, then Save. They apply to {savedMapLabel(floor)} only.
                        </Typography>
                        <Box>
                            <Button size="small" onClick={() => setTool("rooms")}>Back to rooms</Button>
                        </Box>
                    </Box>
                ) : <RoomPanel
                    rooms={rooms}
                    selectedIds={selectedIds}
                    mapId={mapId}
                    floors={otherFloors}
                    access={editAccess(robotStatus)}
                    robotStateLabel={robotStatus.value.replace(/_/g, " ")}
                    capabilities={{
                        rename: segmentRenameSupported,
                        material: materialControlSupported,
                        geometry: segmentEditSupported,
                        preferences: preferencesSupported
                    }}
                    preferenceTable={preferenceTable}
                    homeUsesCommonSettings={applyControlSupported && applyControl?.enabled === false}
                    onSelect={roomIds => editMapRef.current?.selectSegments(roomIds)}
                    cuttingLine={cuttingLine}
                    onMove={onMove}
                    onPreferenceChange={onPreferenceChange}
                    onVisibilityChange={onVisibilityChange}
                    onSplit={() => editMapRef.current?.addCuttingLine()}
                />}
            </Paper>
        </Box>
    );
};

export default SavedMapEditor;
