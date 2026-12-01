/**
 * Geometry, color-LUT, country hit-testing, and Leaflet camera math shared by
 * the deck.gl renderer and the Canvas 2D fallback.
 */
import * as d3 from 'd3';
import type * as GEOjson from 'geojson';
import type { VisDataT } from '../types';
import type {
    ColorRGBA,
    CountryPolygon,
    CountryRecord,
    GridCellBuffers,
    LatLngPoint,
    LeafletViewportCamera,
    MapViewportSize,
    PolygonStyleOptions,
    ResolvedPolygonStyles,
} from './MapRendererTypes';

type GridQuad = [LatLngPoint, LatLngPoint, LatLngPoint, LatLngPoint];

/** Maximum latitude representable by Web Mercator (`EPSG:3857`). */
export const MAX_MERCATOR_LATITUDE = 85.051128;

/** Wraps an arbitrary longitude into `[-180, 180)`. */
export function normalizeLongitude(longitude: number): number {
    return ((longitude + 180) % 360 + 360) % 360 - 180;
}

/** Projects geographic latitude in degrees into Web Mercator Y units. */
export function projectMercatorLatitude(latitude: number): number {
    const clampedLatitude = Math.min(
        MAX_MERCATOR_LATITUDE,
        Math.max(-MAX_MERCATOR_LATITUDE, latitude),
    );
    const latitudeRadians = (clampedLatitude * Math.PI) / 180;
    return Math.log(Math.tan(Math.PI * 0.25 + latitudeRadians * 0.5));
}

let cachedWebGL2Support: boolean | null = null;

/**
 * Probes once per browser session whether WebGL2 context creation succeeds,
 * without calling `WEBGL_lose_context.loseContext()` (which emits spurious
 * "WebGL context was lost" console errors in Firefox).
 */
export function isWebGL2Available(): boolean {
    if (typeof document === 'undefined') return false;
    if (cachedWebGL2Support !== null) return cachedWebGL2Support;
    try {
        const probe = document.createElement('canvas');
        probe.width = 1;
        probe.height = 1;
        const gl = probe.getContext('webgl2');
        cachedWebGL2Support = Boolean(gl);
        if (gl) {
            probe.width = 0;
            probe.height = 0;
        }
        return cachedWebGL2Support;
    } catch {
        cachedWebGL2Support = false;
        return false;
    }
}

/**
 * Converts any CSS color understood by D3 into a byte-aligned RGBA tuple (`[0..255]`).
 */
export function parseColorToRGBA(
    cssColor: string | undefined,
    fallback: ColorRGBA = [0, 0, 0, 255],
    alphaMultiplier = 1,
): ColorRGBA {
    const parsed = cssColor ? d3.color(cssColor) : null;
    if (!parsed) {
        return [
            fallback[0],
            fallback[1],
            fallback[2],
            Math.round(Math.max(0, Math.min(1, (fallback[3] / 255) * alphaMultiplier)) * 255),
        ];
    }

    const rgb = parsed.rgb();
    const alpha = Math.max(0, Math.min(1, rgb.opacity * alphaMultiplier));
    return [
        Math.round(Math.max(0, Math.min(255, rgb.r))),
        Math.round(Math.max(0, Math.min(255, rgb.g))),
        Math.round(Math.max(0, Math.min(255, rgb.b))),
        Math.round(alpha * 255),
    ];
}

/** Resolves optional style overrides into concrete defaults for rendering. */
export function resolvePolygonStyles(styles: PolygonStyleOptions = {}): ResolvedPolygonStyles {
    const baseFillOpacity = styles.baseFillOpacity ?? 1;
    const backgroundColorCss = styles.backgroundColor ?? 'transparent';
    return {
        backgroundColorCss,
        backgroundColor: parseColorToRGBA(styles.backgroundColor, [0, 0, 0, 0]),
        baseFillColor: parseColorToRGBA(styles.baseFillColor, [255, 255, 255, 255], baseFillOpacity),
        baseStrokeColor: parseColorToRGBA(styles.baseStrokeColor, [0, 0, 0, 255]),
        hoverStrokeColor: parseColorToRGBA(styles.hoverStrokeColor, [24, 245, 216, 255]),
        activeStrokeColor: parseColorToRGBA(styles.activeStrokeColor, [234, 255, 0, 255]),
        strokeWidth: styles.strokeWidth ?? 2,
        hoverStrokeWidth: styles.hoverStrokeWidth ?? 2.5,
        activeStrokeWidth: styles.activeStrokeWidth ?? 3,
    };
}

/**
 * Samples a continuous D3 color function into a 256-entry RGBA lookup table.
 * Using a fixed-size LUT keeps color updates under 1 ms for 100k+ cells.
 */
export function buildColorLookupTable(
    colorMap: (value: number) => string,
    minValue: number,
    maxValue: number,
): Uint8Array {
    const lut = new Uint8Array(256 * 4);
    const span = maxValue - minValue;

    for (let index = 0; index < 256; index++) {
        const value = minValue + (index / 255) * span;
        const parsed = d3.color(colorMap(value));
        const offset = index * 4;
        if (!parsed) continue;

        const rgb = parsed.rgb();
        lut[offset] = Math.round(Math.max(0, Math.min(255, rgb.r)));
        lut[offset + 1] = Math.round(Math.max(0, Math.min(255, rgb.g)));
        lut[offset + 2] = Math.round(Math.max(0, Math.min(255, rgb.b)));
        lut[offset + 3] = Math.round(Math.max(0, Math.min(1, rgb.opacity)) * 255);
    }

    return lut;
}

/**
 * Resolves the four display corners of a grid record in clockwise order (`[lat, lng]`).
 * Explicit `topLeft` plus cell size takes precedence, followed by bounds,
 * packed corners, and finally the first four geometry points.
 */
export function resolveGridQuad(
    data: VisDataT,
    cellSize: { lat: number; lng: number },
): GridQuad | null {
    if (data.topLeft && cellSize.lat > 0 && cellSize.lng > 0) {
        const [north, west] = data.topLeft;
        const south = north - cellSize.lat;
        const east = west + cellSize.lng;
        return [[north, west], [north, east], [south, east], [south, west]];
    }

    if (data.bounds) {
        const [north, south, west, east] = data.bounds;
        return [[north, west], [north, east], [south, east], [south, west]];
    }

    if (data.corners) {
        return [
            [data.corners[0], data.corners[1]],
            [data.corners[2], data.corners[3]],
            [data.corners[4], data.corners[5]],
            [data.corners[6], data.corners[7]],
        ];
    }

    if (data.geometry && data.geometry.length >= 4) {
        return [data.geometry[0], data.geometry[1], data.geometry[2], data.geometry[3]];
    }

    return null;
}

/**
 * Converts spatial grid records into pre-indexed binary polygon buffers (`[lng, lat]`)
 * suitable for direct upload to deck.gl's `SolidPolygonLayer` (`_normalize: false`).
 *
 * Invalid geometry and non-finite feature values (including `null`, `undefined`,
 * empty strings, and booleans) are skipped so missing data is never rendered as zero.
 */
export function buildGridCellBuffers(
    gridData: Map<number, VisDataT>,
    cellSize: { lat: number; lng: number },
): GridCellBuffers {
    const capacity = gridData.size;
    const startIndices = new Uint32Array(capacity + 1);
    const positions = new Float32Array(capacity * 8);
    const indices = new Uint32Array(capacity * 6);
    const values = new Float32Array(capacity);

    let cellCount = 0;
    let minValue = Infinity;
    let maxValue = -Infinity;

    for (const data of gridData.values()) {
        const quad = resolveGridQuad(data, cellSize);
        const rawFeature = data.feature as unknown;
        const value =
            rawFeature === null ||
            rawFeature === undefined ||
            rawFeature === '' ||
            typeof rawFeature === 'boolean'
                ? NaN
                : Number(rawFeature);
        if (!quad || !Number.isFinite(value)) continue;

        if (value < minValue) minValue = value;
        if (value > maxValue) maxValue = value;

        const baseVertex = cellCount * 4;
        startIndices[cellCount] = baseVertex;

        const positionOffset = cellCount * 8;
        // Deck.gl expects [lng, lat] pairs.
        positions[positionOffset] = quad[0][1];
        positions[positionOffset + 1] = quad[0][0];
        positions[positionOffset + 2] = quad[1][1];
        positions[positionOffset + 3] = quad[1][0];
        positions[positionOffset + 4] = quad[2][1];
        positions[positionOffset + 5] = quad[2][0];
        positions[positionOffset + 6] = quad[3][1];
        positions[positionOffset + 7] = quad[3][0];

        const indexOffset = cellCount * 6;
        indices[indexOffset] = baseVertex;
        indices[indexOffset + 1] = baseVertex + 1;
        indices[indexOffset + 2] = baseVertex + 2;
        indices[indexOffset + 3] = baseVertex;
        indices[indexOffset + 4] = baseVertex + 2;
        indices[indexOffset + 5] = baseVertex + 3;

        values[cellCount] = value;
        cellCount++;
    }

    startIndices[cellCount] = cellCount * 4;

    return {
        cellCount,
        startIndices: startIndices.subarray(0, cellCount + 1),
        positions: positions.subarray(0, cellCount * 8),
        indices: indices.subarray(0, cellCount * 6),
        values: values.subarray(0, cellCount),
        minValue: Number.isFinite(minValue) ? minValue : 0,
        maxValue: Number.isFinite(maxValue) ? maxValue : 1,
    };
}

/** Maps a finite scalar feature value into a clamped `[0..255]` lookup-table index. */
export function valueToLutIndex(value: number, minValue: number, invSpan: number): number {
    return invSpan > 0
        ? Math.max(0, Math.min(255, Math.round((value - minValue) * invSpan)))
        : 128;
}

/**
 * Fills a per-vertex RGBA buffer (`cellCount * 4 * 4` bytes) by sampling a 256-entry
 * colormap lookup table for each cell value.
 */
export function buildGridVertexColors(
    values: Float32Array,
    minValue: number,
    maxValue: number,
    colorMap: (value: number) => string,
): Uint8Array {
    const cellCount = values.length;
    const colors = new Uint8Array(cellCount * 16);
    if (cellCount === 0) return colors;

    const lut = buildColorLookupTable(colorMap, minValue, maxValue);
    const span = maxValue - minValue;
    const invSpan = span > 1e-12 ? 255 / span : 0;

    for (let cellIndex = 0; cellIndex < cellCount; cellIndex++) {
        const cellValue = values[cellIndex];
        if (!Number.isFinite(cellValue)) continue;

        const lutOffset = valueToLutIndex(cellValue, minValue, invSpan) * 4;
        const r = lut[lutOffset];
        const g = lut[lutOffset + 1];
        const b = lut[lutOffset + 2];
        const a = lut[lutOffset + 3];

        const outOffset = cellIndex * 16;
        for (let corner = 0; corner < 4; corner++) {
            const cornerOffset = outOffset + corner * 4;
            colors[cornerOffset] = r;
            colors[cornerOffset + 1] = g;
            colors[cornerOffset + 2] = b;
            colors[cornerOffset + 3] = a;
        }
    }

    return colors;
}

/**
 * Extracts CPU country records (bounding boxes and `[lat, lng]` rings) from a
 * GeoJSON FeatureCollection for hit testing, selection lookup, and Canvas 2D fallback.
 */
export function buildCountryRecords(mapData: GEOjson.FeatureCollection | null): CountryRecord[] {
    if (!mapData?.features.length) return [];

    const countries: CountryRecord[] = [];

    mapData.features.forEach((feature, featureIndex) => {
        const geometry = feature.geometry;
        if (!geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) return;

        const countryId = featureIndex + 1;
        const properties = feature.properties ?? {};
        const countryPolygons: CountryPolygon[] = [];
        let minLat = Infinity;
        let maxLat = -Infinity;
        let minLng = Infinity;
        let maxLng = -Infinity;

        const addPolygon = (coordinates: number[][][]) => {
            if (coordinates.length === 0) return;

            const rings = coordinates.map((ring) => ring.map(([lng, lat]) => {
                if (lat < minLat) minLat = lat;
                if (lat > maxLat) maxLat = lat;
                if (lng < minLng) minLng = lng;
                if (lng > maxLng) maxLng = lng;
                return [lat, lng] as LatLngPoint;
            }));

            if (rings.length > 0) {
                countryPolygons.push({
                    outer: rings[0],
                    holes: rings.slice(1),
                });
            }
        };

        if (geometry.type === 'Polygon') {
            addPolygon(geometry.coordinates as number[][][]);
        } else {
            (geometry.coordinates as number[][][][]).forEach(addPolygon);
        }

        if (countryPolygons.length === 0) return;

        countries.push({
            id: countryId,
            feature,
            code: String(properties.iso_a3 || properties.ISO_A3 || properties.name || countryId),
            name: String(properties.name || properties.NAME || properties.admin || ''),
            bbox: [minLat, maxLat, minLng, maxLng],
            polygons: countryPolygons,
        });
    });

    return countries;
}

/** Ray-casting point-in-ring test in geographic `[lat, lng]` space. */
function isPointInRing(lat: number, lng: number, ring: LatLngPoint[]): boolean {
    let inside = false;
    for (let current = 0, previous = ring.length - 1; current < ring.length; previous = current++) {
        const [currentLat, currentLng] = ring[current];
        const [previousLat, previousLng] = ring[previous];
        const crossesLatitude = (currentLat > lat) !== (previousLat > lat);
        if (crossesLatitude) {
            const intersectionLng = (
                (previousLng - currentLng) * (lat - currentLat) /
                (previousLat - currentLat)
            ) + currentLng;
            if (lng < intersectionLng) inside = !inside;
        }
    }
    return inside;
}

/**
 * Finds the first country containing a geographic point.
 * Longitude is normalized to `[-180, 180]` to match GeoJSON coordinates.
 */
export function hitTestCountries(
    countries: CountryRecord[],
    lat: number,
    lng: number,
): CountryRecord | null {
    const normalizedLng = lng === 180 ? 180 : normalizeLongitude(lng);

    for (const country of countries) {
        const [minLat, maxLat, minLng, maxLng] = country.bbox;
        if (lat < minLat || lat > maxLat || normalizedLng < minLng || normalizedLng > maxLng) {
            continue;
        }

        const containsPoint = country.polygons.some((polygon) => (
            isPointInRing(lat, normalizedLng, polygon.outer) &&
            !polygon.holes.some((hole) => isPointInRing(lat, normalizedLng, hole))
        ));
        if (containsPoint) return country;
    }

    return null;
}

/**
 * Resolves a country from ISO codes, canonical names, localized names, or
 * common GeoJSON `admin` properties using case-insensitive exact matching.
 */
export function findCountryByName(
    countries: CountryRecord[],
    name: string,
): CountryRecord | undefined {
    if (!name) return undefined;
    const normalizedName = name.trim().toLowerCase();
    const matches = (value: unknown) => String(value ?? '').trim().toLowerCase() === normalizedName;

    return countries.find((country) => {
        const properties = country.feature.properties ?? {};
        return [
            country.code,
            country.name,
            properties.name,
            properties.NAME,
            properties.name_de,
            properties.NAME_de,
            properties.name_en,
            properties.NAME_en,
            properties.admin,
            properties.ADMIN,
            properties.iso_a3,
            properties.ISO_A3,
            properties.iso_a2,
            properties.ISO_A2,
        ].some(matches);
    });
}

/**
 * Derives exact subpixel camera parameters from a Leaflet map for both deck.gl
 * (`OrthographicView` in `EPSG:4326`, `MapView` in `EPSG:3857`) and Canvas 2D.
 *
 * @remarks
 * Uses `map.getCenter()` and `map.project()` rather than `latLngToContainerPoint()`
 * to avoid integer pixel rounding jitter during smooth pan/zoom animations.
 */
export function computeLeafletCamera(
    map: L.Map,
    dimensions: MapViewportSize,
    isEquirectangular: boolean,
): LeafletViewportCamera {
    const leafletZoom = map.getZoom();
    const center = map.getCenter();
    const longitude = normalizeLongitude(center.lng);
    const latitude = isEquirectangular
        ? center.lat
        : Math.max(-MAX_MERCATOR_LATITUDE, Math.min(MAX_MERCATOR_LATITUDE, center.lat));

    const projectedRef = map.project(center, leafletZoom);
    const projectedLngUnit = map.project([center.lat, center.lng + 1], leafletZoom);
    const pixelsPerLongitudeDegree = Math.max(1e-6, projectedLngUnit.x - projectedRef.x);

    let pixelsPerLatitudeDegree = -pixelsPerLongitudeDegree;
    let pixelsPerMercatorUnit = -1;
    let referenceMercatorY = 0;

    if (isEquirectangular) {
        const projectedLatUnit = map.project([center.lat + 1, center.lng], leafletZoom);
        pixelsPerLatitudeDegree = projectedLatUnit.y - projectedRef.y;
    } else {
        const mercatorLatitudeUnit = projectMercatorLatitude(45);
        const projectedEquator = map.project([0, center.lng], leafletZoom);
        const projectedLat45 = map.project([45, center.lng], leafletZoom);
        pixelsPerMercatorUnit = (projectedLat45.y - projectedEquator.y) / mercatorLatitudeUnit;
        referenceMercatorY = projectMercatorLatitude(latitude);
    }

    const absLatScale = Math.max(1e-6, Math.abs(pixelsPerLatitudeDegree));

    return {
        width: dimensions.width,
        height: dimensions.height,
        isEquirectangular,
        longitude,
        latitude,
        leafletZoom,
        // Leaflet uses 256px tiles while deck.gl WebMercatorViewport uses 512px tiles.
        deckMercatorZoom: leafletZoom - 1,
        orthoZoomX: Math.log2(pixelsPerLongitudeDegree),
        orthoZoomY: Math.log2(absLatScale),
        pixelsPerLongitudeDegree,
        pixelsPerLatitudeDegree,
        pixelsPerMercatorUnit,
        referenceMercatorY,
    };
}
