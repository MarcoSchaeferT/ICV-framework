import { useEffect, useMemo } from 'react';
import { toFiniteNumberOrNull } from '../../shared/chartMetadata';
import {
    polygonParser,
    getGridCellDims,
    getGeometryCenter,
    getGridCellIndex,
} from '../helpers';
import type { VisDataT, GridCellSize } from '../types';

/**
 * Parameters for the {@link useGridDataParser} hook.
 *
 * @example
 * ```ts
 * import type { UseGridDataParserParams } from "@/framework";
 *
 * const cellSize = { current: { lat: 0.25, lng: 0.25 } };
 * const params: UseGridDataParserParams = {
 *   isLoading: false,
 *   rawData: {
 *     response: [{ geometry: "POLYGON ((13 52, 13.25 52, 13.25 51.75, 13 51.75, 13 52))", feature: "0.73", id: 42 }],
 *   },
 *   gridcellSizeRef: cellSize,
 * };
 * ```
 */
export interface UseGridDataParserParams {
    /** Whether the raw dataset query is still loading */
    isLoading: boolean;
    /** Row-oriented WKT polygon records returned by `/api/getDataFromDB`. */
    rawData: {
        response?: Array<{ geometry: string; feature: string; id?: number }>;
        error?: unknown;
    };
    /** Mutable ref storing the parsed cell width and height in latitude/longitude degrees */
    gridcellSizeRef: React.MutableRefObject<GridCellSize>;
}

/**
 * Parsed output structure returned by {@link useGridDataParser}.
 *
 * @example
 * ```ts
 * import type { UseGridDataParserResult } from "@/framework";
 *
 * const result: UseGridDataParserResult = {
 *   gridData: new Map([[42, { geometry: [[52, 13], [52, 13.25], [51.75, 13.25], [51.75, 13], [52, 13]], feature: 0.73 }]]),
 *   parseErrors: [],
 *   featureRange: [0.73, 0.73],
 *   cellSize: { lat: 0.25, lng: 0.25 },
 * };
 * ```
 */
export interface UseGridDataParserResult {
    /** Map mapping unique spatial grid cell index keys to parsed visual cell data */
    gridData: Map<number, VisDataT>;
    /** Parsing errors reported while converting a response. */
    parseErrors: string[];
    /** Range derived from parsed numeric values; `[0, 0]` if unavailable. */
    featureRange: [number, number];
    /** Grid dimensions derived from the first row-oriented polygon. */
    cellSize: GridCellSize;
}

const parsedGridCache = new WeakMap<object, UseGridDataParserResult>();

const EMPTY_PARSED_GRID: UseGridDataParserResult = {
    gridData: new Map<number, VisDataT>(),
    parseErrors: [],
    featureRange: [0, 0],
    cellSize: { lat: 0, lng: 0 },
};

/**
 * Converts a row-oriented WKT polygon response into cells keyed by their spatial grid index.
 *
 * @param params - Loading state, raw response, and mutable cell-size ref.
 * @returns Indexed cells, parse errors, feature range, and cell dimensions.
 *
 * @remarks
 * Cell dimensions are measured from the first valid polygon. The result is
 * memoized by raw response identity and writes its dimensions to
 * `gridcellSizeRef.current` after rendering.
 *
 * @example
 * ```ts
 * import { useRef } from "react";
 * import { useGridDataParser, type GridCellSize } from "@/framework";
 *
 * const rawData = {
 *   response: [{
 *     id: 42,
 *     geometry: "POLYGON ((13 52, 13.25 52, 13.25 51.75, 13 51.75, 13 52))",
 *     feature: "0.73",
 *   }],
 * };
 *
 * function ParsedCellCount() {
 *   const cellSizeRef = useRef<GridCellSize>({ lat: 0.25, lng: 0.25 });
 *   const { gridData, parseErrors } = useGridDataParser({
 *     isLoading: false,
 *     rawData,
 *     gridcellSizeRef: cellSizeRef,
 *   });
 *   return parseErrors.length ? "Parse failed" : `${gridData.size} cells`;
 * }
 * ```
 */
export function useGridDataParser({
    isLoading,
    rawData,
    gridcellSizeRef,
}: UseGridDataParserParams): UseGridDataParserResult {
    const parsed = useMemo<UseGridDataParserResult>(() => {
        const visDat = new Map<number, VisDataT>();
        const parseErrors: string[] = [];

        if (isLoading || !Array.isArray(rawData?.response)) return EMPTY_PARSED_GRID;

        const response = rawData.response;
        const cached = parsedGridCache.get(response);
        if (cached) return cached;

        let firstRect: [number, number][] = [];
        let cellSize: GridCellSize = { lat: 0, lng: 0 };
        let minFeature = Infinity;
        let maxFeature = -Infinity;

        try {
            response.forEach((d, index) => {
                if (!d.geometry) return;

                const coords = polygonParser(d.geometry);

                if (firstRect.length === 0) {
                    firstRect = coords;
                    const dims = getGridCellDims(firstRect);
                    cellSize = { lng: dims.gridDimLng, lat: dims.gridDimLat };
                }

                const centerPoint = getGeometryCenter(coords);
                const gridCellIndex = getGridCellIndex(
                    { lat: centerPoint[0], lng: centerPoint[1] },
                    cellSize,
                );

                if (coords.length === 5) {
                    const feature = toFiniteNumberOrNull(d.feature);
                    if (feature === null) return;
                    const latitudes = coords.map(([lat]) => lat);
                    const longitudes = coords.map(([, lng]) => lng);
                    visDat.set(gridCellIndex, {
                        geometry: coords,
                        topLeft: [Math.max(...latitudes), Math.min(...longitudes)],
                        feature,
                        visDatIdx: index,
                        rowID: d.id,
                    });
                    minFeature = Math.min(minFeature, feature);
                    maxFeature = Math.max(maxFeature, feature);
                }
            });
        } catch (e) {
            const msg = `ERROR: while parsing the data set. csv format is required. ${e}`;
            console.error(msg);
            parseErrors.push(msg);
        }

        const featureRange: [number, number] =
            Number.isFinite(minFeature) && Number.isFinite(maxFeature)
                ? [minFeature, maxFeature]
                : [0, 0];
        const resource: UseGridDataParserResult = { gridData: visDat, parseErrors, featureRange, cellSize };
        parsedGridCache.set(response, resource);
        return resource;
    }, [isLoading, rawData]);

    useEffect(() => {
        gridcellSizeRef.current.lat = parsed.cellSize.lat;
        gridcellSizeRef.current.lng = parsed.cellSize.lng;
    }, [gridcellSizeRef, parsed.cellSize.lat, parsed.cellSize.lng]);

    return parsed;
}
