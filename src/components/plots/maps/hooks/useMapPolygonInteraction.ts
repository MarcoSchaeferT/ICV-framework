import { useEffect, useRef, type RefObject } from 'react';
import type * as GEOjson from 'geojson';
import type { MapGridRenderer, MapPointDatum } from '../deck/MapRendererTypes';

/**
 * Parameters for the {@link useMapPolygonInteraction} pointer hit-testing hook.
 */
export interface UseMapPolygonInteractionParams {
    /** Target Leaflet map instance receiving pointer events. */
    map: L.Map | null;
    /** Ref pointing to the active deck.gl or Canvas 2D renderer instance. */
    rendererRef: RefObject<MapGridRenderer | null>;
    /** Locale suffix used for translated GeoJSON country name properties. @defaultValue 'en' */
    locale?: string;
    /** Suppresses country click selection while preserving hover behavior. @defaultValue false */
    disableClick?: boolean;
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
}

/**
 * Manages Leaflet `mousemove`, `mouseout`, and `click` pointer interactions for
 * country-polygon hit testing and highlight updates on a {@link MapGridRenderer}.
 *
 * @remarks
 * Queries `renderer.getHoveredCountryId()` as the single source of truth so
 * reloading `mapData` (`renderer.setCountriesData(...)`, which resets the
 * hovered country ID to `-1`) never leaves stale hover state in a closure.
 *
 * @param params - Leaflet map instance, renderer ref, and interaction callbacks.
 */
export function useMapPolygonInteraction({
    map,
    rendererRef,
    locale = 'en',
    disableClick = false,
    onSelectCountry,
    onClickBackground,
    onClickPoint,
    onHoverCountry,
    onHoverLeave,
}: UseMapPolygonInteractionParams): void {
    const interactionRef = useRef({
        locale,
        disableClick,
        onSelectCountry,
        onClickBackground,
        onClickPoint,
        onHoverCountry,
        onHoverLeave,
    });

    useEffect(() => {
        interactionRef.current = {
            locale,
            disableClick,
            onSelectCountry,
            onClickBackground,
            onClickPoint,
            onHoverCountry,
            onHoverLeave,
        };
    });

    useEffect(() => {
        if (!map) return;

        const clearHover = (renderer: MapGridRenderer | null) => {
            const container = map.getContainer?.();
            if (container?.style) container.style.cursor = '';
            if (renderer && renderer.getHoveredCountryId() !== -1) {
                renderer.setHoveredCountry(-1);
                interactionRef.current.onHoverLeave?.();
            }
        };

        const handleMouseMove = (e: L.LeafletMouseEvent) => {
            const renderer = rendererRef.current;
            if (!renderer) return;

            const pointHit = interactionRef.current.onClickPoint
                ? renderer.hitTestPoint(e.latlng.lat, e.latlng.lng, map)
                : null;
            const hit = renderer.hitTest(e.latlng.lat, e.latlng.lng);

            if (hit) {
                const container = map.getContainer?.();
                if (container?.style) container.style.cursor = 'pointer';
                const previousHoveredId = renderer.getHoveredCountryId();
                renderer.setHoveredCountry(hit.id);

                if (hit.id !== previousHoveredId) {
                    const feature = hit.feature;
                    const props = feature.properties || {};
                    const interaction = interactionRef.current;
                    const translated =
                        props[`NAME_${interaction.locale}`] ||
                        props[`name_${interaction.locale}`] ||
                        hit.name ||
                        '';

                    interaction.onHoverCountry?.(translated, feature, e);
                }
            } else {
                clearHover(renderer);
                if (pointHit) {
                    const container = map.getContainer?.();
                    if (container?.style) container.style.cursor = 'pointer';
                }
            }
        };

        const handleMouseOut = () => {
            clearHover(rendererRef.current);
        };

        const handleClick = (e: L.LeafletMouseEvent) => {
            const interaction = interactionRef.current;
            if (interaction.disableClick) return;
            const renderer = rendererRef.current;
            if (!renderer) return;

            if (interaction.onClickPoint) {
                const pointHit = renderer.hitTestPoint(e.latlng.lat, e.latlng.lng, map);
                if (pointHit) {
                    interaction.onClickPoint(pointHit, e);
                    return;
                }
            }

            const hit = renderer.hitTest(e.latlng.lat, e.latlng.lng);
            if (hit) {
                renderer.setSelectedCountry(hit.id);
                interaction.onSelectCountry?.(hit.code, hit.feature);
            } else if (interaction.onClickBackground) {
                renderer.setSelectedCountry(-1);
                interaction.onClickBackground();
            }
        };

        map.on('mousemove', handleMouseMove);
        map.on('mouseout', handleMouseOut);
        map.on('click', handleClick);

        return () => {
            const container = map.getContainer?.();
            if (container?.style) container.style.cursor = '';
            map.off('mousemove', handleMouseMove);
            map.off('mouseout', handleMouseOut);
            map.off('click', handleClick);
        };
    }, [map, rendererRef]);
}
