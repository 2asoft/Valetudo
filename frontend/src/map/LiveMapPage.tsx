import {Box, Button, CircularProgress, styled, Typography, useTheme} from "@mui/material";
import {Capability, prefetchObstacleImagesProperties, useMapSegmentationPropertiesQuery, useRobotMapQuery} from "../api";
import LiveMap from "./LiveMap";
import {useCapabilitiesSupported} from "../CapabilitiesProvider";
import React from "react";
import {useQueryClient} from "@tanstack/react-query";
import {SavedMapSwitcher, useSavedMapSwitching} from "./SavedMapSwitcher";


const Container = styled(Box)({
    flex: "1",
    height: "100%",
    display: "flex",
    flexFlow: "column",
    justifyContent: "center",
    alignItems: "center",
});

const LiveMapPage = (props: Record<string, never> ): React.ReactElement => {
    const queryClient = useQueryClient();
    const {
        data: mapData,
        isPending: mapIsPending,
        isError: mapLoadError,
        refetch: refetchMap
    } = useRobotMapQuery();

    const [
        goToLocationCapabilitySupported,
        mapSegmentationCapabilitySupported,
        zoneCleaningCapabilitySupported,

        obstacleImagesSupported,

        multiMapControlSupported,
    ] = useCapabilitiesSupported(
        Capability.GoToLocation,
        Capability.MapSegmentation,
        Capability.ZoneCleaning,

        Capability.ObstacleImages,

        Capability.MultiMapControl
    );
    const shownSavedMapId = multiMapControlSupported ? mapData?.metaData.dreameRismMapId?.toString() : undefined;
    const savedMapSwitching = useSavedMapSwitching(multiMapControlSupported, mapData?.metaData);
    const refetchSavedMaps = savedMapSwitching?.refetch;
    const previouslyShownSavedMapId = React.useRef(shownSavedMapId);

    React.useEffect(() => {
        if (previouslyShownSavedMapId.current !== shownSavedMapId) {
            previouslyShownSavedMapId.current = shownSavedMapId;
            refetchSavedMaps?.();
        }
    }, [refetchSavedMaps, shownSavedMapId]);

    // If the capability is supported, we prefetch the properties now, so that the image size
    // is already available once the user opens a dialog
    // => This prevents the content from jumping around
    if (obstacleImagesSupported) {
        prefetchObstacleImagesProperties(queryClient).catch(err => {
            // eslint-disable-next-line no-console
            console.error("Prefetching obstacle image properties failed", err);
        });
    }

    const {
        data: mapSegmentationProperties,
        isPending: mapSegmentationPropertiesPending
    } = useMapSegmentationPropertiesQuery(mapSegmentationCapabilitySupported);

    const theme = useTheme();

    if (mapLoadError) {
        return (
            <Container>
                <Typography color="error">Error loading map data</Typography>
                <Box m={1}/>
                <Button color="primary" variant="contained" onClick={() => {
                    return refetchMap();
                }}>
                    Retry
                </Button>
            </Container>
        );
    }

    if (
        (!mapData && mapIsPending) ||
        (mapSegmentationCapabilitySupported && !mapSegmentationProperties && mapSegmentationPropertiesPending)
    ) {
        return (
            <Container>
                <CircularProgress/>
            </Container>
        );
    }

    if (!mapData) {
        return (
            <Container>
                <Typography align="center">No map data</Typography>;
            </Container>
        );
    }

    const liveMap = <LiveMap
        // Segment selections, zones and go-to targets are only valid on the floor they were drawn on
        key={shownSavedMapId ?? savedMapSwitching?.displayedMapId}
        rawMap={mapData}
        paletteMode={theme.palette.mode}
        trackSegmentSelectionOrder={mapSegmentationProperties ? mapSegmentationProperties.customOrderSupport : false}

        supportedCapabilities={{
            [Capability.MapSegmentation]: mapSegmentationCapabilitySupported,
            [Capability.ZoneCleaning]: zoneCleaningCapabilitySupported,
            [Capability.GoToLocation]: goToLocationCapabilitySupported
        }}
    />;

    if (!multiMapControlSupported) {
        return liveMap;
    }

    return (
        <Box sx={{position: "relative", height: "100%", width: "100%"}}>
            {
                // The loaded map belongs to the previous floor until the firmware catches up
                savedMapSwitching?.awaitedMapId !== undefined ?
                    <Container>
                        {savedMapSwitching.confirmationDelayed ? <>
                            <Typography role="status">Waiting for the robot to confirm the floor.</Typography>
                            <Button onClick={() => {
                                savedMapSwitching.retryConfirmation();
                                void refetchMap();
                            }}>Retry</Button>
                        </> : <CircularProgress aria-label="Loading map"/>}
                    </Container> :
                    liveMap
            }
            {savedMapSwitching && <SavedMapSwitcher switching={savedMapSwitching}/>}
        </Box>
    );
};

export default LiveMapPage;
