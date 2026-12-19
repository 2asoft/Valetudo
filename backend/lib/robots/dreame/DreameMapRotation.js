const mapEntities = require("../../entities/map");

function parseRotation(rotation) {
    const degrees = typeof rotation === "string" ? parseInt(rotation, 10) : rotation;
    return [0, 90, 180, 270].includes(degrees) ? degrees : undefined;
}

function rotateMaterial(material, degrees) {
    const {WOOD_HORIZONTAL, WOOD_VERTICAL} = mapEntities.MapLayer.MATERIAL;
    if (degrees === 90 || degrees === 270) {
        if (material === WOOD_HORIZONTAL) {
            return WOOD_VERTICAL;
        }
        if (material === WOOD_VERTICAL) {
            return WOOD_HORIZONTAL;
        }
    }
    return material;
}

function rotatePoint(x, y, centerX, centerY, delta) {
    const dx = x - centerX;
    const dy = y - centerY;
    switch (delta) {
        case 0:
            return [x, y];
        case 90:
            return [Math.round(centerX - dy), Math.round(centerY + dx)];
        case 180:
            return [Math.round(centerX - dx), Math.round(centerY - dy)];
        case 270:
            return [Math.round(centerX + dy), Math.round(centerY - dx)];
    }
}

/**
 * @param {import("../../entities/map/ValetudoMap")} map
 * @param {number} targetRotation
 * @returns {import("../../entities/map/ValetudoMap")}
 */
function rotateMap(map, targetRotation) {
    const rotation = parseRotation(targetRotation) ?? 0;
    const appliedRotation = parseRotation(map.metaData?.dreameAppliedRotation) ?? 0;
    const delta = (rotation - appliedRotation + 360) % 360;

    if (delta === 0) {
        map.metaData.dreameAppliedRotation = rotation;
        return map;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const {dimensions} of map.layers) {
        minX = Math.min(minX, dimensions.x.min);
        maxX = Math.max(maxX, dimensions.x.max);
        minY = Math.min(minY, dimensions.y.min);
        maxY = Math.max(maxY, dimensions.y.max);
    }

    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const centerCmX = centerX * map.pixelSize;
    const centerCmY = centerY * map.pixelSize;

    // Rotated pixel bounds can shift by half a pixel. Transform the origin exactly as we do the markers.
    const [originX, originY] = map.metaData.dreameDisplayedOrigin ?? [0, 0];
    return new mapEntities.ValetudoMap({
        metaData: {
            ...map.metaData,
            dreameAppliedRotation: rotation,
            dreameDisplayedOrigin: rotatePoint(originX, originY, centerCmX, centerCmY, delta)
        },
        size: map.size,
        pixelSize: map.pixelSize,
        layers: map.layers.map(layer => {
            const pixels = [];
            const runs = layer.compressedPixels;
            for (let i = 0; i < runs.length; i += 3) {
                const x = runs[i];
                const y = runs[i + 1];
                const count = runs[i + 2];
                for (let offset = 0; offset < count; offset++) {
                    pixels.push(rotatePoint(x + offset, y, centerX, centerY, delta));
                }
            }
            pixels.sort((a, b) => a[1] - b[1] || a[0] - b[0]);

            return new mapEntities.MapLayer({
                type: layer.type,
                metaData: {...layer.metaData, material: rotateMaterial(layer.metaData.material, delta)},
                pixels: pixels.flat()
            });
        }),
        entities: map.entities.map(entity => {
            const rotatedPoints = [];

            for (let i = 0; i < entity.points.length; i += 2) {
                const p = rotatePoint(entity.points[i], entity.points[i + 1], centerCmX, centerCmY, delta);

                rotatedPoints.push(p[0], p[1]);
            }

            const entityOptions = {
                type: entity.type,
                metaData: {
                    ...entity.metaData,
                    angle: entity.metaData?.angle !== undefined ? (entity.metaData.angle + delta) % 360 : undefined
                },
                points: rotatedPoints
            };

            if (entity instanceof mapEntities.PointMapEntity) {
                return new mapEntities.PointMapEntity(entityOptions);
            } else if (entity instanceof mapEntities.LineMapEntity) {
                return new mapEntities.LineMapEntity(entityOptions);
            } else if (entity instanceof mapEntities.PolygonMapEntity) {
                return new mapEntities.PolygonMapEntity(entityOptions);
            } else if (entity instanceof mapEntities.PathMapEntity) {
                return new mapEntities.PathMapEntity(entityOptions);
            } else {
                throw new Error(`Unsupported map entity type ${entity.type}`);
            }
        })
    });
}

function toUnrotatedPoint(map, {x, y}) {
    const origin = map.metaData.dreameDisplayedOrigin;
    if (!origin) {
        return {x: x, y: y};
    }

    const inverse = (360 - map.metaData.dreameAppliedRotation) % 360;
    const [rawX, rawY] = rotatePoint(x - origin[0], y - origin[1], 0, 0, inverse);
    return {x: rawX, y: rawY};
}

module.exports = {parseRotation: parseRotation, rotateMap: rotateMap, rotateMaterial: rotateMaterial, toUnrotatedPoint: toUnrotatedPoint};
