import React from "react";
import {Box, Paper, Slider, Typography} from "@mui/material";
import {Repeat} from "@mui/icons-material";
import {Capability} from "../../api";
import {getPresetIconOrLabel, presetFriendlyNames} from "../../presetUtils";
import {RoomPreferences} from "./rooms";

type PreferenceKey = keyof RoomPreferences;

type RoomSettingDefinition = Readonly<{
    key: PreferenceKey,
    label: string,
    values: ReadonlyArray<number>,
    valueLabels: Readonly<Record<number, string>>,
    mark: (value: number) => React.ReactNode
}>;

const SUCTION_PRESETS: Readonly<Record<number, "off" | "min" | "medium" | "high" | "max">> = {
    0: "off",
    1: "min",
    2: "medium",
    3: "high",
    4: "max"
};

const WATER_PRESETS: Readonly<Record<number, "min" | "low" | "medium" | "high" | "max">> = {
    1: "min",
    2: "low",
    3: "medium",
    5: "high",
    10: "max"
};

const ROOM_SETTINGS: ReadonlyArray<RoomSettingDefinition> = [
    {
        key: "suctionLevel",
        label: "Fan speed",
        values: [0, 1, 2, 3, 4],
        valueLabels: {
            0: presetFriendlyNames.off,
            1: presetFriendlyNames.min,
            2: presetFriendlyNames.medium,
            3: presetFriendlyNames.high,
            4: presetFriendlyNames.max
        },
        mark: value => getPresetIconOrLabel(Capability.FanSpeedControl, SUCTION_PRESETS[value], {height: "18px", width: "auto"})
    },
    {
        key: "waterVolume",
        label: "Water",
        values: [1, 2, 3, 5, 10],
        valueLabels: {
            1: presetFriendlyNames.min,
            2: presetFriendlyNames.low,
            3: presetFriendlyNames.medium,
            5: presetFriendlyNames.high,
            10: presetFriendlyNames.max
        },
        mark: value => getPresetIconOrLabel(Capability.WaterUsageControl, WATER_PRESETS[value], {height: "18px", width: "auto"})
    },
    {
        key: "cleaningTimes",
        label: "Passes",
        values: [1, 2, 3],
        valueLabels: {
            1: "1 pass",
            2: "2 passes",
            3: "3 passes"
        },
        mark: value => <Box sx={{display: "flex", alignItems: "center", gap: 0.25}}><Repeat fontSize="small"/>{value}</Box>
    }
];

// A short line such as "Fan High, Water Medium, 2 passes" for room lists.
export const summarizeRoomSettings = (preferences: RoomPreferences | undefined): string | undefined => {
    if (preferences === undefined) {
        return undefined;
    }

    const parts = ROOM_SETTINGS.flatMap(setting => {
        const value = preferences[setting.key];

        if (value === undefined) {
            return [];
        }

        const valueLabel = setting.valueLabels[value] ?? String(value);

        return [setting.key === "cleaningTimes" ? valueLabel : `${setting.label.split(" ")[0]} ${valueLabel}`];
    });

    return parts.length > 0 ? parts.join(", ") : undefined;
};

// Shows a room's cleaning settings. The caller sends a change and keeps it shown until the robot reports it.
export const RoomSettings = ({roomId, roomLabel, preferences, disabled, onPreferenceChange}: {
    roomId: string,
    roomLabel: string,
    preferences: RoomPreferences,
    disabled: boolean,
    onPreferenceChange(roomId: string, key: PreferenceKey, value: number): void
}): React.ReactElement => {
    return (
        <Box sx={{display: "grid", gap: 1}}>
            {ROOM_SETTINGS.map(setting => (
                <RoomSetting
                    key={setting.key}
                    setting={setting}
                    roomId={roomId}
                    roomLabel={roomLabel}
                    value={preferences[setting.key]}
                    disabled={disabled}
                    onPreferenceChange={onPreferenceChange}
                />
            ))}
        </Box>
    );
};

const RoomSetting = ({setting, roomId, roomLabel, value, disabled, onPreferenceChange}: {
    setting: RoomSettingDefinition,
    roomId: string,
    roomLabel: string,
    value: number | undefined,
    disabled: boolean,
    onPreferenceChange(roomId: string, key: PreferenceKey, value: number): void
}): React.ReactElement | null => {
    const labelId = React.useId();
    const [dragValue, setDragValue] = React.useState<number>();

    if (value === undefined) {
        return null;
    }

    // The firmware can report a value outside the presets, which stays selectable.
    const values = setting.values.includes(value) ? setting.values : [value, ...setting.values].sort((a, b) => a - b);
    const displayed = disabled ? value : dragValue ?? value;

    return (
        <Paper variant="outlined" sx={{px: 1.5, pt: 1, pb: 0.5}}>
            <Box sx={{display: "flex", alignItems: "center", gap: 1}}>
                <Typography id={labelId} variant="subtitle2" sx={{flex: 1}}>{setting.label}</Typography>
                <Typography variant="body2" color="textSecondary">
                    {setting.valueLabels[displayed] ?? displayed}
                </Typography>
            </Box>
            <Box sx={{px: 1.5}}>
                <Slider
                    size="small"
                    step={null}
                    value={values.indexOf(displayed)}
                    min={0}
                    max={values.length - 1}
                    disabled={disabled}
                    valueLabelDisplay="off"
                    aria-labelledby={labelId}
                    getAriaValueText={index => `${setting.label} for ${roomLabel}: ${setting.valueLabels[values[index]] ?? values[index]}`}
                    marks={values.map((option, index) => ({
                        value: index,
                        label: setting.mark(option)
                    }))}
                    onBlur={() => setDragValue(undefined)}
                    onPointerCancel={() => setDragValue(undefined)}
                    onChange={(_, index) => setDragValue(values[Array.isArray(index) ? index[0] : index])}
                    onChangeCommitted={(_, newValue) => {
                        setDragValue(undefined);
                        const index = Array.isArray(newValue) ? newValue[0] : newValue;
                        const nextValue = values[index];

                        if (!disabled && nextValue !== undefined && nextValue !== value) {
                            onPreferenceChange(roomId, setting.key, nextValue);
                        }
                    }}
                    sx={{mb: 2.5}}
                />
            </Box>
        </Paper>
    );
};
