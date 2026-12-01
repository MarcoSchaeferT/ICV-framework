import { useEffect } from 'react';
import * as d3 from 'd3';
import 'd3-transition';

/**
 * Parameters for the {@link useMapTransition} hook.
 *
 * @example
 * ```ts
 * const transition: UseMapTransitionParams = {
 *   map: null,
 *   L: null,
 *   isEnabled: true,
 *   selectionObj: {
 *     geometry: { type: "Point", coordinates: [13.405, 52.52] },
 *     properties: { country: "Germany" },
 *   },
 *   latitude: 52.52,
 *   longitude: 13.405,
 *   duration: 1800,
 *   updateCoordinates: () => undefined,
 * };
 * ```
 */
export interface UseMapTransitionParams {
    /** Target Leaflet map instance */
    map: L.Map | null;
    /** Imported Leaflet module instance */
    L: typeof import('leaflet') | null;
    /** Flag to enable or bypass animated coordinate transitions */
    isEnabled: boolean;
    /** GeoJSON selection feature triggering the transition upon change */
    selectionObj: { geometry: GeoJSON.Geometry; properties: Record<string, any> };
    /** Current map viewport latitude in degrees */
    latitude: number;
    /** Current map viewport longitude in degrees */
    longitude: number;
    /** Transition animation duration in milliseconds (e.g. 1800 ms) */
    duration: number;
    /** Callback synchronizing final React coordinate state when the transition completes */
    updateCoordinates: (lat: number, lng: number, zoom: number) => void;
    /** Optional custom resolver returning the target center point for non-standard geometries */
    resolveCenter?: (selectionObj: any) => { lat: number; lng: number } | null;
    /** Optional hook triggered when transition starts (sets transition guards) */
    onTransitionStart?: () => void;
    /** Optional hook triggered when transition completes */
    onTransitionEnd?: () => void;
}

/**
 * Animates map coordinate transitions using a parabolic bell-curve velocity profile.
 *
 * Accelerates smoothly from rest, reaches peak flight speed at the midpoint of the trajectory,
 * and brakes smoothly to a stop at the target coordinates without altering the map zoom level.
 *
 * @param params - Configuration including map instance, selection object, duration, and transition callbacks.
 *
 * @example
 * ```tsx
 * useMapTransition({
 *   map,
 *   L,
 *   isEnabled: true,
 *   selectionObj: countryFeature,
 *   latitude: 9.7,
 *   longitude: 52.0,
 *   duration: 1800,
 *   updateCoordinates: (lat, lng, z) => setCoords({ lat, lng, zoom: z }),
 *   onTransitionStart: () => { gridTransitionRef.current = true; },
 *   onTransitionEnd: () => { gridTransitionRef.current = false; },
 * });
 * ```
 */
export function useMapTransition({
    map,
    L,
    isEnabled,
    selectionObj,
    latitude,
    longitude,
    duration,
    updateCoordinates,
    resolveCenter,
    onTransitionStart,
    onTransitionEnd,
}: UseMapTransitionParams): void {
    useEffect(() => {
        if (!map || !isEnabled || !selectionObj) return;

        let curCenter: { lat: number; lng: number } | null = null;

        // Use custom resolver if provided, otherwise fall back to L.geoJSON bounds
        if (resolveCenter) {
            curCenter = resolveCenter(selectionObj);
        }
        if (!curCenter && L && selectionObj?.properties?.name !== '') {
            const geometry = selectionObj.geometry;
            if (geometry?.type === 'Polygon' || geometry?.type === 'MultiPolygon') {
                curCenter = L.geoJSON(geometry as any).getBounds().getCenter();
            }
        }

        if (!curCenter || curCenter.lat === undefined || curCenter.lng === undefined) return;

        // Read live starting coordinates directly from Leaflet to avoid a frame-0 snap
        // if the map was panned or a previous transition was interrupted.
        const startCenter = map.getCenter();
        const startLat = Number.isFinite(startCenter.lat) ? startCenter.lat : latitude;
        const startLng = Number.isFinite(startCenter.lng) ? startCenter.lng : longitude;

        const targetLat = curCenter.lat;
        const targetLng = curCenter.lng;
        const angularDistance = Math.hypot(targetLat - startLat, targetLng - startLng);

        // Skip animation if the camera is already at the target position
        if (angularDistance < 0.01) return;

        // Scale duration adaptively with flight distance so short hops feel snappy
        // while cross-continental flights use the full configured duration.
        const distanceFactor = Math.min(1, Math.max(0.35, angularDistance / 90));
        const effectiveDuration = Math.round(duration * distanceFactor);

        const container = map.getContainer();
        const target =
            container.querySelector<HTMLCanvasElement>('canvas.deck-grid-layer-canvas') ??
            container.querySelector<HTMLCanvasElement>('canvas') ??
            container;
        const canvas = d3.select(target);
        const interpolateLat = d3.interpolateNumber(startLat, targetLat);
        const interpolateLong = d3.interpolateNumber(startLng, targetLng);

        let isTransitionActive = false;

        const finishTransition = (finalLat: number, finalLng: number) => {
            if (!isTransitionActive) return;
            isTransitionActive = false;
            onTransitionEnd?.();
            updateCoordinates(finalLat, finalLng, map.getZoom());
        };

        // Allow direct user gestures (wheel/drag/touch) to interrupt the camera flight cleanly
        const handleUserInterrupt = () => {
            if (!isTransitionActive) return;
            canvas.interrupt();
            const current = map.getCenter();
            finishTransition(current.lat, current.lng);
        };

        container.addEventListener('wheel', handleUserInterrupt, { passive: true });
        container.addEventListener('pointerdown', handleUserInterrupt, { passive: true });
        container.addEventListener('touchstart', handleUserInterrupt, { passive: true });

        canvas
            .interrupt()
            .transition()
            .duration(effectiveDuration)
            .ease(d3.easeLinear)
            .on('start', () => {
                isTransitionActive = true;
                onTransitionStart?.();
            })
            .on('interrupt', () => {
                if (!isTransitionActive) return;
                const current = map.getCenter();
                finishTransition(current.lat, current.lng);
            })
            .on('end', () => {
                finishTransition(targetLat, targetLng);
            })
            .tween('coordinates', () => {
                // Gaussian bell curve centered at t = 0.5 for instantaneous coordinate flight speed:
                // gaussT(0) = 0 (accelerate smoothly from rest)
                // gaussT(0.5) = 1 (peak flight speed at midpoint)
                // gaussT(1) = 0 (brake smoothly to target)
                const width = 0.06;
                const edgeOffset = Math.exp(-0.25 / width);
                const gaussT = (x: number): number =>
                    Math.max(0, Math.exp(-((x - 0.5) * (x - 0.5)) / width) - edgeOffset);

                // Precompute normalized cumulative integral of gaussT(x) over [0, 1]:
                // coordProgress(t) = ∫_0^t gaussT(u) du / ∫_0^1 gaussT(u) du
                const SAMPLES = 200;
                const cumulative = new Float64Array(SAMPLES + 1);
                for (let i = 1; i <= SAMPLES; i++) {
                    const u0 = (i - 1) / SAMPLES;
                    const u1 = i / SAMPLES;
                    const uMid = (u0 + u1) * 0.5;
                    cumulative[i] =
                        cumulative[i - 1] +
                        ((u1 - u0) / 6) * (gaussT(u0) + 4 * gaussT(uMid) + gaussT(u1));
                }
                const totalArea = cumulative[SAMPLES] || 1;

                return (t: number) => {
                    const clampedT = Math.max(0, Math.min(1, t));
                    const scaled = clampedT * SAMPLES;
                    const idx = Math.min(SAMPLES - 1, Math.floor(scaled));
                    const frac = scaled - idx;
                    const coordProgress =
                        (cumulative[idx] + frac * (cumulative[idx + 1] - cumulative[idx])) /
                        totalArea;

                    const newLat = interpolateLat(coordProgress);
                    const newLong = interpolateLong(coordProgress);

                    // Pan coordinates directly without touching zoom level
                    map.panTo([newLat, newLong], { animate: false });
                };
            });

        return () => {
            container.removeEventListener('wheel', handleUserInterrupt);
            container.removeEventListener('pointerdown', handleUserInterrupt);
            container.removeEventListener('touchstart', handleUserInterrupt);
            canvas.interrupt();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectionObj]);
}

