/**
 * Shared data contracts for the deck.gl map overlay and Canvas 2D fallback.
 *
 * @remarks
 * GeoJSON inputs use `[longitude, latitude]` order. CPU point-in-polygon hit
 * testing retains `[latitude, longitude]` rings to match Leaflet `LatLng`
 * coordinates, while deck.gl binary buffers store `[longitude, latitude]`.
 */
import type * as GEOjson from 'geojson';
import type { VisDataT } from '../types';

/** Byte-aligned `[red, green, blue, alpha]` color tuple in the range `[0, 255]`. */
export type ColorRGBA = [number, number, number, number];

/** Point/circle overlay datum rendered via `ScatterplotLayer` or Canvas 2D fallback. */
export interface MapPointDatum {
    lat: number;
    lng: number;
    /** Outer circle radius in CSS pixels. */
    radiusPx: number;
    /** Outer circle fill color. */
    fillColor: ColorRGBA;
    /** Optional outer circle stroke color. */
    strokeColor?: ColorRGBA;
    /** Optional outer circle stroke width in CSS pixels. */
    strokeWidth?: number;
    /** Whether this point participates in pointer hit-testing (defaults to `true` when `payload` is defined, `false` otherwise). */
    interactive?: boolean;
    /** Optional opaque payload forwarded to point-click callbacks. */
    payload?: unknown;
}

/** Text label overlay datum rendered via `TextLayer` or Canvas 2D fallback. */
export interface MapLabelDatum {
    lat: number;
    lng: number;
    text: string;
}

/** Geographic `[latitude, longitude]` pair in degrees. */
export type LatLngPoint = [number, number];

/** Viewport width and height in CSS pixels. */
export interface MapViewportSize {
    width: number;
    height: number;
}

/** One polygon shell and its optional interior holes, retained for CPU picking and Canvas 2D drawing. */
export interface CountryPolygon {
    /** Exterior ring in `[lat, lng]` order. */
    outer: LatLngPoint[];
    /** Interior hole rings in `[lat, lng]` order. */
    holes: LatLngPoint[][];
}

/** CPU-side country metadata used for hit testing, selection lookup, and Canvas 2D rendering. */
export interface CountryRecord {
    /** Positive integer identifier; `-1` means no selection. */
    id: number;
    /** Original GeoJSON feature forwarded to interaction callbacks and highlight layers. */
    feature: GEOjson.Feature;
    /** Preferred ISO code, falling back to the feature name or numeric id. */
    code: string;
    /** Preferred display-independent feature name. */
    name: string;
    /** `[minLat, maxLat, minLng, maxLng]` bounding box for fast rejection. */
    bbox: [number, number, number, number];
    /** Polygon rings in `[lat, lng]` order. */
    polygons: CountryPolygon[];
}

/** Optional visual styles shared by country fills, borders, and interaction highlights. */
export interface PolygonStyleOptions {
    /** Ocean/background color rendered behind or around land. */
    backgroundColor?: string;
    /** Base country-fill color. */
    baseFillColor?: string;
    /** Additional multiplier applied to the fill color's alpha channel. */
    baseFillOpacity?: number;
    /** Default country-border color. */
    baseStrokeColor?: string;
    /** Border color for the country under the pointer. */
    hoverStrokeColor?: string;
    /** Border color for the selected country. */
    activeStrokeColor?: string;
    /** Default border width in CSS pixels. */
    strokeWidth?: number;
    /** Hover border width in CSS pixels. */
    hoverStrokeWidth?: number;
    /** Selected border width in CSS pixels. */
    activeStrokeWidth?: number;
}

/** Normalized style values with concrete defaults applied. */
export interface ResolvedPolygonStyles {
    backgroundColorCss: string;
    backgroundColor: ColorRGBA;
    baseFillColor: ColorRGBA;
    baseStrokeColor: ColorRGBA;
    hoverStrokeColor: ColorRGBA;
    activeStrokeColor: ColorRGBA;
    strokeWidth: number;
    hoverStrokeWidth: number;
    activeStrokeWidth: number;
}

/**
 * Packed binary grid-cell geometry shared by deck.gl `SolidPolygonLayer` and the Canvas 2D fallback.
 *
 * @remarks
 * Every accepted cell produces four `[lng, lat]` vertices (8 floats), six triangle
 * indices (`[0, 1, 2, 0, 2, 3]`), and one scalar feature value.
 */
export interface GridCellBuffers {
    /** Number of valid finite-valued cells. */
    cellCount: number;
    /** Polygon vertex start offsets (`length = cellCount + 1`). */
    startIndices: Uint32Array;
    /** Packed `[lng, lat]` vertex coordinates (`length = cellCount * 8`). */
    positions: Float32Array;
    /** Packed triangle indices (`length = cellCount * 6`). */
    indices: Uint32Array;
    /** Scalar feature value per cell (`length = cellCount`). */
    values: Float32Array;
    /** Minimum finite value across all accepted cells. */
    minValue: number;
    /** Maximum finite value across all accepted cells. */
    maxValue: number;
}

/**
 * Subpixel-accurate Leaflet camera parameters used to synchronize both deck.gl
 * (`OrthographicView` / `MapView`) and the Canvas 2D fallback renderer.
 */
export interface LeafletViewportCamera {
    width: number;
    height: number;
    isEquirectangular: boolean;
    /** Normalized center longitude in `[-180, 180]`. */
    longitude: number;
    /** Center latitude in degrees (clamped to Web Mercator limits when not equirectangular). */
    latitude: number;
    /** Leaflet zoom level. */
    leafletZoom: number;
    /** Deck.gl `MapView` zoom (`leafletZoom - 1`). */
    deckMercatorZoom: number;
    /** Deck.gl `OrthographicView` horizontal zoom (`log2(pixelsPerLongitudeDegree)`). */
    orthoZoomX: number;
    /** Deck.gl `OrthographicView` vertical zoom (`log2(|pixelsPerLatitudeDegree|)`). */
    orthoZoomY: number;
    /** Horizontal scale in CSS pixels per longitude degree (positive eastward). */
    pixelsPerLongitudeDegree: number;
    /** Vertical scale in CSS pixels per latitude degree (negative northward; equirectangular only). */
    pixelsPerLatitudeDegree: number;
    /** Vertical scale in CSS pixels per Web Mercator Y unit (negative northward; Mercator only). */
    pixelsPerMercatorUnit: number;
    /** Web Mercator Y coordinate of the viewport center latitude. */
    referenceMercatorY: number;
}

/**
 * Common renderer interface implemented by {@link DeckGridRenderer} (WebGL2 via deck.gl)
 * and {@link Canvas2DGridRenderer} (automatic 2D fallback when WebGL2 is unavailable).
 */
export interface MapGridRenderer {
    /** Active rendering backend identifier. */
    readonly backend: 'deck.gl' | 'canvas2d';
    setStyles(styles: PolygonStyleOptions): void;
    setCountriesData(mapData: GEOjson.FeatureCollection | null): void;
    setData(gridData: Map<number, VisDataT>, cellSize: { lat: number; lng: number }): void;
    setGridBuffers(buffers: GridCellBuffers | null): void;
    setColorMap(colorMap: (value: number) => string, minFeature?: number, maxFeature?: number): void;
    setOpacity(opacity: number): void;
    setUseOceanMask(useOceanMask: boolean): void;
    setPointsData(points: MapPointDatum[]): void;
    setLabelsData(labels: MapLabelDatum[]): void;
    hitTestPoint(lat: number, lng: number, map: L.Map): MapPointDatum | null;
    hitTest(lat: number, lng: number): CountryRecord | null;
    getHoveredCountryId(): number;
    setHoveredCountry(id: number): void;
    setHoveredCountryByName(name: string): void;
    setSelectedCountry(id: number): void;
    setSelectedCountryByName(name: string): void;
    updateViewport(map: L.Map, dimensions: MapViewportSize, isEquirectangular?: boolean): void;
    render(): void;
    dispose(): void;
}
