import React from "react";
import {Box, CircularProgress, Typography, useTheme} from "@mui/material";
import {RawMapData, useMultiMapPreviewQuery} from "../api";
import {MapLayerManager} from "./MapLayerManager";

const SavedMapPreview = ({mapId}: {mapId: string}): React.ReactElement => {
    const theme = useTheme();
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
    const mapLayerManager = React.useMemo(() => new MapLayerManager(), []);
    const {data: preview, isPending, isError} = useMultiMapPreviewQuery(mapId);

    React.useEffect(() => {
        return () => mapLayerManager.dispose();
    }, [mapLayerManager]);

    React.useEffect(() => {
        let cancelled = false;
        const canvas = canvasRef.current;

        if (!canvas || !preview) {
            return;
        }

        const render = async (map: RawMapData) => {
            const ctx = canvas.getContext("2d");

            if (!ctx) {
                return;
            }

            await mapLayerManager.draw(map, theme.palette.mode);

            if (cancelled) {
                return;
            }

            const source = mapLayerManager.getCanvas();

            canvas.width = canvas.clientWidth * window.devicePixelRatio;
            canvas.height = canvas.clientHeight * window.devicePixelRatio;

            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.imageSmoothingEnabled = false;

            if (map.layers.length === 0) {
                return;
            }

            const padding = 16 * window.devicePixelRatio;
            const {left, top, width, height} = mapLayerManager.getRenderedBounds();
            const scale = Math.min(
                (canvas.width - padding * 2) / width,
                (canvas.height - padding * 2) / height
            );
            const targetWidth = width * scale;
            const targetHeight = height * scale;
            const targetX = (canvas.width - targetWidth) / 2;
            const targetY = (canvas.height - targetHeight) / 2;

            ctx.drawImage(
                source,
                left,
                top,
                width,
                height,
                targetX,
                targetY,
                targetWidth,
                targetHeight
            );
        };

        render(preview).catch(() => undefined);

        return () => {
            cancelled = true;
        };
    }, [mapLayerManager, preview, theme.palette.mode]);

    if (isPending) {
        return (
            <Box sx={{display: "flex", alignItems: "center", justifyContent: "center", height: "100%"}}>
                <CircularProgress size={24}/>
            </Box>
        );
    }

    if (isError || !preview) {
        return (
            <Box sx={{display: "flex", alignItems: "center", justifyContent: "center", height: "100%", px: 2, textAlign: "center"}}>
                <Typography variant="body2" color="textSecondary">Preview unavailable</Typography>
            </Box>
        );
    }

    return <canvas ref={canvasRef} style={{width: "100%", height: "100%", display: "block"}}/>;
};

export default SavedMapPreview;
