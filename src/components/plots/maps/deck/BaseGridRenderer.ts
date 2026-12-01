/**
 * Shared state, country indexing, style resolution, and interaction handling
 * inherited by {@link DeckGridRenderer} and {@link Canvas2DGridRenderer}.
 */
import type * as GEOjson from 'geojson';
import type { VisDataT } from '../types';
import {
    buildCountryRecords,
    buildGridCellBuffers,
    computeLeafletCamera,
    findCountryByName,
    hitTestCountries,
    resolvePolygonStyles,
} from './mapGeometry';
import type {
    CountryRecord,
    GridCellBuffers,
    LeafletViewportCamera,
    MapGridRenderer,
    MapLabelDatum,
    MapPointDatum,
    MapViewportSize,
    PolygonStyleOptions,
    ResolvedPolygonStyles,
} from './MapRendererTypes';

/** Default grayscale colormap used before a custom D3 color scale is supplied. */
export const DEFAULT_COLOR_MAP = (value: number): string => {
    const channel = Math.round(Math.max(0, Math.min(1, value)) * 255);
    return `rgb(${channel},${channel},${channel})`;
};

/**
 * Base class holding renderer-agnostic state and country interaction logic
 * for Leaflet grid and polygon overlay renderers.
 */
export abstract class BaseGridRenderer implements MapGridRenderer {
    public abstract readonly backend: 'deck.gl' | 'canvas2d';

    protected readonly canvas: HTMLCanvasElement;
    protected readonly debug: boolean;
    protected isDisposed = false;

    protected styles: ResolvedPolygonStyles = resolvePolygonStyles();
    protected useOceanMask = true;
    protected opacity = 1;

    protected mapData: GEOjson.FeatureCollection | null = null;
    protected countries: CountryRecord[] = [];
    protected countryById = new Map<number, CountryRecord>();
    protected hoveredCountryId = -1;
    protected selectedCountryId = -1;

    protected gridBuffers: GridCellBuffers | null = null;
    protected colorMap: (value: number) => string = DEFAULT_COLOR_MAP;
    protected colorMinOverride: number | undefined;
    protected colorMaxOverride: number | undefined;
    protected colorsDirty = true;

    protected points: MapPointDatum[] = [];
    protected labels: MapLabelDatum[] = [];

    protected camera: LeafletViewportCamera | null = null;

    constructor(canvas: HTMLCanvasElement, debug = false) {
        this.canvas = canvas;
        this.debug = debug;
        this.canvas.style.backgroundColor = this.styles.backgroundColorCss;
    }

    /** Called when visual props or geometry change so subclasses can invalidate cached passes. */
    protected onVisualStateInvalidated(): void {}

    /** Called after {@link setCountriesData} rebuilds the country lookup tables. */
    protected onCountriesChanged(): void {}

    /** Called after hovered or selected country IDs change. */
    protected onHighlightChanged(): void {}

    /** Called after {@link setGridBuffers} updates the active binary cell buffers. */
    protected onGridBuffersChanged(_buffers: GridCellBuffers | null): void {}

    /** Called after {@link setColorMap} updates the active colormap or domain overrides. */
    protected onColorMapChanged(): void {}

    /** Called before {@link updateViewport} computes camera parameters; returning `false` aborts the update. */
    protected onBeforeViewportUpdate(_dimensions: MapViewportSize): boolean {
        return true;
    }

    protected getHoveredCountryRecord(): CountryRecord | undefined {
        return this.hoveredCountryId > 0 && this.hoveredCountryId !== this.selectedCountryId
            ? this.countryById.get(this.hoveredCountryId)
            : undefined;
    }

    protected getSelectedCountryRecord(): CountryRecord | undefined {
        return this.selectedCountryId > 0
            ? this.countryById.get(this.selectedCountryId)
            : undefined;
    }

    protected getEffectiveColorDomain(): [number, number] {
        return [
            this.colorMinOverride ?? this.gridBuffers?.minValue ?? 0,
            this.colorMaxOverride ?? this.gridBuffers?.maxValue ?? 1,
        ];
    }

    public setStyles(styles: PolygonStyleOptions): void {
        this.styles = resolvePolygonStyles(styles);
        this.canvas.style.backgroundColor = this.styles.backgroundColorCss;
        this.onVisualStateInvalidated();
    }

    public setCountriesData(mapData: GEOjson.FeatureCollection | null): void {
        this.mapData = mapData?.features?.length ? mapData : null;
        this.countries = buildCountryRecords(this.mapData);
        this.countryById = new Map(this.countries.map((country) => [country.id, country]));
        this.hoveredCountryId = -1;
        this.selectedCountryId = -1;
        this.onCountriesChanged();
        this.onVisualStateInvalidated();

        if (this.debug) {
            console.info(`[${this.backend}] Loaded ${this.countries.length} countries.`);
        }
    }

    public setOpacity(opacity: number): void {
        const nextOpacity = Math.max(0, Math.min(1, opacity));
        if (nextOpacity === this.opacity) return;
        this.opacity = nextOpacity;
        this.onVisualStateInvalidated();
    }

    public setUseOceanMask(useOceanMask: boolean): void {
        if (useOceanMask === this.useOceanMask) return;
        this.useOceanMask = useOceanMask;
        this.onVisualStateInvalidated();
    }

    public setPointsData(points: MapPointDatum[]): void {
        if (this.points === points) return;
        this.points = points;
        this.onVisualStateInvalidated();
    }

    public setLabelsData(labels: MapLabelDatum[]): void {
        if (this.labels === labels) return;
        this.labels = labels;
        this.onVisualStateInvalidated();
    }

    public hitTestPoint(lat: number, lng: number, map: L.Map): MapPointDatum | null {
        if (this.points.length === 0) return null;
        const targetPt = map.latLngToContainerPoint([lat, lng]);
        for (let i = this.points.length - 1; i >= 0; i--) {
            const point = this.points[i];
            if (!(point.interactive ?? point.payload !== undefined)) continue;
            const pointPt = map.latLngToContainerPoint([point.lat, point.lng]);
            const dx = targetPt.x - pointPt.x;
            const dy = targetPt.y - pointPt.y;
            if (dx * dx + dy * dy <= point.radiusPx * point.radiusPx) {
                return point;
            }
        }
        return null;
    }

    public hitTest(lat: number, lng: number): CountryRecord | null {
        return hitTestCountries(this.countries, lat, lng);
    }

    public getHoveredCountryId(): number {
        return this.hoveredCountryId;
    }

    public setHoveredCountry(id: number): void {
        if (id === this.hoveredCountryId) return;
        this.hoveredCountryId = id;
        this.onHighlightChanged();
        this.onVisualStateInvalidated();
        this.render();
    }

    public setHoveredCountryByName(name: string): void {
        const country = findCountryByName(this.countries, name);
        this.setHoveredCountry(country?.id ?? -1);
    }

    public setSelectedCountry(id: number): void {
        if (id === this.selectedCountryId) return;
        this.selectedCountryId = id;
        this.onHighlightChanged();
        this.onVisualStateInvalidated();
        this.render();
    }

    public setSelectedCountryByName(name: string): void {
        const country = findCountryByName(this.countries, name);
        this.setSelectedCountry(country?.id ?? -1);
    }

    public setData(
        gridData: Map<number, VisDataT>,
        cellSize: { lat: number; lng: number },
    ): void {
        if (gridData.size === 0) {
            this.setGridBuffers(null);
            return;
        }
        this.setGridBuffers(buildGridCellBuffers(gridData, cellSize));
    }

    public setGridBuffers(buffers: GridCellBuffers | null): void {
        const nextBuffers = buffers && buffers.cellCount > 0 ? buffers : null;
        this.gridBuffers = nextBuffers;
        this.colorsDirty = nextBuffers !== null;
        this.onGridBuffersChanged(nextBuffers);
        this.onVisualStateInvalidated();
    }

    public setColorMap(
        colorMap: (value: number) => string,
        minFeature?: number,
        maxFeature?: number,
    ): void {
        if (
            this.colorMap === colorMap &&
            this.colorMinOverride === minFeature &&
            this.colorMaxOverride === maxFeature
        ) {
            return;
        }
        this.colorMap = colorMap;
        this.colorMinOverride = minFeature;
        this.colorMaxOverride = maxFeature;
        this.colorsDirty = true;
        this.onColorMapChanged();
        this.onVisualStateInvalidated();
    }

    public updateViewport(
        map: L.Map,
        dimensions: MapViewportSize,
        isEquirectangular = true,
    ): void {
        if (this.isDisposed || dimensions.width <= 0 || dimensions.height <= 0) return;
        if (!this.onBeforeViewportUpdate(dimensions)) return;
        this.camera = computeLeafletCamera(map, dimensions, isEquirectangular);
    }

    public abstract render(): void;

    public dispose(): void {
        this.isDisposed = true;
        this.mapData = null;
        this.countries = [];
        this.countryById.clear();
        this.gridBuffers = null;
        this.points = [];
        this.labels = [];
        this.camera = null;
    }
}
