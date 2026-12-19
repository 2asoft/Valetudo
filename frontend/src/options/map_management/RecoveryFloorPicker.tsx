import React from "react";
import {Box, CircularProgress, Radio, Typography} from "@mui/material";
import {DoNotDisturbOn as StopIcon} from "@mui/icons-material";
import {MultiMapEntry} from "../../api";
import SavedMapPreview from "../../map/SavedMapPreview";
import {savedMapLabel} from "../../map/SavedMapSwitcher";

const NO_FLOOR = "";

const optionSx = (checked: boolean, disabled: boolean) => ({
    border: "2px solid", borderColor: checked ? "primary.main" : "divider", borderRadius: 1.5,
    cursor: disabled ? "default" : "pointer",
    opacity: disabled && !checked ? 0.6 : 1,
    "&:focus-within": {outline: "2px solid", outlineColor: "primary.light", outlineOffset: 2}
});

// Picks the floor Valetudo switches to when full-floor cleaning finds the robot in this
// hidden room. Floors are shown by their previews because people often leave them unnamed.
export const RecoveryFloorPicker = ({roomLabel, floors, value, disabled, saving, onChange}: {
    roomLabel: string,
    floors: ReadonlyArray<MultiMapEntry>,
    value: string | null,
    disabled: boolean,
    saving: boolean,
    onChange: (floorId: string | null) => void
}): React.ReactElement => {
    const name = React.useId();
    const headingId = React.useId();
    const radio = (optionValue: string, label: string) => (
        <Radio
            name={name}
            value={optionValue}
            checked={(value ?? NO_FLOOR) === optionValue}
            disabled={disabled}
            inputProps={{"aria-label": label}}
            onChange={() => onChange(optionValue === NO_FLOOR ? null : optionValue)}
            sx={{p: 0.75}}
        />
    );

    return (
        <Box role="radiogroup" aria-labelledby={headingId} sx={{display: "grid", gap: 1}}>
            <Typography id={headingId} variant="subtitle2" sx={{display: "flex", alignItems: "center", gap: 1}}>
                If the robot finds itself in {roomLabel}
                {saving && <CircularProgress size={14}/>}
            </Typography>
            <Typography variant="body2" color="textSecondary">
                This applies to full-floor cleaning. Valetudo stops the failed run, loads the floor you pick and starts a full clean there.
            </Typography>
            <Box component="label" sx={{...optionSx(value === null, disabled), display: "flex", alignItems: "center", gap: 1.5, p: 1}}>
                <StopIcon color="action"/>
                <Box sx={{flex: 1, minWidth: 0}}>
                    <Typography variant="body1">Stop cleaning</Typography>
                    <Typography variant="body2" color="textSecondary">The robot reports that it cannot reach the room.</Typography>
                </Box>
                {radio(NO_FLOOR, "Stop cleaning")}
            </Box>
            <Box sx={{display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1}}>
                {floors.map(floor => {
                    const label = `Switch to ${savedMapLabel(floor)}`;

                    return (
                        <Box key={floor.id} component="label" sx={{...optionSx(value === floor.id, disabled), display: "flex", flexDirection: "column", p: 0.75}}>
                            <Box sx={{height: 112, bgcolor: "background.default", borderRadius: 1, overflow: "hidden"}}>
                                <SavedMapPreview mapId={floor.id}/>
                            </Box>
                            <Box sx={{display: "flex", alignItems: "center", gap: 0.5, pt: 0.5}}>
                                <Typography variant="body2" sx={{flex: 1, minWidth: 0, overflowWrap: "anywhere", pl: 0.5}}>{label}</Typography>
                                {radio(floor.id, label)}
                            </Box>
                        </Box>
                    );
                })}
            </Box>
        </Box>
    );
};
