/**
 * Canvas 2D fallback implementation of {@link MapGridRenderer}.
 *
 * @remarks
 * Used automatically when WebGL2 is disabled or unavailable (for example in
 * security-hardened browser profiles). Mirrors the deck.gl render order:
 * 1. Ocean / background fill
 * 2. Country polygon fills
 * 3. Optional even-odd land clip + viewport-culled grid quads
 * 4. Country borders and hover/selected highlights
 */
import { BaseGridRenderer } from './BaseGridRenderer';
import {
    buildColorLookupTable,
    projectMercatorLatitude,
    valueToLutIndex,
} from './mapGeometry';
import type { ColorRGBA, CountryRecord, GridCellBuffers, MapViewportSize } from './MapRendererTypes';

function rgbaToCss([r, g, b, a]: ColorRGBA): string {
    return a >= 255 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${(a / 255).toFixed(4)})`;
}

/** Construction options for {@link Canvas2DGridRenderer}. */
export interface Canvas2DGridRendererOptions {
    /** Canvas element rendered via a standard 2D rendering context. */
    canvas: HTMLCanvasElement;
    /** Enables fallback diagnostics. */
    debug?: boolean;
}

/**
 * Zero-WebGL 2D canvas renderer sharing the exact {@link MapGridRenderer}
 * contract and Leaflet camera synchronization as {@link DeckGridRenderer}.
 */
export class Canvas2DGridRenderer extends BaseGridRenderer {
    public readonly backend = 'canvas2d' as const;

    private readonly ctx: CanvasRenderingContext2D | null;
    private devicePixelRatio = 1;
    private colorCssLut: string[] = [];

    constructor(options: Canvas2DGridRendererOptions) {
        super(options.canvas, Boolean(options.debug));
        this.ctx = this.canvas.getContext('2d');

        if (this.debug) {
            console.info('[Canvas2DGridRenderer] Initialized Canvas 2D fallback renderer.');
        }
    }

    protected override onGridBuffersChanged(buffers: GridCellBuffers | null): void {
        if (!buffers) {
            this.colorCssLut = [];
        }
    }

    private rebuildColorLut(): void {
        if (!this.gridBuffers || this.gridBuffers.cellCount === 0) {
            this.colorCssLut = [];
            return;
        }

        const [minValue, maxValue] = this.getEffectiveColorDomain();
        const lut = buildColorLookupTable(this.colorMap, minValue, maxValue);
        const cssColors = new Array<string>(256);
        for (let index = 0; index < 256; index++) {
            const offset = index * 4;
            cssColors[index] = rgbaToCss([
                lut[offset],
                lut[offset + 1],
                lut[offset + 2],
                lut[offset + 3],
            ]);
        }
        this.colorCssLut = cssColors;
    }

    protected override onBeforeViewportUpdate(dimensions: MapViewportSize): boolean {
        if (!this.ctx) return false;

        this.devicePixelRatio =
            (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
        const targetWidth = Math.max(1, Math.round(dimensions.width * this.devicePixelRatio));
        const targetHeight = Math.max(1, Math.round(dimensions.height * this.devicePixelRatio));

        if (this.canvas.width !== targetWidth || this.canvas.height !== targetHeight) {
            this.canvas.width = targetWidth;
            this.canvas.height = targetHeight;
        }
        this.canvas.style.width = `${dimensions.width}px`;
        this.canvas.style.height = `${dimensions.height}px`;
        return true;
    }

    private traceCountry(
        target: CanvasRenderingContext2D | Path2D,
        country: CountryRecord,
        projectX: (lng: number) => number,
        projectY: (lat: number) => number,
    ): void {
        for (const polygon of country.polygons) {
            const rings = [polygon.outer, ...polygon.holes];
            for (const ring of rings) {
                if (ring.length < 2) continue;
                target.moveTo(projectX(ring[0][1]), projectY(ring[0][0]));
                for (let index = 1; index < ring.length; index++) {
                    target.lineTo(projectX(ring[index][1]), projectY(ring[index][0]));
                }
                target.closePath();
            }
        }
    }

    private buildCountryPath2D(
        projectX: (lng: number) => number,
        projectY: (lat: number) => number,
    ): Path2D | null {
        if (typeof Path2D === 'undefined' || this.countries.length === 0) return null;
        const path = new Path2D();
        for (const country of this.countries) {
            this.traceCountry(path, country, projectX, projectY);
        }
        return path;
    }

    public render(): void {
        if (this.isDisposed || !this.ctx || !this.camera) return;

        const ctx = this.ctx;
        const camera = this.camera;
        const width = camera.width;
        const height = camera.height;
        const halfWidth = width * 0.5;
        const halfHeight = height * 0.5;

        const projectX = (lng: number): number =>
            halfWidth + (lng - camera.longitude) * camera.pixelsPerLongitudeDegree;
        const projectY = (lat: number): number =>
            camera.isEquirectangular
                ? halfHeight + (lat - camera.latitude) * camera.pixelsPerLatitudeDegree
                : halfHeight +
                  (projectMercatorLatitude(lat) - camera.referenceMercatorY) *
                      camera.pixelsPerMercatorUnit;

        ctx.save();
        ctx.setTransform(this.devicePixelRatio, 0, 0, this.devicePixelRatio, 0, 0);
        ctx.clearRect(0, 0, width, height);

        // 1. Country fills + optional shared Path2D for land clipping and borders.
        const hasCountries = this.countries.length > 0;
        const countriesPath = hasCountries ? this.buildCountryPath2D(projectX, projectY) : null;
        if (hasCountries) {
            ctx.fillStyle = rgbaToCss(this.styles.baseFillColor);
            if (countriesPath) {
                ctx.fill(countriesPath, 'evenodd');
            } else {
                ctx.beginPath();
                for (const country of this.countries) {
                    this.traceCountry(ctx, country, projectX, projectY);
                }
                ctx.fill('evenodd');
            }
        }

        // 2. Grid cells (optionally clipped to land polygons).
        if (this.gridBuffers && this.gridBuffers.cellCount > 0 && this.opacity > 0) {
            if (this.colorsDirty || this.colorCssLut.length === 0) {
                this.colorsDirty = false;
                this.rebuildColorLut();
            }

            ctx.save();
            if (this.useOceanMask && hasCountries) {
                if (countriesPath) {
                    ctx.clip(countriesPath, 'evenodd');
                } else {
                    ctx.beginPath();
                    for (const country of this.countries) {
                        this.traceCountry(ctx, country, projectX, projectY);
                    }
                    ctx.clip('evenodd');
                }
            }

            ctx.globalAlpha = this.opacity;
            const { positions, values, cellCount } = this.gridBuffers;
            const [minValue, maxValue] = this.getEffectiveColorDomain();
            const span = maxValue - minValue;
            const invSpan = span > 1e-12 ? 255 / span : 0;

            let lastFillStyle = '';
            for (let cellIndex = 0; cellIndex < cellCount; cellIndex++) {
                const cellValue = values[cellIndex];
                if (!Number.isFinite(cellValue)) continue;

                const offset = cellIndex * 8;
                const x0 = projectX(positions[offset]);
                const y0 = projectY(positions[offset + 1]);
                const x1 = projectX(positions[offset + 2]);
                const y1 = projectY(positions[offset + 3]);
                const x2 = projectX(positions[offset + 4]);
                const y2 = projectY(positions[offset + 5]);
                const x3 = projectX(positions[offset + 6]);
                const y3 = projectY(positions[offset + 7]);

                const minX = Math.min(x0, x1, x2, x3);
                const maxX = Math.max(x0, x1, x2, x3);
                const minY = Math.min(y0, y1, y2, y3);
                const maxY = Math.max(y0, y1, y2, y3);
                if (maxX < 0 || minX > width || maxY < 0 || minY > height) continue;

                const lutIndex = valueToLutIndex(cellValue, minValue, invSpan);
                const fillStyle = this.colorCssLut[lutIndex] ?? '#000000';
                if (fillStyle !== lastFillStyle) {
                    ctx.fillStyle = fillStyle;
                    lastFillStyle = fillStyle;
                }

                ctx.beginPath();
                ctx.moveTo(x0, y0);
                ctx.lineTo(x1, y1);
                ctx.lineTo(x2, y2);
                ctx.lineTo(x3, y3);
                ctx.closePath();
                ctx.fill();
            }

            ctx.restore();
        }

        // 3. Country borders.
        if (hasCountries) {
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = rgbaToCss(this.styles.baseStrokeColor);
            ctx.lineWidth = this.styles.strokeWidth;

            if (countriesPath) {
                ctx.stroke(countriesPath);
            } else {
                ctx.beginPath();
                for (const country of this.countries) {
                    this.traceCountry(ctx, country, projectX, projectY);
                }
                ctx.stroke();
            }

            const hoveredRecord = this.getHoveredCountryRecord();
            if (hoveredRecord) {
                ctx.beginPath();
                this.traceCountry(ctx, hoveredRecord, projectX, projectY);
                ctx.strokeStyle = rgbaToCss(this.styles.hoverStrokeColor);
                ctx.lineWidth = this.styles.hoverStrokeWidth;
                ctx.stroke();
            }

            const selectedRecord = this.getSelectedCountryRecord();
            if (selectedRecord) {
                ctx.beginPath();
                this.traceCountry(ctx, selectedRecord, projectX, projectY);
                ctx.strokeStyle = rgbaToCss(this.styles.activeStrokeColor);
                ctx.lineWidth = this.styles.activeStrokeWidth;
                ctx.stroke();
            }
        }

        // 4. Point/circle overlays.
        if (this.points.length > 0) {
            for (const point of this.points) {
                if (point.radiusPx <= 0) continue;
                const x = projectX(point.lng);
                const y = projectY(point.lat);
                const margin = point.radiusPx + 4;
                if (x + margin < 0 || x - margin > width || y + margin < 0 || y - margin > height) {
                    continue;
                }

                ctx.beginPath();
                ctx.arc(x, y, point.radiusPx, 0, Math.PI * 2);
                ctx.fillStyle = rgbaToCss(point.fillColor);
                ctx.fill();

                if ((point.strokeWidth ?? 0) > 0 && point.strokeColor) {
                    ctx.strokeStyle = rgbaToCss(point.strokeColor);
                    ctx.lineWidth = point.strokeWidth!;
                    ctx.stroke();
                }
            }
        }

        // 5. Text label overlays.
        if (this.labels.length > 0) {
            ctx.font = '12px system-ui, -apple-system, sans-serif';
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            for (const label of this.labels) {
                const x = projectX(label.lng);
                const y = projectY(label.lat);
                if (x < -160 || x > width + 40 || y < -40 || y > height + 40) {
                    continue;
                }

                const textMetrics = ctx.measureText(label.text);
                const padX = 6;
                const padY = 2;
                const boxX = x + 8;
                const boxY = y - 12 - 8;
                const boxW = textMetrics.width + padX * 2;
                const boxH = 16 + padY * 2;

                ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
                ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                if (typeof ctx.roundRect === 'function') {
                    ctx.roundRect(boxX, boxY, boxW, boxH, 6);
                } else {
                    ctx.rect(boxX, boxY, boxW, boxH);
                }
                ctx.fill();
                ctx.stroke();

                ctx.fillStyle = '#000000';
                ctx.fillText(label.text, boxX + padX, boxY + boxH * 0.5);
            }
        }

        ctx.restore();
    }

    public override dispose(): void {
        this.colorCssLut = [];
        super.dispose();
    }
}
