/**
 * Shared TypeScript types for ICV spatial map visualization engines.
 *
 * Defines core contracts for parsed polygon geometries, spatial coordinate triplets, container pixel dimensions,
 * and grid cell angular delta sizes.
 */

/**
 * Parsed spatial grid cell visualization data record.
 *
 * Represents an individual 2D geographical grid cell extracted from raw SQL spatial payloads (`geometry` column string).
 *
 * @see {@link useGridDataParser} for ingesting raw SQL payloads into `VisDataT`.
 * @see {@link useDeckGridLayer} for deck.gl (and Canvas 2D fallback) rendering consuming `VisDataT`.
 *
 * @example
 * ```ts
 * import type { VisDataT } from "@/framework";
 *
 * const habitatCell: VisDataT = {
 *   geometry: [[52, 13], [52, 13.25], [51.75, 13.25], [51.75, 13], [52, 13]],
 *   feature: 0.73,
 *   rowID: 200509,
 * };
 * ```
 */
export interface VisDataT {
    /** Optional polygon boundary as `[latitude, longitude]` pairs. */
    geometry?: [number, number][];
    /** North-west cell anchor computed from WKT grid cells. */
    topLeft?: [number, number];
    /** Exact `[north, south, west, east]` bounds for projection-aware grid cells. */
    bounds?: [number, number, number, number];
    /** Four source polygon corners as flat `[lat0,lng0,...,lat3,lng3]`. */
    corners?: [number, number, number, number, number, number, number, number];
    /** Numerical feature value (e.g. vector species density, temperature, or occurrence probability) */
    feature: number;
    /** Original zero-based data index in raw response array */
    visDatIdx?: number;
    /** Database primary key row identifier */
    rowID?: number;
}

/**
 * Synchronized Leaflet spatial camera viewport coordinates.
 *
 * @see {@link useMapPosition} for viewport synchronizer hook.
 * @see {@link InterfaceContextProvider} for global state storing `mapCoords`.
 *
 * @example
 * ```ts
 * import type { MapCoordinates } from "@/framework";
 *
 * const berlinViewport: MapCoordinates = { latitude: 52.52, longitude: 13.405, zoom: 6 };
 * ```
 */
export interface MapCoordinates {
    /** Viewport center latitude coordinate in degrees (-90 to +90) */
    latitude: number;
    /** Viewport center longitude coordinate in degrees (-180 to +180) */
    longitude: number;
    /** Leaflet fractional zoom level (e.g. 0 to 18) */
    zoom: number;
}

/**
 * HTML container element pixel dimensions.
 *
 * @see {@link useChartResizer} for container dimension extraction.
 * @see {@link useMapResize} for debounced Leaflet size invalidation.
 *
 * @example
 * ```ts
 * import type { MapDimensions } from "@/framework";
 *
 * const visInterfaceCard: MapDimensions = { width: 960, height: 640 };
 * ```
 */
export interface MapDimensions {
    /** Outer pixel width */
    width: number;
    /** Outer pixel height */
    height: number;
}

/**
 * Angular cell dimensions of geographical grid cells in latitude and longitude degrees.
 *
 * @see {@link useGridDataParser} for automated grid cell dimension extraction.
 *
 * @example
 * ```ts
 * import type { GridCellSize } from "@/framework";
 *
 * const quarterDegreeCell: GridCellSize = { lat: 0.25, lng: 0.25 };
 * ```
 */
export interface GridCellSize {
    /** Cell height in latitude degrees (e.g. 0.25) */
    lat: number;
    /** Cell width in longitude degrees (e.g. 0.25) */
    lng: number;
}


