import { useEffect, useRef } from 'react';
import type * as GEOjson from 'geojson';
import type { MapDimensions, VisDataT } from '../types';
import { isWebGL2Available } from '../deck/mapGeometry';
import type {
    GridCellBuffers,
    MapGridRenderer,
    MapLabelDatum,
    MapPointDatum,
    PolygonStyleOptions,
} from '../deck/MapRendererTypes';
import { useMapPolygonInteraction } from './useMapPolygonInteraction';

const EMPTY_GRID_DATA = new Map<number, VisDataT>();
const EMPTY_POINTS: MapPointDatum[] = [];
const EMPTY_LABELS: MapLabelDatum[] = [];

/**
 * Parameters for the {@link useDeckGridLayer} deck.gl spatial grid and polygon hook.
 */
export interface UseDeckGridLayerParams {
    /** Target Leaflet map instance. */
    map: L.Map | null;
    /** Loaded Leaflet module; retained as an initialization readiness signal. */
    L: typeof import('leaflet') | null;
    /** Suppresses grid rendering while data is loading. */
    isLoading: boolean;
    /** Suppresses grid rendering after a data error. */
    hasError: boolean;
    /** Parsed spatial cells keyed by their source grid index. */
    gridData: Map<number, VisDataT>;
    /** Optional pre-packed binary grid buffers bypassing `gridData` object conversion. */
    gridBuffers?: GridCellBuffers | null;
    /** Fallback cell height and width in degrees. */
    cellSize: { lat: number; lng: number };
    /** Map container dimensions used until Leaflet reports a valid size. */
    dimensions: MapDimensions;
    /** Feature-value-to-CSS-color function sampled into an RGBA lookup table. */
    colorMap: (value: number) => string;
    /** Grid-layer opacity in the range `[0, 1]`. */
    layerOpacity: number;
    /** Uses equirectangular projection when true, otherwise Web Mercator. */
    isProjection_equirectangular?: boolean;

    // ─── Country Polygons, Borders & Ocean Mask ──────────────────────────────
    /** GeoJSON country boundaries used for fills, land masking, and picking. */
    mapData?: GEOjson.FeatureCollection | null;
    /** Clips grid fragments to land polygons (hardware stencil in deck.gl or `clip('evenodd')` in Canvas 2D). @defaultValue true */
    useOceanMask?: boolean;
    /** Polygon fill, background, border, hover, and active styles. */
    polygonStyles?: PolygonStyleOptions;
    /** Selected country name or code synchronized from shared application state. */
    selectedCountryName?: string;
    /** Optional point/circle overlay data rendered via `ScatterplotLayer`. */
    pointsData?: MapPointDatum[];
    /** Optional text label overlay data rendered via `TextLayer`. */
    labelsData?: MapLabelDatum[];

    // ─── Interactivity Callbacks ─────────────────────────────────────────────
    /** Fired when a country polygon is clicked. */
    onSelectCountry?: (countryCode: string, feature: GEOjson.Feature) => void;
    /** Fired when a click does not hit any country polygon. */
    onClickBackground?: () => void;
    /** Fired when an interactive point overlay datum is clicked. */
    onClickPoint?: (point: MapPointDatum, e: L.LeafletMouseEvent) => void;
    /** Fired once when the pointer enters a different country polygon. */
    onHoverCountry?: (translatedName: string, feature: GEOjson.Feature, e: L.LeafletMouseEvent) => void;
    /** Fired when the pointer leaves the currently hovered country. */
    onHoverLeave?: () => void;

    /** Locale suffix used for translated GeoJSON name properties. */
    locale?: string;
    /** Suppresses country click selection while preserving hover behavior. */
    disableClick?: boolean;
    /** Enables renderer lifecycle and upload diagnostics. */
    debug?: boolean;
}

function createOverlayCanvas(container: HTMLElement): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.position = 'absolute';
    canvas.style.top = '0';
    canvas.style.left = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '350';
    canvas.className = 'deck-grid-layer-canvas';
    container.appendChild(canvas);
    return canvas;
}

/**
 * Adds a deck.gl (WebGL2) spatial grid and country-polygon overlay canvas to a
 * Leaflet map, automatically falling back to a Canvas 2D renderer when WebGL2
 * is disabled or unavailable.
 *
 * @remarks
 * The overlay canvas sits inside Leaflet's container with `pointer-events: none`
 * so pan, zoom, and tooltips remain under Leaflet's control. Both `EPSG:4326`
 * (`OrthographicView`) and `EPSG:3857` (`MapView`) synchronize directly from
 * Leaflet's subpixel center and projection scale on `move`, `zoom`, `viewreset`,
 * and `resize` events. Country picking uses retained CPU polygon rings while
 * hover and active highlights render as dedicated deck.gl layers.
 *
 * @param params - Leaflet instance, grid data, styling, and interaction callbacks.
 * @returns Nothing; the hook manages its overlay canvas and listeners through effects.
 */
export function useDeckGridLayer({
    map,
    L,
    isLoading,
    hasError,
    gridData,
    gridBuffers = null,
    cellSize,
    dimensions,
    colorMap,
    layerOpacity,
    isProjection_equirectangular,
    mapData,
    useOceanMask = true,
    polygonStyles,
    selectedCountryName,
    pointsData = EMPTY_POINTS,
    labelsData = EMPTY_LABELS,
    onSelectCountry,
    onClickBackground,
    onClickPoint,
    onHoverCountry,
    onHoverLeave,
    locale = 'en',
    disableClick = false,
    debug = false,
}: UseDeckGridLayerParams): void {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const rendererRef = useRef<MapGridRenderer | null>(null);
    const renderQueuedRef = useRef(false);
    const isOffscreenRef = useRef(false);
    const pendingVisibleRenderRef = useRef(false);

    const latestStateRef = useRef({
        map,
        gridData,
        gridBuffers,
        cellSize,
        dimensions,
        colorMap,
        layerOpacity,
        isProjection_equirectangular,
        mapData,
        useOceanMask,
        polygonStyles,
        selectedCountryName,
        pointsData,
        labelsData,
        isLoading,
        hasError,
    });

    useEffect(() => {
        latestStateRef.current = {
            map,
            gridData,
            gridBuffers,
            cellSize,
            dimensions,
            colorMap,
            layerOpacity,
            isProjection_equirectangular,
            mapData,
            useOceanMask,
            polygonStyles,
            selectedCountryName,
            pointsData,
            labelsData,
            isLoading,
            hasError,
        };
    });

    /** Recomputes camera parameters from Leaflet and issues one frame. */
    const renderViewportRef = useRef((renderer: MapGridRenderer) => {
        if (isOffscreenRef.current) {
            pendingVisibleRenderRef.current = true;
            return;
        }
        pendingVisibleRenderRef.current = false;

        const current = latestStateRef.current;
        if (!current.map) return;

        const mapSize = current.map.getSize();
        const viewport = mapSize.x > 0 && mapSize.y > 0
            ? { width: mapSize.x, height: mapSize.y }
            : current.dimensions;
        if (viewport.width <= 0 || viewport.height <= 0) return;

        const isEquirectangular = current.isProjection_equirectangular ??
            (current.map.options.crs as { code?: string }).code === 'EPSG:4326';
        renderer.updateViewport(current.map, viewport, isEquirectangular);
        renderer.render();
    });

    /** Coalesces multiple prop effects and map events into a single render per microtask turn. */
    const scheduleRenderRef = useRef(() => {
        if (renderQueuedRef.current) return;
        renderQueuedRef.current = true;
        queueMicrotask(() => {
            renderQueuedRef.current = false;
            const renderer = rendererRef.current;
            if (!renderer || !canvasRef.current) return;
            renderViewportRef.current(renderer);
        });
    });

    /** Replays all current React state into a freshly created renderer. */
    const hydrateRendererRef = useRef((renderer: MapGridRenderer) => {
        const current = latestStateRef.current;
        renderer.setStyles(current.polygonStyles ?? {});
        renderer.setUseOceanMask(current.useOceanMask);
        renderer.setCountriesData(current.mapData ?? null);
        renderer.setSelectedCountryByName(current.selectedCountryName ?? '');
        renderer.setOpacity(current.layerOpacity);
        renderer.setPointsData(current.pointsData);
        renderer.setLabelsData(current.labelsData);

        if (current.isLoading || current.hasError) {
            renderer.setData(EMPTY_GRID_DATA, current.cellSize);
        } else if (current.gridBuffers) {
            renderer.setGridBuffers(current.gridBuffers);
            if (current.gridBuffers.cellCount > 0) {
                renderer.setColorMap(current.colorMap);
            }
        } else {
            renderer.setData(current.gridData, current.cellSize);
            if (current.gridData.size > 0) {
                renderer.setColorMap(current.colorMap);
            }
        }
        renderViewportRef.current(renderer);
    });

    // ─── 1. Canvas & Deck.gl / Canvas 2D Fallback Lifecycle ──────────────────
    useEffect(() => {
        if (!map || !L) return;

        const container = map.getContainer();
        if (!container) return;

        let disposed = false;
        let mountToken = 0;

        const removeCanvas = () => {
            if (canvasRef.current?.parentElement) {
                canvasRef.current.parentElement.removeChild(canvasRef.current);
            }
            canvasRef.current = null;
        };

        const mountCanvas2DFallback = (reason?: unknown) => {
            if (disposed) return;
            const token = ++mountToken;
            if (debug && reason) {
                console.warn('[useDeckGridLayer] Falling back to Canvas 2D renderer:', reason);
            }

            if (rendererRef.current) {
                rendererRef.current.dispose();
                rendererRef.current = null;
            }
            // A canvas previously bound to a WebGL context cannot return a 2D context.
            removeCanvas();

            void import('../deck/Canvas2DGridRenderer')
                .then(({ Canvas2DGridRenderer }) => {
                    if (disposed || token !== mountToken) return;

                    const fallbackCanvas = createOverlayCanvas(container);
                    canvasRef.current = fallbackCanvas;

                    const fallbackRenderer = new Canvas2DGridRenderer({
                        canvas: fallbackCanvas,
                        debug,
                    });
                    rendererRef.current = fallbackRenderer;
                    hydrateRendererRef.current(fallbackRenderer);
                })
                .catch((error) => {
                    if (debug && !disposed) {
                        console.error('[useDeckGridLayer] Failed to load Canvas 2D fallback renderer:', error);
                    }
                });
        };

        if (!isWebGL2Available()) {
            mountCanvas2DFallback('WebGL2 is disabled or unavailable');
        } else {
            const token = ++mountToken;
            void import('../deck/DeckGridRenderer')
                .then(({ DeckGridRenderer }) => {
                    if (disposed || token !== mountToken) return;

                    const deckCanvas = createOverlayCanvas(container);
                    canvasRef.current = deckCanvas;

                    try {
                        let deckRenderer: InstanceType<typeof DeckGridRenderer> | null = null;
                        deckRenderer = new DeckGridRenderer({
                            canvas: deckCanvas,
                            debug,
                            onFatalError: (error) => {
                                if (
                                    !disposed &&
                                    token === mountToken &&
                                    (rendererRef.current === deckRenderer || rendererRef.current === null)
                                ) {
                                    mountCanvas2DFallback(error);
                                }
                            },
                        });
                        if (disposed || token !== mountToken) {
                            deckRenderer.dispose();
                            return;
                        }
                        rendererRef.current = deckRenderer;
                        hydrateRendererRef.current(deckRenderer);
                    } catch (error) {
                        if (!disposed && token === mountToken) {
                            mountCanvas2DFallback(error);
                        }
                    }
                })
                .catch((error) => {
                    if (disposed || token !== mountToken) return;
                    mountCanvas2DFallback(error);
                });
        }

        return () => {
            disposed = true;
            mountToken++;
            if (rendererRef.current) {
                rendererRef.current.dispose();
                rendererRef.current = null;
            }
            removeCanvas();
        };
    }, [map, L, debug]);

    // ─── 2. Country Polygons Upload (only when mapData changes) ──────────────
    useEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;

        renderer.setCountriesData(mapData ?? null);
        renderer.setSelectedCountryByName(latestStateRef.current.selectedCountryName ?? '');
        scheduleRenderRef.current();
    }, [mapData]);

    // ─── 2b. Selected Country Highlight (0ms single-feature update) ──────────
    useEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;

        renderer.setSelectedCountryByName(selectedCountryName ?? '');
    }, [selectedCountryName]);

    useEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;

        renderer.setStyles(polygonStyles ?? {});
        renderer.setUseOceanMask(useOceanMask);
        scheduleRenderRef.current();
    }, [polygonStyles, useOceanMask]);

    // ─── 3. Grid Geometry Upload (only when data / cell size changes) ────────
    useEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;

        if (isLoading || hasError) {
            renderer.setData(EMPTY_GRID_DATA, cellSize);
            scheduleRenderRef.current();
            return;
        }

        if (gridBuffers) {
            if (gridBuffers.cellCount === 0) {
                renderer.setGridBuffers(null);
                scheduleRenderRef.current();
                return;
            }
            renderer.setGridBuffers(gridBuffers);
            renderer.setColorMap(latestStateRef.current.colorMap);
            scheduleRenderRef.current();
            return;
        }

        if (gridData.size === 0) {
            renderer.setData(EMPTY_GRID_DATA, cellSize);
            scheduleRenderRef.current();
            return;
        }

        renderer.setData(gridData, cellSize);
        renderer.setColorMap(latestStateRef.current.colorMap);
        scheduleRenderRef.current();
    }, [cellSize, gridBuffers, gridData, hasError, isLoading]);

    // ─── 4. Colormap Update (reuses cached geometry buffers) ─────────────────
    useEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;
        const current = latestStateRef.current;
        const hasCells = Boolean(
            (current.gridBuffers && current.gridBuffers.cellCount > 0) ||
            current.gridData.size > 0,
        );
        if (current.isLoading || current.hasError || !hasCells) return;

        renderer.setColorMap(colorMap);
        scheduleRenderRef.current();
    }, [colorMap]);

    // ─── 5. Opacity Update (zero buffer rebuild) ─────────────────────────────
    useEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;

        renderer.setOpacity(layerOpacity);
        scheduleRenderRef.current();
    }, [layerOpacity]);

    // ─── 5b. Point & Label Overlays ──────────────────────────────────────────
    useEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;

        renderer.setPointsData(pointsData);
        scheduleRenderRef.current();
    }, [pointsData]);

    useEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;

        renderer.setLabelsData(labelsData);
        scheduleRenderRef.current();
    }, [labelsData]);

    // ─── 6. Viewport Synchronization on Map Events (Live 60 FPS) ─────────────
    useEffect(() => {
        if (!map) return;

        const renderSync = () => {
            scheduleRenderRef.current();
        };

        scheduleRenderRef.current();

        map.on('move', renderSync);
        map.on('zoom', renderSync);
        map.on('viewreset', renderSync);
        map.on('resize', renderSync);

        return () => {
            map.off('move', renderSync);
            map.off('zoom', renderSync);
            map.off('viewreset', renderSync);
            map.off('resize', renderSync);
        };
    }, [map, dimensions, isProjection_equirectangular]);

    // ─── 6b. Off-Screen Rendering Gate (content-visibility + IO fallback) ────
    useEffect(() => {
        if (!map || typeof document === 'undefined') return;
        const container = map.getContainer();
        if (!container) return;

        const handleContentVisibilityChange = (event: Event) => {
            if (!(event.target instanceof Node) || !event.target.contains(container)) {
                return;
            }
            const skipped = Boolean((event as Event & { skipped?: boolean }).skipped);
            isOffscreenRef.current = skipped;
            if (!skipped && pendingVisibleRenderRef.current) {
                scheduleRenderRef.current();
            }
        };

        document.addEventListener(
            'contentvisibilityautostatechange',
            handleContentVisibilityChange,
            { capture: true },
        );

        const supportsContentVisibility = 'contentVisibility' in document.documentElement.style;
        let observer: IntersectionObserver | null = null;
        if (!supportsContentVisibility && typeof IntersectionObserver !== 'undefined') {
            observer = new IntersectionObserver(
                (entries) => {
                    const latestEntry = entries[entries.length - 1];
                    if (!latestEntry) return;
                    isOffscreenRef.current = !latestEntry.isIntersecting;
                    if (latestEntry.isIntersecting && pendingVisibleRenderRef.current) {
                        scheduleRenderRef.current();
                    }
                },
                { rootMargin: '200px' },
            );
            observer.observe(container);
        }

        return () => {
            document.removeEventListener(
                'contentvisibilityautostatechange',
                handleContentVisibilityChange,
                { capture: true },
            );
            observer?.disconnect();
            isOffscreenRef.current = false;
        };
    }, [map]);

    // ─── 7. Interactivity (Hover, Click, Point-in-Polygon Hit Testing) ───────
    useMapPolygonInteraction({
        map,
        rendererRef,
        locale,
        disableClick,
        onSelectCountry,
        onClickBackground,
        onClickPoint,
        onHoverCountry,
        onHoverLeave,
    });
}
