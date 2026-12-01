/**
 * Deck.gl (WebGL2) implementation of {@link MapGridRenderer} overlaid on a Leaflet map.
 *
 * @remarks
 * Replaces the legacy custom WebGL2/GLSL pipeline with declarative deck.gl layers:
 * 1. `land-fill` (`GeoJsonLayer`) paints base country fills and writes bit 0 of the
 *    hardware stencil buffer when ocean masking is enabled (pixel-exact HiDPI clipping
 *    without offscreen mask-texture shimmer during panning).
 * 2. `grid-cells` (`SolidPolygonLayer`) uploads pre-indexed binary quad buffers directly
 *    to the GPU and tests the land stencil (`stencilCompare: 'not-equal'`).
 * 3. `country-borders` (`GeoJsonLayer`) draws constant-pixel-width borders.
 * 4. `country-hover-highlight` / `country-selected-highlight` (`GeoJsonLayer`) draw active
 *    borders from 0–2 features without re-tessellating the full world GeoJSON on pointer moves.
 *
 * All layers disable depth testing (`depthCompare: 'always'`, `depthWriteEnabled: false`)
 * so coplanar 2D overlays compose strictly by draw order with zero Z-fighting.
 */
import { Deck, MapView, OrthographicView, type Layer } from '@deck.gl/core';
import { GeoJsonLayer, ScatterplotLayer, SolidPolygonLayer, TextLayer } from '@deck.gl/layers';
import type * as GEOjson from 'geojson';
import { BaseGridRenderer } from './BaseGridRenderer';
import { buildGridVertexColors } from './mapGeometry';
import type { ColorRGBA, GridCellBuffers, MapLabelDatum, MapPointDatum } from './MapRendererTypes';

let nextDeckInstanceId = 1;

const FLAT_2D_PARAMETERS = {
    depthCompare: 'always' as const,
    depthWriteEnabled: false,
    stencilCompare: 'always' as const,
};

/**
 * Hardware stencil parameters for land polygons.
 *
 * @remarks
 * `WebGLRenderPass` clears stencil to `0` with `stencilMask = 1` each frame, and
 * `luma.gl` binds `ref = 0` in `gl.stencilFuncSeparate`. Testing `equal` (`0 === stencil`)
 * with `increment-clamp` and `stencilWriteMask = 0x01` sets bit 0 to `1` on every land
 * pixel while leaving bits 1..7 at `0` so the next frame's clear resets every pixel cleanly.
 */
const LAND_STENCIL_WRITE_PARAMETERS = {
    depthCompare: 'always' as const,
    depthWriteEnabled: false,
    stencilWriteMask: 0x01,
    stencilCompare: 'equal' as const,
    stencilPassOperation: 'increment-clamp' as const,
    stencilFailOperation: 'keep' as const,
    stencilDepthFailOperation: 'keep' as const,
};

const LAND_STENCIL_CLIP_PARAMETERS = {
    depthCompare: 'always' as const,
    depthWriteEnabled: false,
    stencilCompare: 'not-equal' as const,
    stencilPassOperation: 'keep' as const,
    stencilFailOperation: 'keep' as const,
    stencilDepthFailOperation: 'keep' as const,
};

interface BinaryBufferDescriptor<T extends ArrayBufferView> {
    value: T;
    size: number;
    normalized?: boolean;
}

interface BinaryGridLayerData {
    length: number;
    startIndices: Uint32Array;
    attributes: {
        getPolygon: BinaryBufferDescriptor<Float32Array>;
        indices: BinaryBufferDescriptor<Uint32Array>;
        getFillColor: BinaryBufferDescriptor<Uint8Array>;
    };
}

/** Construction options for {@link DeckGridRenderer}. */
export interface DeckGridRendererOptions {
    /** Canvas owned by the Leaflet overlay hook and rendered into by deck.gl. */
    canvas: HTMLCanvasElement;
    /** Enables renderer diagnostics. */
    debug?: boolean;
    /**
     * Invoked if deck.gl fails to initialize or loses its GPU device so the
     * caller can fall back to {@link Canvas2DGridRenderer}.
     */
    onFatalError?: (error: Error) => void;
}

/**
 * Hardware-accelerated deck.gl renderer synchronized to a Leaflet map camera.
 */
export class DeckGridRenderer extends BaseGridRenderer {
    public readonly backend = 'deck.gl' as const;

    private readonly instanceId = nextDeckInstanceId++;
    private readonly onFatalError?: (error: Error) => void;

    private readonly orthoView = new OrthographicView({
        id: `icv-map-ortho-${this.instanceId}`,
        controller: false,
        flipY: false,
    });
    private readonly mercatorView = new MapView({
        id: `icv-map-mercator-${this.instanceId}`,
        controller: false,
        repeat: false,
    });

    private deck: Deck<OrthographicView | MapView> | null = null;
    private deviceInitialized = false;
    private hasStencilBuffer = true;
    private fatalErrorReported = false;

    private hoveredFeatures: GEOjson.Feature[] | null = null;
    private selectedFeatures: GEOjson.Feature[] | null = null;

    private positionDescriptor: BinaryBufferDescriptor<Float32Array> | null = null;
    private indexDescriptor: BinaryBufferDescriptor<Uint32Array> | null = null;
    private colorDescriptor: BinaryBufferDescriptor<Uint8Array> | null = null;
    private gridLayerData: BinaryGridLayerData | null = null;

    private layersDirty = true;
    private cachedLayers: Layer[] = [];

    private readonly handleContextLost = (event: Event): void => {
        event.preventDefault();
        this.reportFatalError(new Error('WebGL2 context lost'));
    };

    constructor(options: DeckGridRendererOptions) {
        super(options.canvas, Boolean(options.debug));
        this.onFatalError = options.onFatalError;
        this.canvas.addEventListener('webglcontextlost', this.handleContextLost);

        this.deck = new Deck<OrthographicView | MapView>({
            id: `icv-leaflet-deck-overlay-${this.instanceId}`,
            canvas: this.canvas,
            width: Math.max(1, this.canvas.clientWidth || 1),
            height: Math.max(1, this.canvas.clientHeight || 1),
            views: this.orthoView,
            viewState: {
                target: [0, 0, 0],
                zoom: 0,
                minZoom: -10,
                maxZoom: 30,
            },
            controller: false,
            _pickable: false,
            useDevicePixels: true,
            deviceProps: {
                webgl: {
                    alpha: true,
                    antialias: true,
                    depth: false,
                    stencil: true,
                    premultipliedAlpha: true,
                },
            },
            parameters: FLAT_2D_PARAMETERS,
            layers: [],
            onDeviceInitialized: (device) => {
                this.deviceInitialized = true;
                const gl = (device as { gl?: WebGL2RenderingContext }).gl;
                if (gl) {
                    this.hasStencilBuffer = gl.getParameter(gl.STENCIL_BITS) > 0;
                    if (!this.hasStencilBuffer && this.debug) {
                        console.warn('[DeckGridRenderer] Stencil buffer unavailable; ocean masking disabled.');
                    }
                }
                this.layersDirty = true;
                if (!this.isDisposed) {
                    this.render();
                }
            },
            onError: (error: Error) => {
                if (this.debug) {
                    console.error('[DeckGridRenderer] deck.gl runtime error:', error);
                }
                if (!this.deviceInitialized) {
                    this.reportFatalError(error);
                }
            },
        });
    }

    private reportFatalError(error: Error): void {
        if (this.fatalErrorReported || this.isDisposed) return;
        this.fatalErrorReported = true;
        this.onFatalError?.(error);
    }

    protected override onVisualStateInvalidated(): void {
        this.layersDirty = true;
    }

    protected override onCountriesChanged(): void {
        this.hoveredFeatures = null;
        this.selectedFeatures = null;
    }

    protected override onHighlightChanged(): void {
        const hoveredRecord = this.getHoveredCountryRecord();
        const selectedRecord = this.getSelectedCountryRecord();
        this.hoveredFeatures = hoveredRecord ? [hoveredRecord.feature] : null;
        this.selectedFeatures = selectedRecord ? [selectedRecord.feature] : null;
    }

    protected override onGridBuffersChanged(buffers: GridCellBuffers | null): void {
        if (!buffers) {
            this.positionDescriptor = null;
            this.indexDescriptor = null;
            this.colorDescriptor = null;
            this.gridLayerData = null;
            return;
        }

        const reuseGeometry =
            this.positionDescriptor?.value === buffers.positions &&
            this.indexDescriptor?.value === buffers.indices;
        if (!reuseGeometry) {
            this.positionDescriptor = { value: buffers.positions, size: 2 };
            this.indexDescriptor = { value: buffers.indices, size: 1 };
        }

        if (this.debug) {
            console.info(`[DeckGridRenderer] Bound ${buffers.cellCount} grid cells.`);
        }
    }

    private rebuildColorBuffer(): void {
        if (
            !this.gridBuffers ||
            this.gridBuffers.cellCount === 0 ||
            !this.positionDescriptor ||
            !this.indexDescriptor
        ) {
            this.colorDescriptor = null;
            this.gridLayerData = null;
            return;
        }

        const [minValue, maxValue] = this.getEffectiveColorDomain();
        const colors = buildGridVertexColors(
            this.gridBuffers.values,
            minValue,
            maxValue,
            this.colorMap,
        );

        // `normalized: true` tells deck.gl the Uint8 bytes are already unorm8
        // colors, silencing "Attribute fillColors is normalized".
        this.colorDescriptor = { value: colors, size: 4, normalized: true };
        // Fresh shallow attributes wrapper so deck.gl's Tesselator can attach
        // `vertexPositions` without mutating previous data descriptors, while
        // keeping position & index buffer references identical for GPU caching.
        this.gridLayerData = {
            length: this.gridBuffers.cellCount,
            startIndices: this.gridBuffers.startIndices,
            attributes: {
                getPolygon: this.positionDescriptor,
                indices: this.indexDescriptor,
                getFillColor: this.colorDescriptor,
            },
        };
    }

    private createBorderLayer(
        id: string,
        data: GEOjson.FeatureCollection | GEOjson.Feature[],
        lineColor: ColorRGBA,
        lineWidth: number,
    ): GeoJsonLayer {
        return new GeoJsonLayer({
            id,
            data,
            filled: false,
            stroked: true,
            pickable: false,
            lineWidthUnits: 'pixels',
            lineCapRounded: true,
            lineJointRounded: true,
            getLineColor: lineColor,
            getLineWidth: lineWidth,
            parameters: FLAT_2D_PARAMETERS,
        });
    }

    private buildLayers(): Layer[] {
        const layers: Layer[] = [];
        const hasCountries = Boolean(this.mapData && this.countries.length > 0);
        const maskActive = Boolean(this.useOceanMask && this.hasStencilBuffer && hasCountries);

        if (hasCountries && this.mapData) {
            layers.push(
                new GeoJsonLayer({
                    id: 'icv-land-fill',
                    data: this.mapData,
                    filled: true,
                    stroked: false,
                    pickable: false,
                    getFillColor: this.styles.baseFillColor,
                    parameters: maskActive ? LAND_STENCIL_WRITE_PARAMETERS : FLAT_2D_PARAMETERS,
                }),
            );
        }

        if (this.gridLayerData && this.gridLayerData.length > 0 && this.opacity > 0) {
            layers.push(
                new SolidPolygonLayer({
                    id: 'icv-grid-cells',
                    data: this.gridLayerData as unknown as never[],
                    filled: true,
                    extruded: false,
                    wireframe: false,
                    pickable: false,
                    _normalize: false,
                    positionFormat: 'XY',
                    opacity: this.opacity,
                    parameters: maskActive ? LAND_STENCIL_CLIP_PARAMETERS : FLAT_2D_PARAMETERS,
                }),
            );
        }

        if (hasCountries && this.mapData) {
            layers.push(
                this.createBorderLayer(
                    'icv-country-borders',
                    this.mapData,
                    this.styles.baseStrokeColor,
                    this.styles.strokeWidth,
                ),
            );
        }

        if (this.hoveredFeatures) {
            layers.push(
                this.createBorderLayer(
                    'icv-country-hover-highlight',
                    this.hoveredFeatures,
                    this.styles.hoverStrokeColor,
                    this.styles.hoverStrokeWidth,
                ),
            );
        }

        if (this.selectedFeatures) {
            layers.push(
                this.createBorderLayer(
                    'icv-country-selected-highlight',
                    this.selectedFeatures,
                    this.styles.activeStrokeColor,
                    this.styles.activeStrokeWidth,
                ),
            );
        }

        if (this.points.length > 0) {
            const hasStroked = this.points.some((p) => (p.strokeWidth ?? 0) > 0 && p.strokeColor);
            layers.push(
                new ScatterplotLayer<MapPointDatum>({
                    id: 'icv-point-outer',
                    data: this.points,
                    pickable: false,
                    radiusUnits: 'pixels',
                    filled: true,
                    stroked: hasStroked,
                    lineWidthUnits: 'pixels',
                    antialiasing: true,
                    getPosition: (d) => [d.lng, d.lat],
                    getRadius: (d) => d.radiusPx,
                    getFillColor: (d) => d.fillColor,
                    getLineColor: (d) => d.strokeColor ?? [0, 0, 0, 0],
                    getLineWidth: (d) => d.strokeWidth ?? 0,
                    parameters: FLAT_2D_PARAMETERS,
                }),
            );
        }

        if (this.labels.length > 0) {
            layers.push(
                new TextLayer<MapLabelDatum>({
                    id: 'icv-point-labels',
                    data: this.labels,
                    pickable: false,
                    getPosition: (d) => [d.lng, d.lat],
                    getText: (d) => d.text,
                    getSize: 12,
                    sizeUnits: 'pixels',
                    getPixelOffset: [8, -12],
                    getTextAnchor: 'start',
                    getAlignmentBaseline: 'center',
                    background: true,
                    getBackgroundColor: [255, 255, 255, 92],
                    backgroundPadding: [6, 2, 6, 2],
                    getBorderColor: [0, 0, 0, 20],
                    getBorderWidth: 1,
                    getColor: [0, 0, 0, 255],
                    fontFamily: 'system-ui, -apple-system, sans-serif',
                    characterSet: 'auto',
                    parameters: FLAT_2D_PARAMETERS,
                }),
            );
        }

        return layers;
    }

    public render(): void {
        if (this.isDisposed || !this.deck || !this.camera) return;

        const { camera } = this;
        const views = camera.isEquirectangular ? this.orthoView : this.mercatorView;
        const viewState = camera.isEquirectangular
            ? {
                  target: [camera.longitude, camera.latitude, 0] as [number, number, number],
                  zoomX: camera.orthoZoomX,
                  zoomY: camera.orthoZoomY,
                  minZoom: -10,
                  maxZoom: 30,
              }
            : {
                  longitude: camera.longitude,
                  latitude: camera.latitude,
                  zoom: camera.deckMercatorZoom,
                  pitch: 0,
                  bearing: 0,
                  minZoom: -10,
                  maxZoom: 24,
              };

        if (this.colorsDirty) {
            this.colorsDirty = false;
            this.rebuildColorBuffer();
            this.layersDirty = true;
        }

        if (this.layersDirty) {
            this.cachedLayers = this.buildLayers();
            this.layersDirty = false;
            this.deck.setProps({
                width: camera.width,
                height: camera.height,
                views,
                viewState,
                layers: this.cachedLayers,
            });
            return;
        }

        // Camera-only frame: update viewport/viewState without rebuilding or diffing layers.
        this.deck.setProps({
            width: camera.width,
            height: camera.height,
            views,
            viewState,
        });
    }

    public override dispose(): void {
        if (this.isDisposed) return;
        this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
        if (this.deck) {
            this.deck.finalize();
            this.deck = null;
        }
        this.hoveredFeatures = null;
        this.selectedFeatures = null;
        this.cachedLayers = [];
        this.positionDescriptor = null;
        this.indexDescriptor = null;
        this.colorDescriptor = null;
        this.gridLayerData = null;
        super.dispose();
    }
}
