/**
 * Zero-copy decoder and TypedArray buffer packer for `ICVGRID2` (`map-grid-v2`)
 * binary spatial grid payloads.
 */
import type { GridCellSize } from '../types';
import type { GridCellBuffers } from './MapRendererTypes';

const BINARY_GRID_MAGIC = 'ICVGRID2';

export type BinaryGridGeometryMode = 'uniform-nw' | 'bounds' | 'corners';
export type BinaryGridPart = 'geometry' | 'values' | 'full';

export interface BinaryGridHeader {
    format: 'map-grid-v2';
    relationName: string;
    header: string[];
    part: BinaryGridPart;
    rowCount: number;
    geometryMode: BinaryGridGeometryMode;
    cellSize: [number, number];
    idType: 'int32' | 'float64';
    idDigest: number;
    hasIds: boolean;
    hasCoords: boolean;
    hasValues: boolean;
    featureName: string;
    featureRange: [number, number];
}

export interface BinaryGridFrame extends BinaryGridHeader {
    ids: Int32Array | Float64Array | null;
    coords: Float32Array | null;
    values: Float32Array | null;
}

export interface PackedGridGeometry {
    rowCount: number;
    geometryMode: BinaryGridGeometryMode;
    cellSize: GridCellSize;
    bucketSize: GridCellSize;
    firstTopLeft: [number, number];
    idDigest: number;
    ids: Int32Array | Float64Array;
    coords: Float32Array;
    startIndices: Uint32Array;
    positions: Float32Array;
    indices: Uint32Array;
    cellIndexToRows: Map<number, number | number[]>;
    header: string[];
}

export interface GridCellLookupResult {
    feature: number;
    rowID: number;
    visDatIdx: number;
    north: number;
    south: number;
    west: number;
    east: number;
}

export interface PackedGridData {
    buffers: GridCellBuffers;
    geometry: PackedGridGeometry;
    featureName: string;
    featureRange: [number, number];
    header: string[];
    rowCount: number;
    getCellAt: (gridCellIndex: number, lat?: number, lng?: number) => GridCellLookupResult | null;
}

const packedGeometryCache = new WeakMap<BinaryGridFrame, PackedGridGeometry>();

/**
 * Computes a 2D integer grid-cell key from already snapped top-left (`north`, `west`)
 * corner coordinates and angular cell dimensions.
 */
export function computeGridCellKeyFromTopLeft(
    topLeftLat: number,
    topLeftLng: number,
    cellLat: number,
    cellLng: number,
): number {
    const a = Math.floor((topLeftLng + 180) / cellLng);
    const b = Math.floor((topLeftLat + 90) / cellLat);
    const rowCnt = Math.ceil(180 / cellLat);
    return a * rowCnt + b;
}

/**
 * Snaps an arbitrary point to its north-west cell corner and computes the
 * corresponding 2D integer grid-cell key.
 */
export function computeGridCellKey(
    lat: number,
    lng: number,
    cellLat: number,
    cellLng: number,
): number {
    const snappedLat = Math.floor(lat / cellLat) * cellLat + cellLat;
    const snappedLng = Math.floor(lng / cellLng) * cellLng;
    return computeGridCellKeyFromTopLeft(snappedLat, snappedLng, cellLat, cellLng);
}

function writeAxisAlignedQuad(
    positions: Float32Array,
    posOffset: number,
    north: number,
    south: number,
    west: number,
    east: number,
): void {
    // Deck.gl expects [lng, lat] pairs.
    positions[posOffset] = west;
    positions[posOffset + 1] = north;
    positions[posOffset + 2] = east;
    positions[posOffset + 3] = north;
    positions[posOffset + 4] = east;
    positions[posOffset + 5] = south;
    positions[posOffset + 6] = west;
    positions[posOffset + 7] = south;
}

function addSpatialIndexEntry(
    map: Map<number, number | number[]>,
    key: number,
    rowIndex: number,
): void {
    const existing = map.get(key);
    if (existing === undefined) {
        map.set(key, rowIndex);
    } else if (typeof existing === 'number') {
        if (existing !== rowIndex) {
            map.set(key, [existing, rowIndex]);
        }
    } else if (!existing.includes(rowIndex)) {
        existing.push(rowIndex);
    }
}

/**
 * Parses an `ICVGRID2` `ArrayBuffer` into typed array views without copying numeric buffers.
 */
export function parseBinaryGridFrame(buffer: ArrayBuffer): BinaryGridFrame {
    if (buffer.byteLength < 12) {
        throw new Error('Invalid binary grid frame: buffer shorter than 12-byte header.');
    }

    const bytes = new Uint8Array(buffer);
    const magic = String.fromCharCode(
        bytes[0], bytes[1], bytes[2], bytes[3],
        bytes[4], bytes[5], bytes[6], bytes[7],
    );
    if (magic !== BINARY_GRID_MAGIC) {
        throw new Error(`Invalid binary grid magic '${magic}'.`);
    }

    const view = new DataView(buffer);
    const headerLength = view.getUint32(8, true);
    const payloadStart = 12 + headerLength;
    if (payloadStart > buffer.byteLength) {
        throw new Error('Invalid binary grid header length.');
    }

    const headerJson = new TextDecoder().decode(bytes.subarray(12, payloadStart)).trim();
    const meta = JSON.parse(headerJson) as BinaryGridHeader;
    if (meta.format !== 'map-grid-v2') {
        throw new Error(`Unsupported binary grid format '${meta.format}'.`);
    }

    let offset = payloadStart;
    const rowCount = meta.rowCount;

    let ids: Int32Array | Float64Array | null = null;
    if (meta.hasIds && rowCount > 0) {
        if (meta.idType === 'float64') {
            const byteLen = rowCount * 8;
            ids = new Float64Array(buffer, offset, rowCount);
            offset += byteLen;
        } else {
            const byteLen = rowCount * 4;
            ids = new Int32Array(buffer, offset, rowCount);
            offset += byteLen;
        }
    }

    let coords: Float32Array | null = null;
    if (meta.hasCoords && rowCount > 0) {
        const stride = meta.geometryMode === 'uniform-nw'
            ? 2
            : meta.geometryMode === 'bounds'
                ? 4
                : 8;
        const floatCount = rowCount * stride;
        coords = new Float32Array(buffer, offset, floatCount);
        offset += floatCount * 4;
    }

    let values: Float32Array | null = null;
    if (meta.hasValues && rowCount > 0) {
        values = new Float32Array(buffer, offset, rowCount);
        offset += rowCount * 4;
    }

    if (offset > buffer.byteLength) {
        throw new Error('Truncated binary grid payload.');
    }

    return {
        ...meta,
        ids,
        coords,
        values,
    };
}

/**
 * Unpacks a geometry-bearing `BinaryGridFrame` into shared GPU-ready TypedArrays
 * and an `O(1)` spatial lookup table, adapting automatically to any resolution.
 */
export function buildPackedGeometry(frame: BinaryGridFrame): PackedGridGeometry {
    const cached = packedGeometryCache.get(frame);
    if (cached) return cached;

    const rowCount = frame.rowCount;
    const cellSize: GridCellSize = {
        lat: Number(frame.cellSize?.[0] ?? 0),
        lng: Number(frame.cellSize?.[1] ?? 0),
    };
    const ids = frame.ids ?? new Int32Array(0);
    const coords = frame.coords ?? new Float32Array(0);

    const startIndices = new Uint32Array(rowCount + 1);
    const positions = new Float32Array(rowCount * 8);
    const indices = new Uint32Array(rowCount * 6);
    const cellIndexToRows = new Map<number, number | number[]>();

    let firstTopLeft: [number, number] = [0, 0];
    let minDLat = cellSize.lat > 0 ? cellSize.lat : Infinity;
    let minDLng = cellSize.lng > 0 ? cellSize.lng : Infinity;

    if (rowCount > 0 && frame.geometryMode !== 'uniform-nw') {
        for (let row = 0; row < rowCount; row++) {
            if (frame.geometryMode === 'bounds') {
                const o = row * 4;
                const dLat = coords[o] - coords[o + 1];
                const dLng = coords[o + 3] - coords[o + 2];
                if (dLat > 0 && dLat < minDLat) minDLat = dLat;
                if (dLng > 0 && dLng < minDLng) minDLng = dLng;
            } else {
                const o = row * 8;
                const n = Math.max(coords[o], coords[o + 2], coords[o + 4], coords[o + 6]);
                const s = Math.min(coords[o], coords[o + 2], coords[o + 4], coords[o + 6]);
                const w = Math.min(coords[o + 1], coords[o + 3], coords[o + 5], coords[o + 7]);
                const e = Math.max(coords[o + 1], coords[o + 3], coords[o + 5], coords[o + 7]);
                if (n - s > 0 && n - s < minDLat) minDLat = n - s;
                if (e - w > 0 && e - w < minDLng) minDLng = e - w;
            }
        }
    }

    const bucketSize: GridCellSize = {
        lat: Number.isFinite(minDLat) && minDLat > 0 ? minDLat : Math.max(1e-4, cellSize.lat),
        lng: Number.isFinite(minDLng) && minDLng > 0 ? minDLng : Math.max(1e-4, cellSize.lng),
    };

    for (let row = 0; row < rowCount; row++) {
        const baseVertex = row * 4;
        startIndices[row] = baseVertex;

        const indexOffset = row * 6;
        indices[indexOffset] = baseVertex;
        indices[indexOffset + 1] = baseVertex + 1;
        indices[indexOffset + 2] = baseVertex + 2;
        indices[indexOffset + 3] = baseVertex;
        indices[indexOffset + 4] = baseVertex + 2;
        indices[indexOffset + 5] = baseVertex + 3;

        const posOffset = row * 8;
        let north: number;
        let south: number;
        let west: number;
        let east: number;

        if (frame.geometryMode === 'uniform-nw') {
            const o = row * 2;
            north = coords[o];
            west = coords[o + 1];
            south = north - cellSize.lat;
            east = west + cellSize.lng;
            writeAxisAlignedQuad(positions, posOffset, north, south, west, east);
        } else if (frame.geometryMode === 'bounds') {
            const o = row * 4;
            north = coords[o];
            south = coords[o + 1];
            west = coords[o + 2];
            east = coords[o + 3];
            writeAxisAlignedQuad(positions, posOffset, north, south, west, east);
        } else {
            const o = row * 8;
            const lat0 = coords[o];
            const lng0 = coords[o + 1];
            const lat1 = coords[o + 2];
            const lng1 = coords[o + 3];
            const lat2 = coords[o + 4];
            const lng2 = coords[o + 5];
            const lat3 = coords[o + 6];
            const lng3 = coords[o + 7];
            north = Math.max(lat0, lat1, lat2, lat3);
            south = Math.min(lat0, lat1, lat2, lat3);
            west = Math.min(lng0, lng1, lng2, lng3);
            east = Math.max(lng0, lng1, lng2, lng3);
            positions[posOffset] = lng0;
            positions[posOffset + 1] = lat0;
            positions[posOffset + 2] = lng1;
            positions[posOffset + 3] = lat1;
            positions[posOffset + 4] = lng2;
            positions[posOffset + 5] = lat2;
            positions[posOffset + 6] = lng3;
            positions[posOffset + 7] = lat3;
        }

        if (row === 0) {
            firstTopLeft = [north, west];
        }

        if (frame.geometryMode === 'uniform-nw' && cellSize.lat > 0 && cellSize.lng > 0) {
            const key = computeGridCellKey(
                (north + south) * 0.5,
                (west + east) * 0.5,
                cellSize.lat,
                cellSize.lng,
            );
            cellIndexToRows.set(key, row);
        } else if (bucketSize.lat > 0 && bucketSize.lng > 0) {
            const latSteps = Math.max(1, Math.min(8, Math.ceil((north - south) / bucketSize.lat)));
            const lngSteps = Math.max(1, Math.min(8, Math.ceil((east - west) / bucketSize.lng)));
            for (let li = 0; li < latSteps; li++) {
                const sampleLat = south + ((li + 0.5) / latSteps) * (north - south);
                for (let gi = 0; gi < lngSteps; gi++) {
                    const sampleLng = west + ((gi + 0.5) / lngSteps) * (east - west);
                    const key = computeGridCellKey(sampleLat, sampleLng, bucketSize.lat, bucketSize.lng);
                    addSpatialIndexEntry(cellIndexToRows, key, row);
                }
            }
        }
    }

    startIndices[rowCount] = rowCount * 4;

    const packed: PackedGridGeometry = {
        rowCount,
        geometryMode: frame.geometryMode,
        cellSize,
        bucketSize,
        firstTopLeft,
        idDigest: frame.idDigest,
        ids,
        coords,
        startIndices,
        positions,
        indices,
        cellIndexToRows,
        header: frame.header,
    };
    packedGeometryCache.set(frame, packed);
    return packed;
}

function getRowBounds(geometry: PackedGridGeometry, row: number): [number, number, number, number] {
    if (geometry.geometryMode === 'uniform-nw') {
        const o = row * 2;
        const north = geometry.coords[o];
        const west = geometry.coords[o + 1];
        return [north, north - geometry.cellSize.lat, west, west + geometry.cellSize.lng];
    }
    if (geometry.geometryMode === 'bounds') {
        const o = row * 4;
        return [
            geometry.coords[o],
            geometry.coords[o + 1],
            geometry.coords[o + 2],
            geometry.coords[o + 3],
        ];
    }
    const o = row * 8;
    const p = geometry.positions;
    const north = Math.max(p[o + 1], p[o + 3], p[o + 5], p[o + 7]);
    const south = Math.min(p[o + 1], p[o + 3], p[o + 5], p[o + 7]);
    const west = Math.min(p[o], p[o + 2], p[o + 4], p[o + 6]);
    const east = Math.max(p[o], p[o + 2], p[o + 4], p[o + 6]);
    return [north, south, west, east];
}

/**
 * Combines shared {@link PackedGridGeometry} with one feature's `Float32Array` values
 * into GPU-ready {@link GridCellBuffers} and on-demand cell lookup. Returns `null` if
 * row counts or `idDigest` diverge (triggering a single-request `part=full` fallback).
 */
export function combineGeometryAndValues(
    geometry: PackedGridGeometry,
    valuesFrame: BinaryGridFrame,
): PackedGridData | null {
    if (
        geometry.rowCount !== valuesFrame.rowCount ||
        geometry.idDigest !== valuesFrame.idDigest
    ) {
        return null;
    }

    const values = valuesFrame.values ?? new Float32Array(0);
    const rangeMin = Number.isFinite(valuesFrame.featureRange?.[0]) ? valuesFrame.featureRange[0] : 0;
    const rangeMax = Number.isFinite(valuesFrame.featureRange?.[1]) ? valuesFrame.featureRange[1] : 1;

    const buffers: GridCellBuffers = {
        cellCount: geometry.rowCount,
        startIndices: geometry.startIndices,
        positions: geometry.positions,
        indices: geometry.indices,
        values,
        minValue: rangeMin,
        maxValue: rangeMax,
    };

    const getCellAt = (
        gridCellIndex: number,
        lat?: number,
        lng?: number,
    ): GridCellLookupResult | null => {
        if (geometry.rowCount === 0) return null;

        let entry = geometry.cellIndexToRows.get(gridCellIndex);
        if (
            entry === undefined &&
            geometry.geometryMode !== 'uniform-nw' &&
            lat !== undefined &&
            lng !== undefined &&
            geometry.bucketSize.lat > 0 &&
            geometry.bucketSize.lng > 0
        ) {
            const bucketKey = computeGridCellKey(
                lat,
                lng,
                geometry.bucketSize.lat,
                geometry.bucketSize.lng,
            );
            entry = geometry.cellIndexToRows.get(bucketKey);
        }

        if (entry === undefined) return null;

        let matchedRow: number | undefined;
        if (typeof entry === 'number') {
            matchedRow = entry;
        } else if (lat !== undefined && lng !== undefined) {
            for (const candidate of entry) {
                const [n, s, w, e] = getRowBounds(geometry, candidate);
                if (lat <= n && lat >= s && lng >= w && lng <= e) {
                    matchedRow = candidate;
                    break;
                }
            }
            if (matchedRow === undefined) matchedRow = entry[0];
        } else {
            matchedRow = entry[0];
        }

        const [north, south, west, east] = getRowBounds(geometry, matchedRow);
        const featureVal = values[matchedRow];
        const rowID = geometry.ids.length > matchedRow ? Number(geometry.ids[matchedRow]) : matchedRow + 1;

        return {
            feature: Number.isFinite(featureVal) ? featureVal : Number.NaN,
            rowID,
            visDatIdx: matchedRow,
            north,
            south,
            west,
            east,
        };
    };

    return {
        buffers,
        geometry,
        featureName: valuesFrame.featureName,
        featureRange: [rangeMin, rangeMax],
        header: valuesFrame.header.length > 0 ? valuesFrame.header : geometry.header,
        rowCount: geometry.rowCount,
        getCellAt,
    };
}
