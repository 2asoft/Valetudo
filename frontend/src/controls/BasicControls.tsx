import {useCleanupSettings} from "./CleanupSettings";
import {
    Box,
    Button,
    ButtonGroup,
    DialogContentText,
    Grid2,
    Menu,
    MenuItem,
    Paper,
    Skeleton,
    Typography,
} from "@mui/material";
import {
    BasicControlCommand,
    StatusState,
    useBasicControlMutation,
    useRobotStatusQuery,
} from "../api";
import {
    ArrowDropDown as ArrowDropDownIcon,
    Home as HomeIcon,
    Pause as PauseIcon,
    PlayArrow as StartIcon,
    Stop as StopIcon,
    SvgIconComponent,
} from "@mui/icons-material";
import React from "react";
import ConfirmationDialog from "../components/ConfirmationDialog";
import {usePendingMapAction} from "../map/BaseMap";

const StartStates: StatusState["value"][] = ["idle", "docked", "paused", "error"];
const PauseStates: StatusState["value"][] = ["cleaning", "returning", "moving"];

interface CommandButton {
    command: BasicControlCommand;
    enabled: boolean;
    label: string;
    Icon: SvgIconComponent;
}

const BasicControls = (): React.ReactElement => {
    const [startConfirmationDialogOpen, setStartConfirmationDialogOpen] = React.useState(false);
    const [modeMenuAnchor, setModeMenuAnchor] = React.useState<HTMLButtonElement | null>(null);
    const settings = useCleanupSettings();
    const { data: status, isPending: statusPending } = useRobotStatusQuery();
    const {
        mutate: executeBasicControlCommand,
        mutateAsync: executeBasicControlCommandAsync,
        isPending: basicControlIsExecuting
    } = useBasicControlMutation();
    const {hasPendingMapAction} = usePendingMapAction();
    const isPending = basicControlIsExecuting || settings.starting;
    const startFullCleanup = () => settings.start(() => executeBasicControlCommandAsync("start"));

    const sendCommand = (command: BasicControlCommand) => {
        if (command === "start" && status?.flag === "resumable") {
            executeBasicControlCommand(command);
        } else if (command === "start" && hasPendingMapAction) {
            setStartConfirmationDialogOpen(true);
        } else if (command === "start") {
            startFullCleanup();
        } else {
            executeBasicControlCommand(command);
        }
    };

    if (statusPending) {
        return (
            <Grid2>
                <Paper>
                    <Box p={1}>
                        <Skeleton height="4rem" />
                    </Box>
                </Paper>
            </Grid2>
        );
    }

    if (status === undefined) {
        return (
            <Grid2>
                <Paper>
                    <Box p={1}>
                        <Typography color="error">Error loading basic controls</Typography>
                    </Box>
                </Paper>
            </Grid2>
        );
    }

    const { flag, value: state } = status;

    const startButton: CommandButton = {
        command: "start",
        enabled: StartStates.includes(state),
        label: flag === "resumable" ? "Resume" : "Start",
        Icon: StartIcon,
    };
    const modeMenuOpen = modeMenuAnchor !== null;
    const modeLabel = settings.roomSettings === true ?
        "Room-specific settings" : "Common settings";

    const buttons: CommandButton[] = [
        {
            command: "pause",
            enabled: PauseStates.includes(state),
            Icon: PauseIcon,
            label: "Pause",
        },
        {
            command: "stop",
            enabled: flag === "resumable" || (state !== "idle" && state !== "docked"),
            Icon: StopIcon,
            label: "Stop",
        },
        {
            command: "home",
            enabled: state === "idle" || state === "error" || state === "paused",
            Icon: HomeIcon,
            label: "Dock",
        },
    ];

    return (
        <>
            <Grid2>
                <Paper>
                    <Box p={1.5}>
                        <Grid2 container direction="column" spacing={1}>
                            <Grid2>
                                <ButtonGroup
                                    fullWidth
                                    variant="outlined"
                                >
                                    <Button
                                        variant="outlined"
                                        size="medium"
                                        disabled={!startButton.enabled || isPending || (flag !== "resumable" && settings.unavailable)}
                                        onClick={() => {
                                            sendCommand(startButton.command);
                                        }}
                                        color="inherit"
                                        style={{height: "3.5em", borderColor: "inherit"}}
                                        aria-label={settings.supported && settings.roomSettings !== undefined ?
                                            `${startButton.label}: ${modeLabel}` : startButton.label
                                        }
                                    >
                                        <startButton.Icon />
                                    </Button>
                                    {settings.supported && (
                                        <Button
                                            variant="outlined"
                                            size="medium"
                                            disabled={isPending || settings.unavailable}
                                            onClick={(event) => {
                                                setModeMenuAnchor(event.currentTarget);
                                            }}
                                            color="inherit"
                                            style={{height: "3.5em", borderColor: "inherit"}}
                                            aria-label="Select cleanup settings"
                                            aria-haspopup="menu"
                                            aria-expanded={modeMenuOpen ? "true" : undefined}
                                        >
                                            <ArrowDropDownIcon />
                                        </Button>
                                    )}
                                    {buttons.map(({ label, command, enabled, Icon }) => {
                                        return (

                                            <Button
                                                key={command}
                                                variant="outlined"
                                                size="medium"
                                                disabled={!enabled || isPending}
                                                onClick={() => {
                                                    sendCommand(command);
                                                }}
                                                color="inherit"
                                                style={{height: "3.5em", borderColor: "inherit"}}
                                                aria-label={label}
                                            >
                                                <Icon />
                                            </Button>
                                        );
                                    })}
                                </ButtonGroup >
                                {settings.loadError && (
                                    <Typography variant="caption" color="error">
                                        Could not load the cleanup settings. Start will retry.
                                    </Typography>
                                )}
                                {settings.supported &&
                                    settings.roomSettings === true && flag !== "resumable" && (
                                    <Typography variant="caption" color="text.secondary">
                                        If a full cleanup localizes on another saved map, it restarts using that map&apos;s
                                        room-specific settings.
                                    </Typography>
                                )}
                            </Grid2>
                        </Grid2>
                    </Box>
                </Paper>
            </Grid2>

            <Menu
                anchorEl={modeMenuAnchor}
                open={modeMenuOpen}
                onClose={() => {
                    setModeMenuAnchor(null);
                }}
            >
                <MenuItem
                    selected={settings.roomSettings === true}
                    onClick={() => {
                        settings.setRequested(true);
                        setModeMenuAnchor(null);
                    }}
                >
                    Room-specific settings
                </MenuItem>
                <MenuItem
                    selected={settings.roomSettings === false}
                    onClick={() => {
                        settings.setRequested(false);
                        setModeMenuAnchor(null);
                    }}
                >
                    Common settings
                </MenuItem>
            </Menu>

            <ConfirmationDialog
                title="Are you sure you want to start a full cleanup?"
                open={startConfirmationDialogOpen}
                onClose={() => {
                    setStartConfirmationDialogOpen(false);
                }}
                onAccept={() => {
                    startFullCleanup();
                }}>
                <DialogContentText>
                    You currently have a pending MapAction.
                    <br/>
                    <br/>
                    <strong>Hint:</strong>
                    <br/>
                    You might instead be looking for the button on the bottom right of the map.
                </DialogContentText>
            </ConfirmationDialog>
        </>
    );
};

export default BasicControls;
