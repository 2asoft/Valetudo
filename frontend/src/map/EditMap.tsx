import BaseMap, {MapContainer, MapProps, MapState} from "./BaseMap";
import {Capability, RawMapEntityType, RawMapLayerMaterial, StatusState} from "../api";
import {ActionsContainer} from "./Styled";
import SegmentLabelMapStructure from "./structures/map_structures/SegmentLabelMapStructure";
import SegmentActions from "./actions/edit_map_actions/SegmentActions";
import CuttingLineClientStructure from "./structures/client_structures/CuttingLineClientStructure";
import VirtualWallClientStructure from "./structures/client_structures/VirtualWallClientStructure";
import VirtualRestrictionActions from "./actions/edit_map_actions/VirtualRestrictionActions";
import NoGoAreaClientStructure from "./structures/client_structures/NoGoAreaClientStructure";
import NoMopAreaClientStructure from "./structures/client_structures/NoMopAreaClientStructure";
import HelpDialog from "../components/HelpDialog";
import HelpAction from "./actions/edit_map_actions/HelpAction";
import {ProviderContext} from "notistack";
import React from "react";
import {PathDrawer} from "./PathDrawer";
import ThresholdClientStructure from "./structures/client_structures/ThresholdClientStructure";
import MapAnnotationActions from "./actions/edit_map_actions/MapAnnotationActions";
import CurtainClientStructure from "./structures/client_structures/CurtainClientStructure";
import RampClientStructure from "./structures/client_structures/RampClientStructure";

export type mode = "segments" | "virtual_restrictions" | "annotations";

interface EditMapProps extends MapProps {
    supportedCapabilities: {
        [Capability.CombinedVirtualRestrictions]: boolean,

        [Capability.MapSegmentEdit]: boolean,
        [Capability.MapSegmentRename]: boolean
        [Capability.MapSegmentMaterialControl]: boolean

        [Capability.MapAnnotations]: boolean
    }
    mode: mode,
    helpText: string,
    robotStatus: StatusState,
    enqueueSnackbar: ProviderContext["enqueueSnackbar"],
    targetMapId?: string,
    hiddenSegmentIds?: ReadonlyArray<string>,
    onSegmentSelectionChange?: (segmentIds: ReadonlyArray<string>) => void,
    onCuttingLineChange?: (present: boolean) => void
}

interface EditMapState extends MapState {
    segmentNames: Record<string, string>,
    segmentMaterials: Record<string, RawMapLayerMaterial>,
    cuttingLine: CuttingLineClientStructure | undefined,

    virtualWalls: Array<VirtualWallClientStructure>,
    noGoAreas: Array<NoGoAreaClientStructure>,
    noMopAreas: Array<NoMopAreaClientStructure>,

    thresholds: Array<ThresholdClientStructure>,
    curtains: Array<CurtainClientStructure>,
    ramps: Array<RampClientStructure>,

    helpDialogOpen: boolean
}

class EditMap extends BaseMap<EditMapProps, EditMapState> {
    protected pendingVirtualRestrictionsStructuresUpdate = false;
    protected pendingMapAnnotationsStructuresUpdate = false;

    constructor(props: EditMapProps) {
        super(props);

        this.state = {
            selectedSegmentIds: [],
            dialogOpen: false,
            dialogTitle: "Hello World",
            dialogBody: "This should never be visible",

            segmentNames: {},
            segmentMaterials: {},
            cuttingLine: undefined,

            virtualWalls: [],
            noGoAreas: [],
            noMopAreas: [],

            thresholds: [],
            curtains: [],
            ramps: [],

            helpDialogOpen: false
        };

        this.mapLayerManager.setDimmedSegmentIds([...(props.hiddenSegmentIds ?? [])]);
        this.updateVirtualRestrictionClientStructures(props.mode !== "virtual_restrictions");
        this.updateMapAnnotationsClientStructures(props.mode !== "annotations");
    }

    protected async updateDrawableComponents(): Promise<void> {
        await new Promise<void>((resolve) => {
            this.drawableComponentsMutex.take(() => {
                resolve();
            });
        });


        this.drawableComponents = [];

        await this.mapLayerManager.draw(this.props.rawMap, this.props.paletteMode);
        this.drawableComponents.push(this.mapLayerManager.getCanvas());

        this.updateStructures(this.props.mode);

        if (this.props.mode === "virtual_restrictions") {
            const pathsImage = await PathDrawer.drawPaths( {
                pathMapEntities: this.props.rawMap.entities.filter(e => {
                    return e.type === RawMapEntityType.Path;
                }),
                mapWidth: this.props.rawMap.size.x,
                mapHeight: this.props.rawMap.size.y,
                pixelSize: this.props.rawMap.pixelSize,
                paletteMode: this.props.paletteMode,
                opacity: 0.5
            });

            this.drawableComponents.push(pathsImage);
        }

        this.updateState();

        this.drawableComponentsMutex.leave();
    }

    private updateStructures(mode: mode) : void {
        this.structureManager.updateMapStructuresFromMapData({
            metaData: this.props.rawMap.metaData,
            size: this.props.rawMap.size,
            pixelSize: this.props.rawMap.pixelSize,
            layers: this.props.rawMap.layers,
            entities: this.props.rawMap.entities.filter(e => {
                switch (e.type) {
                    case RawMapEntityType.ChargerLocation:
                    case RawMapEntityType.Carpet:
                        return true;
                    default:
                        return false;
                }
            })
        });

        this.markHiddenSegments();

        if (mode === "virtual_restrictions") {
            // remove all segment labels
            this.structureManager.getMapStructures().forEach(s => {
                if (s.type === SegmentLabelMapStructure.TYPE) {
                    this.structureManager.removeMapStructure(s);
                }
            });
        }
    }


    protected updateState() : void {
        this.keepSingleRoomSelection();
        super.updateState();

        const segmentNames = {} as Record<string, string>;
        const segmentMaterials = {} as Record<string, RawMapLayerMaterial>;
        this.structureManager.getMapStructures().forEach(s => {
            if (s.type === SegmentLabelMapStructure.TYPE) {
                const label = s as SegmentLabelMapStructure;

                segmentNames[label.id] = label.name ?? label.id;
                segmentMaterials[label.id] = label.material ?? RawMapLayerMaterial.Generic;
            }
        });


        this.setState({
            segmentNames: segmentNames,
            segmentMaterials: segmentMaterials,
            cuttingLine: this.structureManager.getClientStructures().find(s => {
                if (s.type === CuttingLineClientStructure.TYPE) {
                    return true;
                }
            }) as CuttingLineClientStructure,

            virtualWalls: this.structureManager.getClientStructures().filter(s => {
                if (s.type === VirtualWallClientStructure.TYPE) {
                    return true;
                }
            }) as Array<VirtualWallClientStructure>,
            noGoAreas: this.structureManager.getClientStructures().filter(s => {
                if (s.type === NoGoAreaClientStructure.TYPE) {
                    return true;
                }
            }) as Array<NoGoAreaClientStructure>,
            noMopAreas: this.structureManager.getClientStructures().filter(s => {
                if (s.type === NoMopAreaClientStructure.TYPE) {
                    return true;
                }
            }) as Array<NoMopAreaClientStructure>,

            thresholds: this.structureManager.getClientStructures().filter(s => {
                if (s.type === ThresholdClientStructure.TYPE) {
                    return true;
                }
            }) as Array<ThresholdClientStructure>,

            curtains: this.structureManager.getClientStructures().filter(s => {
                if (s.type === CurtainClientStructure.TYPE) {
                    return true;
                }
            }) as Array<CurtainClientStructure>,

            ramps: this.structureManager.getClientStructures().filter(s => {
                if (s.type === RampClientStructure.TYPE) {
                    return true;
                }
            }) as Array<RampClientStructure>,
        });
    }

    private updateVirtualRestrictionClientStructures(remove: boolean) : void {
        if (remove) {
            this.structureManager.getClientStructures().forEach(s => {
                switch (s.type) {
                    case VirtualWallClientStructure.TYPE:
                    case NoGoAreaClientStructure.TYPE:
                    case NoMopAreaClientStructure.TYPE:
                        this.structureManager.removeClientStructure(s);
                }
            });
        } else {
            this.props.rawMap.entities.forEach(e => {
                switch (e.type) {
                    case RawMapEntityType.VirtualWall: {
                        const p0 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[0], y: e.points[1]});
                        const p1 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[2], y: e.points[3]});

                        this.structureManager.addClientStructure(new VirtualWallClientStructure(
                            p0.x, p0.y,
                            p1.x, p1.y,
                            false
                        ));
                        break;
                    }
                    case RawMapEntityType.NoGoArea: {
                        const p0 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[0], y: e.points[1]});
                        const p1 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[2], y: e.points[3]});
                        const p2 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[4], y: e.points[5]});
                        const p3 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[6], y: e.points[7]});


                        this.structureManager.addClientStructure(new NoGoAreaClientStructure(
                            p0.x, p0.y,
                            p1.x, p1.y,
                            p2.x, p2.y,
                            p3.x, p3.y,
                            false
                        ));
                        break;
                    }
                    case RawMapEntityType.NoMopArea: {
                        const p0 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[0], y: e.points[1]});
                        const p1 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[2], y: e.points[3]});
                        const p2 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[4], y: e.points[5]});
                        const p3 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[6], y: e.points[7]});


                        this.structureManager.addClientStructure(new NoMopAreaClientStructure(
                            p0.x, p0.y,
                            p1.x, p1.y,
                            p2.x, p2.y,
                            p3.x, p3.y,
                            false
                        ));
                        break;
                    }

                }
            });
        }
    }

    private updateMapAnnotationsClientStructures(remove: boolean) : void {
        if (remove) {
            this.structureManager.getClientStructures().forEach(s => {
                switch (s.type) {
                    case ThresholdClientStructure.TYPE:
                        this.structureManager.removeClientStructure(s);
                        break;
                    case CurtainClientStructure.TYPE:
                        this.structureManager.removeClientStructure(s);
                        break;
                    case RampClientStructure.TYPE:
                        this.structureManager.removeClientStructure(s);
                        break;
                }
            });
        } else {
            this.props.rawMap.entities.forEach(e => {
                switch (e.type) {
                    case RawMapEntityType.Threshold: {
                        const p0 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[0], y: e.points[1]});
                        const p1 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[2], y: e.points[3]});

                        this.structureManager.addClientStructure(new ThresholdClientStructure(
                            p0.x, p0.y,
                            p1.x, p1.y,
                            false
                        ));
                        break;
                    }
                    case RawMapEntityType.Curtain: {
                        const p0 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[0], y: e.points[1]});
                        const p1 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[2], y: e.points[3]});

                        this.structureManager.addClientStructure(new CurtainClientStructure(
                            p0.x, p0.y,
                            p1.x, p1.y,
                            false
                        ));
                        break;
                    }
                    case RawMapEntityType.Ramp: {
                        const p0 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[0], y: e.points[1]});
                        const p1 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[2], y: e.points[3]});
                        const p2 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[4], y: e.points[5]});
                        const p3 = this.structureManager.convertCMCoordinatesToPixelSpace({x: e.points[6], y: e.points[7]});

                        this.structureManager.addClientStructure(new RampClientStructure(
                            p0.x, p0.y,
                            p1.x, p1.y,
                            p2.x, p2.y,
                            p3.x, p3.y,
                            false
                        ));
                        break;
                    }
                }
            });
        }
    }

    private segmentLabels(): Array<SegmentLabelMapStructure> {
        return this.structureManager.getMapStructures().filter((s): s is SegmentLabelMapStructure => s instanceof SegmentLabelMapStructure);
    }

    private markHiddenSegments(): void {
        const hidden = this.props.hiddenSegmentIds ?? [];

        this.segmentLabels().forEach(label => {
            label.hidden = this.props.hiddenSegmentIds?.includes(label.id);
        });
        this.mapLayerManager.setDimmedSegmentIds([...hidden]);
    }

    // Selecting rooms only to look at them: joining needs a docked robot with segment editing.
    private inspectsSingleRoom(props: Readonly<EditMapProps> = this.props): boolean {
        return props.targetMapId !== undefined &&
            props.mode === "segments" &&
            !(props.robotStatus.value === "docked" && props.supportedCapabilities[Capability.MapSegmentEdit]);
    }

    // While inspecting, the newest selection replaces the others.
    private keepSingleRoomSelection(): void {
        if (!this.inspectsSingleRoom()) {
            return;
        }

        const selected = this.segmentLabels().filter(label => label.selected);
        if (selected.length > 1) {
            const previous = this.state.selectedSegmentIds;
            const newest = selected.find(label => !previous.includes(label.id)) ??
                selected.find(label => label.id === previous[previous.length - 1]) ??
                selected[selected.length - 1];

            selected.forEach(label => {
                label.selected = label === newest;
            });
        }
    }

    private removeCuttingLine(): void {
        this.structureManager.getClientStructures().forEach(s => {
            if (s.type === CuttingLineClientStructure.TYPE) {
                this.structureManager.removeClientStructure(s);
            }
        });
    }

    // Replaces the room selection, for example from a room list next to the map.
    public selectSegments(segmentIds: ReadonlyArray<string>): void {
        this.segmentLabels().forEach(label => {
            label.selected = segmentIds.includes(label.id);
        });

        this.updateState();
        this.redrawLayers();
    }

    // Places a cutting line across the one selected room. The line belongs to that room.
    public addCuttingLine(): void {
        const selected = this.segmentLabels().filter(label => label.selected);

        if (this.state.cuttingLine !== undefined || this.inspectsSingleRoom() || selected.length !== 1) {
            return;
        }

        this.placeCuttingLine({x: selected[0].x0, y: selected[0].y0});
    }

    private placeCuttingLine(center: {x: number; y: number}): void {
        this.structureManager.addClientStructure(new CuttingLineClientStructure(
            center.x - 15, center.y - 15,
            center.x + 15, center.y + 15,
            true
        ));

        this.updateState();
        this.draw();
    }

    componentDidUpdate(prevProps: Readonly<EditMapProps>, prevState: Readonly<EditMapState>): void {
        super.componentDidUpdate(prevProps, prevState);

        const previous = prevState.selectedSegmentIds;
        const current = this.state.selectedSegmentIds;
        const selectionChanged = previous.length !== current.length || previous.some((id, index) => id !== current[index]);

        if (selectionChanged) {
            this.props.onSegmentSelectionChange?.(current);
        }

        if ((prevState.cuttingLine === undefined) !== (this.state.cuttingLine === undefined)) {
            this.props.onCuttingLineChange?.(this.state.cuttingLine !== undefined);
        }

        // A status or capability change can end joining while two rooms are selected.
        if (!this.inspectsSingleRoom(prevProps) && this.inspectsSingleRoom()) {
            this.updateState();
            this.redrawLayers();
        }

        // A cutting line splits the room that was selected when it was placed. Any other
        // selection, or a robot that can no longer split, discards it.
        if (
            this.state.cuttingLine !== undefined &&
            (selectionChanged || current.length !== 1 || this.inspectsSingleRoom())
        ) {
            this.removeCuttingLine();
            this.updateState();
            this.draw();
        }

        if ((prevProps.hiddenSegmentIds ?? []).join() !== (this.props.hiddenSegmentIds ?? []).join()) {
            this.markHiddenSegments();
            this.redrawLayers();
        }
    }

    private clearSegmentStructures() : void {
        this.removeCuttingLine();
        this.selectSegments([]);
    }

    protected onMapUpdate() : void {
        if (this.pendingVirtualRestrictionsStructuresUpdate) {
            this.updateVirtualRestrictionClientStructures(true);
            this.updateVirtualRestrictionClientStructures(false);

            this.pendingVirtualRestrictionsStructuresUpdate = false;
        }

        if (this.pendingMapAnnotationsStructuresUpdate) {
            this.updateMapAnnotationsClientStructures(true);
            this.updateMapAnnotationsClientStructures(false);

            this.pendingMapAnnotationsStructuresUpdate = false;
        }
    }

    //eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
    protected onTap(evt: any): boolean | void {
        // Edits need a docked robot. Saved-map editors can still select a room to inspect it.
        const docked = this.props.robotStatus.value === "docked";
        const inspecting = this.inspectsSingleRoom();

        if (docked && !inspecting && super.onTap(evt)) {
            return true;
        }

        if (docked || inspecting) {
            if (
                this.props.mode === "segments" &&
                this.state.cuttingLine === undefined
            ) {
                const {x, y} = this.relativeCoordinatesToCanvas(evt.x0, evt.y0);
                const tappedPointInMapSpace = this.ctxWrapper.mapPointToCurrentTransform(x, y);

                const intersectingSegmentId = this.mapLayerManager.getIntersectingSegment(tappedPointInMapSpace.x, tappedPointInMapSpace.y);

                if (intersectingSegmentId) {
                    const segmentLabels = this.segmentLabels();

                    const matchedSegmentLabel = segmentLabels.find(l => {
                        return l.id === intersectingSegmentId;
                    });

                    if (matchedSegmentLabel && inspecting) {
                        segmentLabels.forEach(label => {
                            label.selected = label === matchedSegmentLabel;
                        });

                        this.updateState();
                        this.redrawLayers();

                        return true;
                    }

                    if (
                        this.state.selectedSegmentIds.length < 2 ||
                        this.state.selectedSegmentIds.includes(intersectingSegmentId)
                    ) {
                        if (matchedSegmentLabel) {
                            matchedSegmentLabel.onTap();

                            this.updateState();
                            this.redrawLayers();

                            return true;
                        }
                    }
                }
            }
        }
    }

    render(): React.ReactElement {
        return (
            <MapContainer style={{overflow: "hidden"}}>
                <canvas
                    ref={this.canvasRef}
                    style={{
                        width: "100%",
                        height: "100%",
                        imageRendering: "crisp-edges"
                    }}
                />

                <HelpAction
                    helpDialogOpen={this.state.helpDialogOpen}
                    setHelpDialogOpen={(open) => {
                        this.setState({helpDialogOpen: open});
                    }}
                />

                <ActionsContainer>
                    {
                        (
                            this.props.supportedCapabilities[Capability.MapSegmentEdit] ||
                            this.props.supportedCapabilities[Capability.MapSegmentRename]
                        ) &&
                        this.props.mode === "segments" &&

                        <SegmentActions
                            robotStatus={this.props.robotStatus}
                            selectedSegmentIds={this.state.selectedSegmentIds}
                            segmentNames={this.state.segmentNames}
                            segmentMaterials={this.state.segmentMaterials}
                            cuttingLine={this.state.cuttingLine}
                            convertPixelCoordinatesToCMSpace={(coordinates => {
                                return this.structureManager.convertPixelCoordinatesToCMSpace(coordinates);
                            })}
                            supportedCapabilities={{
                                [Capability.MapSegmentEdit]: this.props.supportedCapabilities[Capability.MapSegmentEdit],
                                [Capability.MapSegmentRename]: this.props.supportedCapabilities[Capability.MapSegmentRename],
                                [Capability.MapSegmentMaterialControl]: this.props.supportedCapabilities[Capability.MapSegmentMaterialControl]
                            }}
                            targetMapId={this.props.targetMapId}
                            onAddCuttingLine={() => this.placeCuttingLine(this.getCurrentViewportCenterCoordinatesInPixelSpace())}
                            onClear={() => {
                                this.clearSegmentStructures();
                            }}
                        />
                    }
                    {
                        (
                            this.props.supportedCapabilities[Capability.CombinedVirtualRestrictions]
                        ) &&
                        this.props.mode === "virtual_restrictions" &&

                        <VirtualRestrictionActions
                            robotStatus={this.props.robotStatus}
                            virtualWalls={this.state.virtualWalls}
                            noGoAreas={this.state.noGoAreas}
                            noMopAreas={this.state.noMopAreas}
                            targetMapId={this.props.targetMapId}

                            convertPixelCoordinatesToCMSpace={(coordinates => {
                                return this.structureManager.convertPixelCoordinatesToCMSpace(coordinates);
                            })}

                            onAddVirtualWall={() => {
                                const currentCenter = this.getCurrentViewportCenterCoordinatesInPixelSpace();

                                const p0 = {
                                    x: currentCenter.x -15,
                                    y: currentCenter.y -15
                                };
                                const p1 = {
                                    x: currentCenter.x +15,
                                    y: currentCenter.y +15
                                };

                                this.structureManager.addClientStructure(new VirtualWallClientStructure(
                                    p0.x, p0.y,
                                    p1.x, p1.y,
                                    true
                                ));

                                this.updateState();

                                this.draw();
                            }}
                            onAddNoGoArea={() => {
                                const currentCenter = this.getCurrentViewportCenterCoordinatesInPixelSpace();

                                const p0 = {
                                    x: currentCenter.x -15,
                                    y: currentCenter.y -15
                                };
                                const p1 = {
                                    x: currentCenter.x +15,
                                    y: currentCenter.y -15
                                };
                                const p2 = {
                                    x: currentCenter.x +15,
                                    y: currentCenter.y +15
                                };
                                const p3 = {
                                    x: currentCenter.x -15,
                                    y: currentCenter.y +15
                                };


                                this.structureManager.addClientStructure(new NoGoAreaClientStructure(
                                    p0.x, p0.y,
                                    p1.x, p1.y,
                                    p2.x, p2.y,
                                    p3.x, p3.y,
                                    true
                                ));

                                this.updateState();

                                this.draw();
                            }}
                            onAddNoMopArea={() => {
                                const currentCenter = this.getCurrentViewportCenterCoordinatesInPixelSpace();

                                const p0 = {
                                    x: currentCenter.x -15,
                                    y: currentCenter.y -15
                                };
                                const p1 = {
                                    x: currentCenter.x +15,
                                    y: currentCenter.y -15
                                };
                                const p2 = {
                                    x: currentCenter.x +15,
                                    y: currentCenter.y +15
                                };
                                const p3 = {
                                    x: currentCenter.x -15,
                                    y: currentCenter.y +15
                                };

                                this.structureManager.addClientStructure(new NoMopAreaClientStructure(
                                    p0.x, p0.y,
                                    p1.x, p1.y,
                                    p2.x, p2.y,
                                    p3.x, p3.y,
                                    true
                                ));

                                this.updateState();

                                this.draw();
                            }}
                            onRefresh={() => {
                                this.updateVirtualRestrictionClientStructures(true);
                                this.updateVirtualRestrictionClientStructures(false);

                                this.updateState();
                                this.draw();
                            }}
                            onClear={() => {
                                this.updateVirtualRestrictionClientStructures(true);

                                this.updateState();
                                this.draw();
                            }}
                            onSave={() => {
                                this.pendingVirtualRestrictionsStructuresUpdate = true;

                                this.props.enqueueSnackbar("Saved successfully", {
                                    preventDuplicate: true,
                                    key: "virtual_restrictions_saved",
                                    variant: "info",
                                    autoHideDuration: 1000,
                                });
                            }}
                        />
                    }
                    {
                        (
                            this.props.supportedCapabilities[Capability.MapAnnotations]
                        ) &&
                        this.props.mode === "annotations" &&

                        <MapAnnotationActions
                            robotStatus={this.props.robotStatus}
                            thresholds={this.state.thresholds}
                            curtains={this.state.curtains}
                            ramps={this.state.ramps}

                            convertPixelCoordinatesToCMSpace={(coordinates => {
                                return this.structureManager.convertPixelCoordinatesToCMSpace(coordinates);
                            })}

                            onAddThreshold={() => {
                                const currentCenter = this.getCurrentViewportCenterCoordinatesInPixelSpace();

                                const p0 = {
                                    x: currentCenter.x -10,
                                    y: currentCenter.y -10
                                };
                                const p1 = {
                                    x: currentCenter.x +10,
                                    y: currentCenter.y +10
                                };

                                this.structureManager.addClientStructure(new ThresholdClientStructure(
                                    p0.x, p0.y,
                                    p1.x, p1.y,
                                    true
                                ));

                                this.updateState();

                                this.draw();
                            }}

                            onAddCurtain={() => {
                                const currentCenter = this.getCurrentViewportCenterCoordinatesInPixelSpace();

                                const p0 = {
                                    x: currentCenter.x -10,
                                    y: currentCenter.y -10
                                };
                                const p1 = {
                                    x: currentCenter.x +10,
                                    y: currentCenter.y +10
                                };

                                this.structureManager.addClientStructure(new CurtainClientStructure(
                                    p0.x, p0.y,
                                    p1.x, p1.y,
                                    true
                                ));

                                this.updateState();

                                this.draw();
                            }}

                            onAddRamp={() => {
                                const currentCenter = this.getCurrentViewportCenterCoordinatesInPixelSpace();

                                const p0 = {
                                    x: currentCenter.x -5,
                                    y: currentCenter.y -5
                                };
                                const p1 = {
                                    x: currentCenter.x +5,
                                    y: currentCenter.y -5
                                };
                                const p2 = {
                                    x: currentCenter.x +5,
                                    y: currentCenter.y +5
                                };
                                const p3 = {
                                    x: currentCenter.x -5,
                                    y: currentCenter.y +5
                                };

                                this.structureManager.addClientStructure(new RampClientStructure(
                                    p0.x, p0.y,
                                    p1.x, p1.y,
                                    p2.x, p2.y,
                                    p3.x, p3.y,
                                    true
                                ));

                                this.updateState();

                                this.draw();
                            }}

                            onRefresh={() => {
                                this.updateMapAnnotationsClientStructures(true);
                                this.updateMapAnnotationsClientStructures(false);

                                this.updateState();
                                this.draw();
                            }}
                            onClear={() => {
                                this.updateMapAnnotationsClientStructures(true);

                                this.updateState();
                                this.draw();
                            }}
                            onSave={() => {
                                this.pendingMapAnnotationsStructuresUpdate = true;

                                this.props.enqueueSnackbar("Saved successfully", {
                                    preventDuplicate: true,
                                    key: "map_annotations_saved",
                                    variant: "info",
                                    autoHideDuration: 1000,
                                });
                            }}
                        />
                    }
                </ActionsContainer>

                <HelpDialog
                    dialogOpen={this.state.helpDialogOpen}
                    setDialogOpen={(open: boolean) => {
                        this.setState({helpDialogOpen: open});
                    }}
                    helpText={this.props.helpText}
                />
            </MapContainer>
        );
    }
}

export default EditMap;
