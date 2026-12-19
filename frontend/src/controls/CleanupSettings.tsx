import React from "react";
import {useIsMutating, useMutation} from "@tanstack/react-query";
import {useSnackbar} from "notistack";
import {
    Capability,
    capabilityToPresetType,
    fetchStateAttributes,
    PresetSelectionState,
    RobotAttributeClass,
    updatePresetSelection,
    useRobotAttributeQuery,
    useRobotStatusQuery,
    useSegmentPreferencesApplyControlMutation,
    useSegmentPreferencesApplyControlQuery,
} from "../api";
import {useCapabilitiesSupported} from "../CapabilitiesProvider";

const presetCapabilities = [
    Capability.OperationModeControl, Capability.FanSpeedControl, Capability.WaterUsageControl
] as const;

async function applyCommonPresets(
    displayed: PresetSelectionState[] | undefined,
    capabilities: ReadonlyArray<typeof presetCapabilities[number]>
): Promise<void> {
    const targets = capabilities.map(capability => {
        const type = capabilityToPresetType[capability];
        const preset = displayed?.find(attribute => attribute.type === type);
        if (preset === undefined) {
            throw new Error(`The selected ${type} is unavailable.`);
        }
        return {capability: capability, preset: preset};
    });
    const readPresets = async () => (await fetchStateAttributes()).filter(
        (attribute): attribute is PresetSelectionState => attribute.__class === RobotAttributeClass.PresetSelectionState
    );
    const matches = (actual: PresetSelectionState[], target: PresetSelectionState) =>
        actual.some(p => p.type === target.type && p.value === target.value && p.customValue === target.customValue);
    const current = await readPresets();
    const changed = targets.filter(({preset}) => !matches(current, preset));
    if (!changed.length) {
        return;
    }
    for (const {capability, preset} of changed) {
        await updatePresetSelection(capability, preset.value);
    }
    const verified = await readPresets();
    if (!targets.every(({preset}) => matches(verified, preset))) {
        throw new Error("The robot did not confirm the selected mode, fan and water settings.");
    }
}

function useHomeCleanupSettings() {
    const [supported, ...presetSupported] = useCapabilitiesSupported(Capability.SegmentPreferencesApplyControl, ...presetCapabilities);
    const [requested, setRequested] = React.useState<boolean>();
    const [draft, setDraft] = React.useState<Partial<Record<PresetSelectionState["type"], PresetSelectionState["value"]>>>({});
    const {data: status} = useRobotStatusQuery();
    const toggle = useSegmentPreferencesApplyControlQuery(supported);
    const {mutateAsync: setEnabled} = useSegmentPreferencesApplyControlMutation();
    const {data: displayed} = useRobotAttributeQuery(RobotAttributeClass.PresetSelectionState);
    const {enqueueSnackbar} = useSnackbar();
    const presetsPending = useIsMutating({mutationKey: ["select-preset"]}) > 0;
    const roomSettings = requested ?? toggle.data?.enabled;

    const choosingCommon = supported && requested === false && toggle.data?.enabled === true &&
        (status?.value === "idle" || status?.value === "docked" || status?.value === "paused" || status?.value === "returning" || status?.value === "error");
    React.useEffect(() => {
        if (!choosingCommon) {
            setDraft({});
        }
    }, [choosingCommon]);
    const presets = displayed?.map(preset => {
        const value = choosingCommon ? draft[preset.type] : undefined;
        return value === undefined ? preset : {...preset, value: value, customValue: undefined};
    });

    const start = useMutation({
        mutationFn: async (send: () => Promise<unknown>) => {
            if (supported) {
                try {
                    if (presetsPending) {
                        throw new Error("Wait for the robot to confirm the selected presets.");
                    }
                    const actual = (await toggle.refetch({throwOnError: true})).data;
                    if (!actual) {
                        throw new Error("The cleanup settings are unavailable.");
                    }
                    const enabled = requested ?? actual.enabled;
                    if (enabled !== actual.enabled && (await setEnabled(enabled)).enabled !== enabled) {
                        throw new Error("The robot did not apply the selected cleanup settings.");
                    }

                    if (!enabled && actual.enabled) {
                        await applyCommonPresets(presets, presetCapabilities.filter((_, i) => presetSupported[i]));
                    }
                } catch (error) {
                    enqueueSnackbar(`Could not start cleaning: ${error}`, {variant: "error"});
                    throw error;
                }
            }
            await send();
            setRequested(undefined);
        }
    });
    return {
        supported: supported,
        roomSettings: roomSettings,
        setRequested: setRequested,
        presets: presets,
        rememberPreset: function(type: PresetSelectionState["type"], value: PresetSelectionState["value"]) {
            if (choosingCommon) {
                setDraft(previous => ({...previous, [type]: value}));
            }
        },
        start: start.mutate,
        starting: start.isPending,
        unavailable: supported && (toggle.isPending || presetsPending),
        loadError: supported && toggle.isError
    };
}

const CleanupSettings = React.createContext<ReturnType<typeof useHomeCleanupSettings> | undefined>(undefined);

export function CleanupSettingsProvider({children}: {children: React.ReactNode}): React.ReactElement {
    return <CleanupSettings.Provider value={useHomeCleanupSettings()}>{children}</CleanupSettings.Provider>;
}

export function useCleanupSettings(): ReturnType<typeof useHomeCleanupSettings> {
    const settings = React.useContext(CleanupSettings);
    if (!settings) {
        throw new Error("Home cleanup settings are unavailable.");
    }
    return settings;
}
