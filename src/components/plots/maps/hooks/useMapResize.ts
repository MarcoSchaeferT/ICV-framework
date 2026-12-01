import { useEffect, useRef } from 'react';
import { useSwapyGridContext } from '@/components/layout/SwapyGridContext';
import type { MapDimensions } from '../types';

/**
 * Parameters for the {@link useMapResize} hook.
 *
 * @example
 * ```ts
 * import type { UseMapResizeParams } from "@/framework";
 *
 * const resize: UseMapResizeParams = {
 *   map: null,
 *   dimensions: { width: 960, height: 640 },
 * };
 * ```
 */
export interface UseMapResizeParams {
    /** Target Leaflet map instance */
    map: L.Map | null;
    /** Current container dimensions containing width and height in pixels */
    dimensions: MapDimensions;
}

/**
 * Recalculates Leaflet map viewport dimensions when container dimensions change
 * or after a Swapy drag/swap animation completes.
 *
 * Employs a 100 ms debounce timer to coalesce rapid resize events (e.g. window
 * resizing or grid card resizing) before calling `map.invalidateSize()`. After
 * Swapy swaps or drops complete, waits for Swapy's FLIP transform animation to
 * clear inline transforms on descendant panes and forces a non-animated view
 * reset so Leaflet's cached `_mapPane` transform and mouse coordinate mapping
 * stay aligned.
 *
 * @param params - Object containing Leaflet map instance and container dimensions.
 *
 * @remarks
 * Swapy animates descendant `HTMLElement` inline `transform` styles during a
 * swap and resets them to `""` on completion, which clears `.leaflet-map-pane`'s
 * `translate3d(...)` while Leaflet's internal `_leaflet_pos` still holds the
 * pre-swap offset. Calling `invalidateSize` followed by `setView(..., { animate: false, reset: true })`
 * after the animation settles restores exact pointer-to-coordinate alignment.
 *
 * @example
 * ```tsx
 * import { useMap } from "react-leaflet";
 * import { useMapResize, type MapDimensions } from "@/framework";
 *
 * // Render below a React-Leaflet MapContainer with dimensions from the card.
 * function MapResizeSync({ dimensions }: { dimensions: MapDimensions }) {
 *   const map = useMap();
 *   useMapResize({ map, dimensions });
 *   return null;
 * }
 * ```
 */
export function useMapResize({ map, dimensions }: UseMapResizeParams): void {
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const { swapVersion, swapAnimationDurationMs } = useSwapyGridContext();

    useEffect(() => {
        if (!map) return;
        if (dimensions.width && dimensions.height) {
            if (timer.current !== null) {
                clearTimeout(timer.current);
            }
            timer.current = setTimeout(() => {
                timer.current = null;
                if (!map.getContainer()?.isConnected) return;
                map.invalidateSize({ animate: false });
            }, 100);
        }
        return () => {
            if (timer.current !== null) {
                clearTimeout(timer.current);
                timer.current = null;
            }
        };
    }, [dimensions, map]);

    useEffect(() => {
        if (!map || swapVersion === 0) return;

        let rafId: number | null = null;
        const syncAfterSwap = () => {
            rafId = requestAnimationFrame(() => {
                rafId = null;
                if (!map.getContainer()?.isConnected) return;
                const center = map.getCenter();
                const zoom = map.getZoom();
                map.invalidateSize({ animate: false, pan: false });
                map.setView(center, zoom, {
                    animate: false,
                    reset: true,
                } as L.ZoomPanOptions & { reset?: boolean });
            });
        };

        const settleTimer = setTimeout(syncAfterSwap, swapAnimationDurationMs + 80);

        return () => {
            clearTimeout(settleTimer);
            if (rafId !== null) {
                cancelAnimationFrame(rafId);
            }
        };
    }, [map, swapVersion, swapAnimationDurationMs]);
}
