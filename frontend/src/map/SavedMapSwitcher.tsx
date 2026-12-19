import React from "react";
import {Link as RouterLink} from "react-router-dom";
import {Box, CircularProgress, Divider, ListItemIcon, ListItemText, Menu, MenuItem, ListSubheader, styled} from "@mui/material";
import {ArrowDropDown as ArrowDropDownIcon, Check as CheckIcon, Map as SavedMapsIcon} from "@mui/icons-material";
import {MultiMapEntry, MultiMapState, RawMapDataMetaData, useFloorSelection, useMultiMapQuery, useRobotStatusQuery, useSelectMapMutation} from "../api";
import SavedMapPreview from "./SavedMapPreview";
import {ActionButton} from "./Styled";

const CONFIRMATION_WAIT_MS = 10_000;

export const savedMapLabel = (map: MultiMapEntry): string => {
    return map.name?.trim() || `Map ${map.id}`;
};

export interface SavedMapSwitching {
    state?: MultiMapState;
    confirmationDelayed: boolean;
    displayedMapId?: string;
    /** Last requested floor until the map list and live frame confirm it. */
    awaitedMapId: string | undefined;
    switchingAllowed: boolean;
    selectPending: boolean;
    selectMap(mapId: string): void;
    refetch(): void;
    retryConfirmation(): void;
}

export const useSavedMapSwitching = (supported: boolean, frame: RawMapDataMetaData | undefined): SavedMapSwitching | undefined => {
    const {pendingId, accepted} = useFloorSelection();
    const {mutate: selectMap, isPending: selectPending} = useSelectMapMutation();
    const [expiredSince, setExpiredSince] = React.useState<number>();
    const confirmationDelayed = !!accepted && expiredSince === accepted.since;
    const {data: state, isError, refetch} = useMultiMapQuery(supported, accepted && !confirmationDelayed ? 1000 : false);
    const {data: robotStatus} = useRobotStatusQuery();

    React.useEffect(() => {
        if (accepted) {
            const timer = window.setTimeout(() => setExpiredSince(accepted.since), accepted.since + CONFIRMATION_WAIT_MS - Date.now());
            return () => window.clearTimeout(timer);
        }
    }, [accepted]);

    // Generic maps use the capability's current flag. A Dreame frame without RISM is unlocalized.
    const current = state?.maps.find(map => map.current);
    const displayedMapId = frame && !frame.defaultMap ?
        frame.dreameRismMapId?.toString() ?? (frame.dreameMapId === undefined ? current?.id : undefined) :
        undefined;
    React.useEffect(() => {
        // Another client can supersede our target. The list and live frame must
        // agree on the selected floor before its map-relative controls can return.
        if (accepted && !pendingId && current?.selected && current.id === displayedMapId) {
            useFloorSelection.setState({accepted: undefined});
        }
    }, [accepted, pendingId, current, displayedMapId]);

    const awaitedMapId = pendingId ?? accepted?.id;
    if (!supported || (!awaitedMapId && (state ? state.maps.length < 2 : !isError))) {
        return undefined;
    }
    return {
        state: state,
        displayedMapId: displayedMapId,
        awaitedMapId: awaitedMapId,
        selectMap: selectMap,
        selectPending: selectPending,
        confirmationDelayed: confirmationDelayed,
        refetch: refetch,
        retryConfirmation: () => {
            if (accepted) {
                useFloorSelection.setState({accepted: {...accepted, since: Date.now()}});
            }
            void refetch();
        },
        switchingAllowed: robotStatus?.value === "docked" || robotStatus?.value === "idle"
    };
};

const SwitcherContainer = styled(Box)(({theme}) => {
    return {
        position: "absolute",
        pointerEvents: "none",
        top: theme.spacing(2),
        left: theme.spacing(2),
        // Leaves room for the map mode selector in the top right corner
        right: `calc(${theme.spacing(4)} + 40px)`,
    };
});

export const SavedMapSwitcher = ({switching}: {switching: SavedMapSwitching}): React.ReactElement => {
    const {state, awaitedMapId, switchingAllowed, selectPending, selectMap, refetch} = switching;
    const [menuAnchor, setMenuAnchor] = React.useState<HTMLElement | null>(null);
    const menuId = React.useId();
    const menuOpen = menuAnchor !== null;

    const labelledMap = state?.maps.find(map => map.id === awaitedMapId) ??
        state?.maps.find(map => map.id === switching.displayedMapId);
    const label = labelledMap ? savedMapLabel(labelledMap) : state ? "Switch floor" : "Retry saved maps";

    return (
        <SwitcherContainer>
            <ActionButton
                variant="extended"
                size="medium"
                aria-label={`Saved map: ${label}`}
                aria-haspopup={state ? "menu" : undefined}
                aria-controls={menuOpen ? menuId : undefined}
                aria-expanded={menuOpen ? "true" : undefined}
                onClick={event => {
                    if (state) {
                        setMenuAnchor(event.currentTarget);
                    }
                    refetch();
                }}
                sx={{maxWidth: "100%", minHeight: 48, color: "text.primary", textTransform: "none"}}
            >
                <Box component="span" sx={{overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap"}}>
                    {label}
                </Box>
                {
                    awaitedMapId !== undefined && !switching.confirmationDelayed ?
                        <CircularProgress size={18} color="inherit" sx={{ml: 1, flexShrink: 0}}/> :
                        <ArrowDropDownIcon sx={{mr: -0.5, flexShrink: 0}}/>
                }
            </ActionButton>
            <Menu
                slotProps={{
                    paper: {sx: {width: "min(46rem, calc(100vw - 32px))", borderRadius: 2}},
                    list: {sx: {
                        display: "grid", gridTemplateColumns: {xs: "repeat(2, minmax(0, 1fr))", sm: "repeat(3, minmax(0, 1fr))"},
                        gap: 1, p: 1.5
                    }}
                }}
                id={menuId}
                anchorEl={menuAnchor}
                open={menuOpen}
                onClose={() => {
                    setMenuAnchor(null);
                }}
            >
                {!switchingAllowed && <ListSubheader disableSticky sx={{gridColumn: "1 / -1", whiteSpace: "normal"}}>Switch floors while idle or docked.</ListSubheader>}
                {state?.maps.map(map => {
                    const selected = awaitedMapId ? map.id === awaitedMapId : map.selected;
                    return (
                        <MenuItem
                            key={map.id}
                            sx={{
                                display: "flex", flexDirection: "column", alignItems: "stretch", p: 1,
                                border: "2px solid", borderColor: selected ? "primary.main" : "divider",
                                borderRadius: 1.5, whiteSpace: "normal"
                            }}
                            role="menuitemradio"
                            aria-checked={selected}
                            selected={selected}
                            disabled={!selected && (!switchingAllowed || selectPending)}
                            onClick={() => {
                                setMenuAnchor(null);

                                if (!selected) {
                                    selectMap(map.id);
                                }
                            }}
                        >
                            <Box sx={{height: {xs: 134, sm: 158}, bgcolor: "background.default", borderRadius: 1}}>
                                <SavedMapPreview mapId={map.id}/>
                            </Box>
                            <Box sx={{display: "flex", alignItems: "center", gap: 1, px: 0.5, pt: 1}}>
                                <ListItemText
                                    sx={{m: 0, overflowWrap: "anywhere"}}
                                    primary={savedMapLabel(map)}
                                    secondary={map.current ? "Current map" : selected ? "Loading map" : undefined}
                                />
                                {selected && <CheckIcon fontSize="small" color="primary"/>}
                            </Box>
                        </MenuItem>
                    );
                })}
                <Divider sx={{gridColumn: "1 / -1"}}/>
                <MenuItem
                    sx={{gridColumn: "1 / -1"}}
                    component={RouterLink}
                    to="/options/map_management/saved_maps"
                    onClick={() => {
                        setMenuAnchor(null);
                    }}
                >
                    <ListItemIcon>
                        <SavedMapsIcon fontSize="small"/>
                    </ListItemIcon>
                    <ListItemText primary="Saved Maps"/>
                </MenuItem>
            </Menu>
        </SwitcherContainer>
    );
};
