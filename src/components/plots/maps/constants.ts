/** Maximum longitude range bound: 180 degrees in either direction. */
export const RANGE_LONG = 180;
/** Maximum latitude range bound: 90 degrees in either direction. */
export const RANGE_LAT = 90;
/** Maximum Leaflet zoom level limit */
export const MAX_ZOOM = 13;
/** Minimum Leaflet zoom level limit (supports negative zooms for small minimap containers) */
export const MIN_ZOOM = -1;
/** Zoom step increment value */
export const ZOOM_STEP = 0.01;
/** Precision decimal places count for coordinate comparisons */
export const NUMBERS_AFTER_COMMA = 3;
/**
 * Coordinate precision scaling factor: 10 to the power of `NUMBERS_AFTER_COMMA` (1000).
 *
 * Used by {@link useMapPosition} to eliminate floating-point coordinate feedback loops.
 */
export const CALCER = Math.pow(10, NUMBERS_AFTER_COMMA);
