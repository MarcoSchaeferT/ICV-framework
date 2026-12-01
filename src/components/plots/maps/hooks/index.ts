/**
 * Barrel export for all shared map hooks.
 */
export { useLeafletInit } from './useLeafletInit';
/** Synchronizes controlled viewport state into a Leaflet instance. */
export { useMapPosition } from './useMapPosition';
/** Invalidates Leaflet layout after debounced Vis. Interface card resize events. */
export { useMapResize } from './useMapResize';
/** Measures geographic distance for the custom scale display. */
export { useMapDistance } from './useMapDistance';
/** Coordinates animated Leaflet camera transitions and redraw suppression. */
export { useMapTransition } from './useMapTransition';
/** Parses database geometry and feature values into render-ready grid records. */
export { useGridDataParser } from './useGridDataParser';
/** Fetches and decodes `map-grid-v2` binary grid payloads with shared geometry caching. */
export { useBinaryGridData, isBinaryGridCapableUrl } from './useBinaryGridData';
/** Hardware-accelerated deck.gl spatial raster grid layer with Canvas 2D fallback. */
export { useDeckGridLayer } from './useDeckGridLayer';
/** Country-polygon pointer hit testing, hover, and selection handlers for map renderers. */
export {
    useMapPolygonInteraction,
    type UseMapPolygonInteractionParams,
} from './useMapPolygonInteraction';
/** Debounces expensive layer updates after dependent state changes. */
export { useLayerUpdateDebounce } from './useLayerUpdateDebounce';
/** Cleans up the shared Leaflet tooltip when pointer focus leaves the map. */
export { useTooltipCleanup } from './useTooltipCleanup';
