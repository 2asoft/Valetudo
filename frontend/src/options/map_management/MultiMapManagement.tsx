import React from "react";
import {Link as RouterLink, useNavigate} from "react-router-dom";
import {
    Alert,
    Box,
    Button,
    ButtonBase,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    IconButton,
    ListItemIcon,
    ListItemText,
    Menu,
    MenuItem,
    TextField,
    Typography
} from "@mui/material";
import {
    DeleteOutline as DeleteIcon,
    Edit as RenameIcon,
    MoreVert as MoreVertIcon,
    RotateRight as RotateIcon
} from "@mui/icons-material";
import PaperContainer from "../../components/PaperContainer";
import ConfirmationDialog from "../../components/ConfirmationDialog";
import {
    MultiMapEntry,
    useDeleteMapMutation,
    useMultiMapQuery,
    useRenameMapMutation,
    useRobotStatusQuery,
    useRotateMapMutation,
    useSelectMapMutation
} from "../../api";
import SavedMapPreview from "../../map/SavedMapPreview";
import {savedMapLabel} from "../../map/SavedMapSwitcher";

const MAP_ROTATIONS = [0, 90, 180, 270] as const;

const editRoute = (mapId: string): string => `/options/map_management/saved_maps/${mapId}/edit`;

const normalizedRotation = (map: MultiMapEntry): number => {
    const rotation = map.rotation ?? 0;

    return MAP_ROTATIONS.some(option => option === rotation) ? rotation : 0;
};

const FloorStatus = ({map}: {map: MultiMapEntry}): React.ReactElement | null => {
    if (map.current) {
        return <Chip size="small" color="primary" label="Loaded on robot"/>;
    }
    if (map.selected) {
        return <Chip size="small" icon={<CircularProgress size={12} color="inherit"/>} label="Loading"/>;
    }

    return null;
};

const SavedMapCard = ({map, switchingAllowed, mutationPending, onLoadAndEdit, onRename, onRotate, onDelete}: {
    map: MultiMapEntry,
    switchingAllowed: boolean,
    mutationPending: boolean,
    onLoadAndEdit: (map: MultiMapEntry) => void,
    onRename: (map: MultiMapEntry) => void,
    onRotate: (map: MultiMapEntry) => void,
    onDelete: (map: MultiMapEntry) => void
}): React.ReactElement => {
    const [menuAnchor, setMenuAnchor] = React.useState<HTMLElement | null>(null);
    const label = savedMapLabel(map);
    const titleId = React.useId();
    const unnamed = !map.name?.trim();
    const changesLocked = !switchingAllowed || mutationPending;
    const primary = map.current ? (
        <Button variant="contained" component={RouterLink} to={editRoute(map.id)}>
            Edit rooms
        </Button>
    ) : map.selected ? (
        <Button variant="outlined" component={RouterLink} to={editRoute(map.id)}>
            Open
        </Button>
    ) : (
        <Button variant="outlined" disabled={changesLocked} onClick={() => onLoadAndEdit(map)}>
            Load and edit
        </Button>
    );

    return (
        <Box
            component="article"
            aria-labelledby={titleId}
            sx={{
                display: "flex", flexDirection: "column",
                border: "1px solid", borderColor: map.current ? "primary.main" : "divider",
                outline: map.current ? "1px solid" : "none", outlineColor: "primary.main",
                borderRadius: 2, bgcolor: "background.paper", overflow: "hidden"
            }}
        >
            <ButtonBase
                component={RouterLink}
                to={editRoute(map.id)}
                aria-label={`Open ${label}`}
                sx={{display: "block", height: {xs: "14rem", sm: "15rem"}, bgcolor: "background.default", borderBottom: "1px solid", borderColor: "divider"}}
            >
                <SavedMapPreview mapId={map.id}/>
            </ButtonBase>
            <Box sx={{p: 1.5, pb: 1, display: "flex", alignItems: "flex-start", gap: 1}}>
                <Box sx={{minWidth: 0, flex: 1}}>
                    <Typography id={titleId} variant="h6" component="h2" sx={{overflowWrap: "anywhere", lineHeight: 1.3}}>{label}</Typography>
                    {unnamed && <Typography variant="body2" color="textSecondary">No name yet</Typography>}
                </Box>
                <IconButton
                    aria-label={`More actions for ${label}`}
                    aria-haspopup="menu"
                    onClick={event => setMenuAnchor(event.currentTarget)}
                    sx={{mr: -0.5}}
                >
                    <MoreVertIcon/>
                </IconButton>
            </Box>
            <Box sx={{px: 1.5, pb: 1.5, mt: "auto", display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap"}}>
                {primary}
                <Box sx={{flex: 1}}/>
                <FloorStatus map={map}/>
            </Box>
            <Menu anchorEl={menuAnchor} open={menuAnchor !== null} onClose={() => setMenuAnchor(null)}>
                <MenuItem disabled={changesLocked} onClick={() => {
                    setMenuAnchor(null);
                    onRename(map);
                }}>
                    <ListItemIcon><RenameIcon fontSize="small"/></ListItemIcon>
                    <ListItemText primary={unnamed ? "Name" : "Rename"}/>
                </MenuItem>
                <MenuItem disabled={changesLocked} onClick={() => {
                    setMenuAnchor(null);
                    onRotate(map);
                }}>
                    <ListItemIcon><RotateIcon fontSize="small"/></ListItemIcon>
                    <ListItemText primary="Rotate"/>
                </MenuItem>
                <MenuItem disabled={changesLocked || map.selected || map.current} onClick={() => {
                    setMenuAnchor(null);
                    onDelete(map);
                }}>
                    <ListItemIcon><DeleteIcon fontSize="small" color="error"/></ListItemIcon>
                    <ListItemText
                        primary="Delete"
                        secondary={map.selected || map.current ? "Load another floor first" : undefined}
                        primaryTypographyProps={{color: "error"}}
                    />
                </MenuItem>
            </Menu>
        </Box>
    );
};

const RenameDialog = ({map, onClose, onSave}: {
    map: MultiMapEntry | undefined,
    onClose: () => void,
    onSave: (mapId: string, name: string) => void
}): React.ReactElement => {
    const [name, setName] = React.useState("");

    React.useEffect(() => {
        if (map) {
            setName(map.name?.trim() ?? "");
        }
    }, [map]);

    const save = () => {
        if (map) {
            onSave(map.id, name.trim());
        }
    };

    return (
        <Dialog open={map !== undefined} onClose={onClose} fullWidth maxWidth="xs">
            <DialogTitle>{map?.name?.trim() ? `Rename ${map.name.trim()}` : "Name this floor"}</DialogTitle>
            <DialogContent>
                {map && (
                    <Box sx={{height: "10rem", mb: 2, bgcolor: "background.default", borderRadius: 1}}>
                        <SavedMapPreview mapId={map.id}/>
                    </Box>
                )}
                <TextField
                    autoFocus
                    fullWidth
                    label="Floor name"
                    placeholder="Upstairs, Basement, ..."
                    value={name}
                    onChange={event => setName(event.target.value)}
                    onKeyDown={event => {
                        if (event.key === "Enter") {
                            event.preventDefault();
                            save();
                        }
                    }}
                    helperText="Leave empty to remove the name."
                />
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>Cancel</Button>
                <Button onClick={save}>Save</Button>
            </DialogActions>
        </Dialog>
    );
};

const RotateDialog = ({map, onClose, onSave}: {
    map: MultiMapEntry | undefined,
    onClose: () => void,
    onSave: (mapId: string, rotation: number) => void
}): React.ReactElement => {
    const current = map ? normalizedRotation(map) : 0;
    const [rotation, setRotation] = React.useState(current);

    React.useEffect(() => {
        setRotation(current);
    }, [map, current]);

    return (
        <Dialog open={map !== undefined} onClose={onClose} fullWidth maxWidth="sm">
            <DialogTitle>Rotate {map ? savedMapLabel(map) : ""}</DialogTitle>
            <DialogContent>
                <DialogContentText sx={{mb: 2}}>
                    Pick the orientation that matches how you picture this floor. Home, previews and the editor use it.
                </DialogContentText>
                {map && (
                    <Box role="radiogroup" aria-label="Rotation" sx={{display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1.5}}>
                        {MAP_ROTATIONS.map(option => {
                            const checked = rotation === option;

                            return (
                                <ButtonBase
                                    key={option}
                                    role="radio"
                                    aria-checked={checked}
                                    aria-label={option === current ? `${option} degrees, current` : `${option} degrees`}
                                    onClick={() => setRotation(option)}
                                    sx={{
                                        display: "flex", flexDirection: "column", alignItems: "stretch", p: 1,
                                        border: "2px solid", borderColor: checked ? "primary.main" : "divider", borderRadius: 1.5
                                    }}
                                >
                                    <Box sx={{height: {xs: "7rem", sm: "9rem"}, bgcolor: "background.default", borderRadius: 1, overflow: "hidden"}}>
                                        <Box sx={{width: "100%", height: "100%", transform: `rotate(${option - current}deg)`, transition: "transform 150ms ease"}}>
                                            <SavedMapPreview mapId={map.id}/>
                                        </Box>
                                    </Box>
                                    <Typography variant="body2" sx={{pt: 0.5}}>
                                        {option}°{option === current ? " (current)" : ""}
                                    </Typography>
                                </ButtonBase>
                            );
                        })}
                    </Box>
                )}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>Cancel</Button>
                <Button
                    disabled={rotation === current}
                    onClick={() => {
                        if (map) {
                            onSave(map.id, rotation);
                        }
                    }}
                >
                    Rotate
                </Button>
            </DialogActions>
        </Dialog>
    );
};

const MultiMapManagement = (): React.ReactElement => {
    const navigate = useNavigate();
    const {data: robotStatus} = useRobotStatusQuery();
    const {mutate: selectMap, isPending: selectMapPending} = useSelectMapMutation();
    const {mutate: renameMap, isPending: renameMapPending} = useRenameMapMutation();
    const {mutate: deleteMap, isPending: deleteMapPending} = useDeleteMapMutation();
    const {mutate: rotateMap, isPending: rotateMapPending} = useRotateMapMutation();
    const [polling, setPolling] = React.useState(false);
    const {
        data: multiMapState,
        isPending: multiMapStatePending,
        isError: multiMapStateError,
        refetch: refetchMultiMapState
    } = useMultiMapQuery(true, polling ? 1000 : false);
    const [mapToRename, setMapToRename] = React.useState<MultiMapEntry>();
    const [mapToRotate, setMapToRotate] = React.useState<MultiMapEntry>();
    const [mapToDelete, setMapToDelete] = React.useState<MultiMapEntry>();
    const selectedMapLoading = multiMapState?.maps.some(map => map.selected && !map.current) === true;
    const switchingAllowed = robotStatus?.value === "docked" || robotStatus?.value === "idle";
    const mapMutationPending = selectMapPending || renameMapPending || deleteMapPending || rotateMapPending;

    React.useEffect(() => {
        setPolling(selectedMapLoading);
    }, [selectedMapLoading]);

    if (multiMapStatePending) {
        return (
            <PaperContainer>
                <CircularProgress/>
            </PaperContainer>
        );
    }

    if (multiMapStateError || !multiMapState) {
        return (
            <PaperContainer>
                <Typography color="error" paragraph>Could not load the saved maps.</Typography>
                <Button variant="outlined" onClick={() => void refetchMultiMapState()}>Retry</Button>
            </PaperContainer>
        );
    }

    return (
        <PaperContainer>
            <Typography variant="h5" component="h1" gutterBottom>
                Saved maps
            </Typography>
            <Typography color="textSecondary" paragraph>
                The robot keeps one map per floor. Open a floor to rename its rooms, set their cleaning order and settings, or hide them.
            </Typography>
            {robotStatus && !switchingAllowed && (
                <Alert severity="info" sx={{mb: 2}}>
                    Loading, renaming, rotating and deleting floors are available while the robot is docked or idle.
                </Alert>
            )}
            {multiMapState.maps.length === 0 && (
                <Typography color="textSecondary">The robot has no saved maps yet. A full cleanup that ends at the dock creates one.</Typography>
            )}
            <Box
                sx={{
                    display: "grid",
                    gridTemplateColumns: {xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))", lg: "repeat(3, minmax(0, 1fr))"},
                    gap: 2
                }}
            >
                {multiMapState.maps.map(map => (
                    <SavedMapCard
                        key={map.id}
                        map={map}
                        switchingAllowed={switchingAllowed}
                        mutationPending={mapMutationPending}
                        onLoadAndEdit={target => {
                            selectMap(target.id);
                            navigate(editRoute(target.id));
                        }}
                        onRename={setMapToRename}
                        onRotate={setMapToRotate}
                        onDelete={setMapToDelete}
                    />
                ))}
            </Box>
            <RenameDialog
                map={mapToRename}
                onClose={() => setMapToRename(undefined)}
                onSave={(mapId, name) => {
                    renameMap({mapId: mapId, name: name});
                    setMapToRename(undefined);
                }}
            />
            <RotateDialog
                map={mapToRotate}
                onClose={() => setMapToRotate(undefined)}
                onSave={(mapId, rotation) => {
                    rotateMap({mapId: mapId, rotation: rotation});
                    setMapToRotate(undefined);
                }}
            />
            <ConfirmationDialog
                title={mapToDelete ? `Delete ${savedMapLabel(mapToDelete)}?` : "Delete map?"}
                text="The robot permanently deletes this saved map, including its rooms and their settings."
                open={mapToDelete !== undefined}
                onClose={() => setMapToDelete(undefined)}
                onAccept={() => {
                    if (mapToDelete) {
                        deleteMap(mapToDelete.id);
                    }
                }}
            />
        </PaperContainer>
    );
};

export default MultiMapManagement;
