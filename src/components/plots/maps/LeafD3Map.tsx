"use client";

import dynamic from "next/dynamic";
import { apiRoutes } from "@/app/api_routes";
import {
  getActiveStringFilters,
  passesStringFilters,
  isDatasetIncluded,
  type MapStringFilter,
} from "./stringFilters";
import { buildMapDatasetURL } from "./mapDatasetUrl";
import { MapLoadingFallback } from "./MapLoadingFallback";

export { passesStringFilters, isDatasetIncluded };
export type { MapStringFilter };

/**
 * Full configuration interface for a single ICV `LeafD3MapLayerComponent`
 * instance.
 *
 * Combines map viewport settings, UI control visibility, data-layer
 * toggles, interaction guards, and visual styling into one cohesive
 * props contract. Use the companion factory function
 * {@link LeafD3MapLayerProps} to create a fully-defaulted instance.
 *
 * @remarks
 * The component supports three heterogeneous data streams rendered as
 * independent visual layers:
 * 1. **Grid data** – environmental or model-prediction cells rendered by
 *    {@link useDeckGridLayer} via deck.gl (with automatic Canvas 2D fallback).
 * 2. **Presence data** – point observations (e.g. mosquito sightings or
 *    epidemiological case aggregates) rendered as D3 circles / image overlays.
 * 3. **Sequence metadata** – per-country donut charts showing
 *    taxonomic or serotype distributions (e.g. Dengue DENV-1–4).
 *
 * Client and server state are decoupled via `InterfaceContext`; set
 * `isApplyContextData` to subscribe to global context changes and
 * `isSetIntialContextDataFromComponent` to seed the context from this
 * component's defaults on mount.
 *
 * @example
 * ```tsx
 * import { apiRoutes, LeafD3MapLayerProps } from "@/framework";
 *
 * const config: LeafD3MapLayerProps = LeafD3MapLayerProps(
 *   "albopictus-habitat-map",
 *   apiRoutes.FETCH_MAP_DATA.WORLD_MAP,
 *   undefined,
 *   {
 *     defaultDatasetName: "t_2024_monthly_mean_7_ocsvm_albopictus_predictions_2023_mod_sim",
 *     defaultFeatureName: "mean",
 *     defaultFeatureColorMap: "interpolateInferno",
 *   },
 * );
 * ```
 *
 * @see {@link LeafD3MapLayerProps} (factory function)
 * @see {@link LeafD3MapLayerComponent} for the primary map component consumer.
 * @see {@link useInterfaceContext} for multi-view state context synchronization.
 * @see {@link useDeckGridLayer} for the active spatial grid and polygon layer.
 * @see {@link useGetJSONData} for API payload fetching and LRU caching.
 * @see {@link useGridDataParser} for geometry indexing.
 */
export interface LeafD3MapLayerProps {
  /** Unique DOM id for the root `<svg>` / chart container. Must be page-unique when multiple maps coexist. */
  chartName: string;
  /** URL (or GeoJSON object) for the base political boundary map (e.g. world countries). */
  mapDataURL: any;
  /** URL (or raw data) for the primary analytical dataset rendered as the grid layer. */
  dataURL: any;
  /** Initial map centre as `[latitude, longitude]`. */
  center: [number, number];
  /** Initial zoom level. Clamped to `[MIN_ZOOM, MAX_ZOOM]` at runtime. */
  zoom: number;

  /**
   * UI control visibility and defaults for the settings panel overlay.
   *
   * @remarks
   * All boolean `is*` flags toggle the **visibility** of the respective
   * control widget. The `default*` strings set the initial value for
   * dropdowns and are reconciled with the global `InterfaceContext`
   * on mount.
   */
  mapUIsettings: {
    /**
     * Whether the settings panel starts expanded.
     * @defaultValue true
     */
    areSettingsOpen?: boolean;
    /** Whether a button for showing and hiding map controls is rendered. @defaultValue true */
    isSettingsToggleVisible?: boolean;
    /**
     * Enable a CSS opacity+scale transition when toggling the settings panel.
     * @defaultValue false
     */
    isSettingsBlendAnimation?: boolean;
    /**
     * If `true`, show the setting for automatic control-panel hiding.
     * @defaultValue false
     */
    isAutoHideSettingsToggle?: boolean;
    /** Show the longitude range slider. */
    isLongitudeSlider: boolean;
    /** Show the latitude range slider. */
    isLatitudeSlider: boolean;
    /** Show the zoom range slider. */
    isZoomSlider: boolean;
    /**
     * Show the lat/lng/zoom numeric overlay in the lower-left corner.
     * @defaultValue true
     */
    isLatLngZoomOverlay?: boolean;
    /** Show the color-map palette dropdown (e.g. Inferno, Viridis, RdBu). */
    isColorMapSelectionDropdown: boolean;
    /** Show the feature / variable selection dropdown. */
    isFeatureSelectionDropdown: boolean;
    /** Show the dataset selection dropdown. */
    isDatasetSelectionDropdown: boolean;
    /** Show the country selection dropdown (plain text list). */
    isCountrySelectionDropdown: boolean;
    /**
     * When `true`, selecting a country from the dropdown also flies the map
     * viewport to the selected country's bounding box.
     */
    isCountrySelectionDropdownMapBased: boolean;
    /**
     * When `true`, the component ignores `selectedCountry` updates from
     * `InterfaceContext`. Useful when two maps share a context but need
     * independent country selections.
     */
    isDoNotApplyCountryFromContext: boolean;
    /** Show the date-range picker (calendar popover). */
    isDatePicker: boolean;
    /** Show the distance scale-bar legend in the lower-left corner. */
    isDistanceLegend: boolean;
    /** Show the continuous colour-map legend in the lower-right corner. */
    isColorMapLegend: boolean;
    /**
     * Include filter for dataset keys. Only datasets whose key contains at
     * least one of these substrings are shown in the dropdown.
     * An empty string or empty array means "show all".
     */
    filterStringForAvailableDatasetInclude: MapStringFilter;
    /**
     * Exclude filter for dataset keys. Datasets whose key contains at least
     * one of these substrings are hidden from the dropdown.
     * An empty string or empty array disables the filter.
     * @defaultValue "?"
     */
    filterStringForAvailableDatasetExclude: MapStringFilter;
    /**
     * If set, only features (column names) containing at least one of these
     * substrings are shown in the feature dropdown. Useful for monthly
     * prediction columns like `"prob_"` or `"mean_"`.
     * An empty string or empty array means "show all".
     */
    filterStringForAvailableFeature: MapStringFilter;
    /**
     * Database relation name of the initially selected dataset, or an array of
     * candidate names checked in priority order (first available is selected).
     */
    defaultDatasetName: MapStringFilter;
    /** Column name of the initially selected feature / variable. */
    defaultFeatureName: string;
    /**
     * Activates the specialized epidemiology view mode. In this mode the map
     * reads aggregated state-level incidence data, renders SVG circles instead of
     * a raster grid, and supports country/sub-region aggregation toggles.
     * @defaultValue false
     * @internal
     */
    inCovidDataView?: boolean;
    /** Fully-resolved API URL for the default dataset (auto-populated by the factory). */
    defaultDatasetURL: string;
    /**
     * D3 interpolator key used as the default color map.
     * @defaultValue "interpolateInferno"
     */
    defaultFeatureColorMap: string;
    /** Enable the presence-data layer toggle checkbox in the UI. */
    isPresenceData: boolean;
    /** Whether the presence-data layer is initially checked (active). */
    isPresenceDataChecked: boolean;
    /**
     * CSS colour string for presence-data point markers.
     * Falls back to `"rgb(239, 23, 23)"` (red) when empty.
     */
    presenceDataColor: string;
    /** Enable the sequence-metadata (donut chart) layer toggle in the UI. */
    isSequenceMetaData: boolean;
    /** Whether the sequence-metadata layer is initially checked (active). */
    isSequenceMetaDataChecked: boolean;
    /**
     * Base diameter (in pixels) of per-country donut charts.
     * Actual rendered size is scaled by a `d3.scaleSqrt` based on sample count.
     * @defaultValue 50
     */
    defaultDonutSize: number;
    /**
     * Initial opacity of the deck.gl grid and presence-marker overlays.
     * Range: `[0, 1]`.
     * @defaultValue 0.85
     */
    defaultLayerOpacity: number;
    /**
     * Request country-level aggregation (`aggregation_level=0`) from the API.
     * Mutually exclusive with `isSubregionLevelData` unless both are active
     * (in which case no aggregation filter is appended).
     */
    isCountryLevelData?: boolean;
    /**
     * Request sub-region-level aggregation (`aggregation_level=1`) from the API.
     * Auto-toggled at runtime when zoom crosses `zoomBreakpoint` in epidemiology view.
     */
    isSubregionLevelData?: boolean;
    /**
     * Show country-level / sub-region-level checkboxes for data filtering.
     * Only meaningful in epidemiology view mode.
     */
    dataFilteringCheckboxes?: boolean;
  };

  /**
   * Guards to selectively disable user interaction with the Leaflet map.
   *
   * @remarks
   * Useful for "thumbnail" or "preview" map instances embedded inside
   * showcase cards where pan/zoom should be locked.
   */
  mapInteractions: {
    /** Disable mouse dragging (pan). @defaultValue false */
    disableMouse?: boolean;
    /** Disable scroll-wheel zoom. @defaultValue false */
    disableScroll?: boolean;
    /** Disable click-to-select on polygons and grid cells. @defaultValue false */
    disableClick?: boolean;
  };

  /**
   * Feature flags controlling which data layers the component should
   * fetch and render.
   */
  mapDataSets: {
    /** Fetch and render the spatial grid on the Leaflet deck.gl (or Canvas 2D fallback) overlay. */
    isGridData: boolean;
    /** Fetch and render point-based presence / occurrence data. */
    isPresenceData: boolean;
    /** Fetch and render per-country sequence-metadata donut charts. */
    isSequenceMetaData: boolean;
    /**
     * Fetch and render capital city name labels at high zoom levels.
     * @defaultValue true
     */
    isCityNames?: boolean;
  };

  /**
   * Leaflet `PathOptions`-compatible styling for country polygons
   * and the map background.
   */
  mapStyles: {
    /** Stroke width in pixels for country borders. @defaultValue 1.5 */
    strokeWidth: number;
    /** Hex colour for country border strokes. @defaultValue "#000000" */
    strokeColor: string;
    /** Hex colour for country polygon fills. @defaultValue "#ffffff" */
    fillColor: string;
    /** Fill opacity for country polygons. Range `[0, 1]`. @defaultValue 1 */
    fillOpacity: number;
    /** CSS background colour of the map container (ocean areas). @defaultValue "#ffffff" */
    backgroundColor: string;
    /**
     * Show the standard grid-data tooltip on mouse hover.
     * @defaultValue true
     */
    isTooltopVisible?: boolean;
    /**
     * Show a pin-style marker at the cursor position instead of the tooltip.
     * @defaultValue false
     */
    isMapMarkerTooltipVisible?: boolean;
  };

  /**
   * Subscribe to shared `InterfaceContext` state changes (dataset URL,
   * selected feature, color map, date range, country selection, etc.).
   *
   * @remarks
   * When `true`, the component synchronises its local state with the
   * global context on every relevant context change. This is the
   * primary mechanism for coordinated multi-view Vis. Interfaces.
   */
  isApplyContextData: boolean;

  /**
   * Selectively subscribe to shared visual overlays without inheriting the
   * context dataset or selected feature. Full `isApplyContextData` sync takes
   * precedence when enabled.
   */
  contextSync?: {
    /** Mirror the shared color-map selection. */
    colorMap?: boolean;
    /** Mirror the shared grid and overlay opacity. */
    layerOpacity?: boolean;
    /** Mirror presence visibility, filters, and data URL. */
    presenceData?: boolean;
    /** Mirror serotype/sequence-count visibility, filters, URL, and size. */
    sequenceMetaData?: boolean;
  };

  /**
   * If `true`, the component writes its initial local state (dataset URL,
   * feature, color map, layer opacity, etc.) into `InterfaceContext` on mount.
   * Use this on the "primary" map in a multi-view layout to seed defaults.
   */
  isSetIntialContextDataFromComponent?: boolean;

  /**
   * When `true`, this map instance broadcasts its current
   * `{ latitude, longitude, zoom }` to `InterfaceContext.mapCoords`
   * (debounced at 1 s) so other RECEIVER maps can mirror the viewport.
   */
  isSyncMapCoordsOnTheFly_SETTER?: boolean;

  /**
   * When `true`, this map instance listens to `InterfaceContext.mapCoords`
   * and updates its viewport to match the SETTER map.
   */
  isSyncMapCoordsOnTheFly_RECIEVER?: boolean;

  /**
   * Enable animated `flyTo` transitions when the global
   * `mapSelectionObj` changes (e.g. user clicks a country in another
   * view).
   */
  isApplyTransitions?: boolean;

  /**
   * Automatically fit the map viewport to the full extent of the loaded
   * GeoJSON boundaries on first render. Overrides `center` / `zoom`.
   */
  isStaticAutoFitFullSize: boolean;

  /**
   * Use a D3 equirectangular projection for distance calculations
   * instead of the default Leaflet Web-Mercator projection.
   */
  isProjection_equirectangular?: boolean;
}

/**
 * Factory function that creates a fully-defaulted {@link LeafD3MapLayerProps}
 * object.
 *
 * Every nested settings group is shallow-merged with sensible ICV defaults,
 * so callers only need to specify the overrides they care about.
 *
 * @param chartName                        - Unique chart / DOM id.
 * @param mapDataURL                       - URL for the base GeoJSON boundaries.
 * @param dataURL                          - Optional data-layer URL override.
 * @param mapUIsettings                    - Partial UI settings merged onto defaults.
 * @param mapInteractions                  - Partial interaction guards merged onto defaults.
 * @param mapDataSets                      - Partial data-layer toggles merged onto defaults.
 * @param center                           - Initial `[lat, lng]` viewport centre.
 * @param zoom                             - Initial zoom level.
 * @param mapStyles                        - Partial polygon / background styles merged onto defaults.
 * @param isStaticAutoFitFullSize          - Auto-fit viewport to GeoJSON bounds on mount.
 * @param isApplySelectionsAndTransitions  - Subscribe to global `InterfaceContext`.
 * @param isApplyTransitions               - Enable `flyTo` transitions on selection change.
 * @param isProjection_equirectangular     - Use equirectangular projection for distance calcs.
 * @param isSyncMapCoordsOnTheFly_SETTER   - Broadcast viewport coords to context.
 * @param isSyncMapCoordsOnTheFly_RECIEVER - Mirror viewport coords from context.
 * @param isSetContextData                 - Seed `InterfaceContext` from this component on mount.
 * @returns A complete, ready-to-render `LeafD3MapLayerProps` object.
 *
 * @example
 * ```tsx
 * import { apiRoutes, LeafD3MapLayerProps, LeafletGridLayer } from "@/framework";
 *
 * const props = LeafD3MapLayerProps(
 *   "dengue-map",
 *   apiRoutes.FETCH_MAP_DATA.WORLD_MAP,
 *   undefined,
 *   {
 *     defaultDatasetName: "dengue_serotype_counts",
 *     defaultFeatureName: "country",
 *     isSequenceMetaData: true,
 *     isSequenceMetaDataChecked: true,
 *     defaultDonutSize: 60,
 *   },
 *   {},
 *   { isSequenceMetaData: true },
 *   [10.0, 8.0],
 *   3,
 * );
 *
 * <LeafletGridLayer props={props} />
 * ```
 *
 * @see {@link LeafD3MapLayerProps} (interface)
 */
export function LeafD3MapLayerProps(
  chartName = "D3mapLayer",
  mapDataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP,
  dataURL?: string,
  mapUIsettings: any = {},
  mapInteractions: any = {},
  mapDataSets: any = {},
  center: [number, number] = [9.7, 52],
  zoom = 2,
  mapStyles: any = {},
  isStaticAutoFitFullSize = false,
  isApplySelectionsAndTransitions = true,
  isApplyTransitions = false,
  isProjection_equirectangular = false,
  isSyncMapCoordsOnTheFly_SETTER = false,
  isSyncMapCoordsOnTheFly_RECIEVER = false,
  isSetContextData = false,
): LeafD3MapLayerProps {
  return {
    chartName,
    mapDataURL,
    dataURL,
    center,
    zoom,
    mapUIsettings: {
      areSettingsOpen: true,
      isSettingsToggleVisible: true,
      isSettingsBlendAnimation: false,
      isAutoHideSettingsToggle: false,
      isLongitudeSlider: true,
      isLatitudeSlider: true,
      isZoomSlider: true,
      isLatLngZoomOverlay: true,
      isColorMapSelectionDropdown: true,
      isFeatureSelectionDropdown: true,
      isCountrySelectionDropdown: true,
      isCountrySelectionDropdownMapBased: false,
      isDoNotApplyCountryFromContext: false,
      isDatePicker: true,
      isDatasetSelectionDropdown: true,
      isDistanceLegend: true,
      isColorMapLegend: true,
      filterStringForAvailableDatasetInclude: "",
      filterStringForAvailableDatasetExclude: "?",
      filterStringForAvailableFeature: "",
      isPresenceData: false,
      isPresenceDataChecked: false,
      presenceDataColor: "",
      isSequenceMetaData: false,
      isSequenceMetaDataChecked: false,
      defaultDonutSize: 50,
      defaultDatasetName: "",
      inCovidDataView: false,
      defaultFeatureName: "",
      defaultFeatureColorMap: "",
      defaultLayerOpacity: 0.85,
      ...mapUIsettings,
      defaultDatasetURL: getActiveStringFilters(mapUIsettings.defaultDatasetName)[0]
        ? buildMapDatasetURL(
            {
              relationName: getActiveStringFilters(mapUIsettings.defaultDatasetName)[0],
              feature: mapUIsettings.defaultFeatureName || "",
            },
            mapDataSets.isGridData !== false && !mapUIsettings.inCovidDataView,
          )
        : "",
    },
    mapInteractions: {
      disableMouse: false,
      disableScroll: false,
      disableClick: false,
      ...mapInteractions,
    },
    mapDataSets: {
      isGridData: true,
      isPresenceData: true,
      isSequenceMetaData: true,
      isCityNames: true,
      ...mapDataSets,
    },
    mapStyles: {
      strokeWidth: 1.5,
      strokeColor: "#000000",
      fillColor: "#ffffff",
      fillOpacity: 1,
      backgroundColor: "#ffffff",
      isTooltopVisible: true,
      isMapMarkerTooltipVisible: false,
      ...mapStyles,
    },
    isStaticAutoFitFullSize,
    isApplyContextData: isApplySelectionsAndTransitions,
    isSetIntialContextDataFromComponent: isSetContextData,
    isSyncMapCoordsOnTheFly_SETTER,
    isSyncMapCoordsOnTheFly_RECIEVER,
    isApplyTransitions,
    isProjection_equirectangular,
  };
}

const LazyLeafD3MapLayerComponent = dynamic(
  () => import("./LeafD3MapImpl"),
  {
    ssr: false,
    loading: () => <MapLoadingFallback />,
  },
);

/**
 * Primary ICV map component that composites a Leaflet base map with
 * D3-powered analytical overlays and a deck.gl spatial grid canvas (with Canvas 2D fallback).
 *
 * Lazy-loaded via `next/dynamic` (`ssr: false`) so Leaflet, D3, deck.gl,
 * and map overlays stay out of initial route bundles.
 *
 * Renders up to four visual layers on a single Leaflet map instance:
 * 1. **Country polygons** – GeoJSON boundaries with hover/click interaction.
 * 2. **Grid data overlay** – deck.gl canvas cells coloured by a sequential
 *    D3 colour map (e.g. habitat-suitability predictions).
 * 3. **Presence data** – point observations drawn as circles or canvas dots.
 * 4. **Sequence metadata** – D3 donut/pie charts anchored to country centroids.
 *
 * State is synchronised across multiple map instances via `InterfaceContext`
 * (see `isApplyContextData` / `isSyncMapCoordsOnTheFly_SETTER`).
 *
 * @param props - Fully-defaulted configuration created by the
 *                {@link LeafD3MapLayerProps} factory function.
 * @returns A lazily loaded Leaflet map with the configured analytical layers and controls.
 *
 * @remarks
 * - During animated `flyTo` transitions, `gridLayerTransitionRef` guards
 *   linked updates while the active canvas overlay defers work during map movement.
 * - JSON dataset requests use {@link useGetJSONData} for bounded caching and
 *   in-flight request deduplication.
 *
 * @example
 * ```tsx
 * import { LeafletGridLayer, LeafD3MapLayerProps } from "@/framework";
 *
 * const mapProps = LeafD3MapLayerProps(
 *   "habitat-suitability",
 *   undefined,
 *   undefined,
 *   {
 *     defaultDatasetName: "t_2024_monthly_mean_7_ocsvm_albopictus_predictions_2023_mod",
 *     defaultFeatureName: "prob_7",
 *     defaultFeatureColorMap: "interpolateInferno",
 *     isPresenceData: true,
 *     isPresenceDataChecked: true,
 *   },
 * );
 *
 * export default function HabitatPage() {
 *   return (
 *     <div className="w-full h-[600px]">
 *       <LeafletGridLayer props={mapProps} />
 *     </div>
 *   );
 * }
 * ```
 *
 * @see {@link LeafD3MapLayerProps} (interface & factory)
 */
const LeafD3MapLayerComponent = ({ props }: { props: LeafD3MapLayerProps }) => {
  return <LazyLeafD3MapLayerComponent props={props} />;
};

/** @see {@link LeafD3MapLayerComponent} */
export { LeafD3MapLayerComponent };
export default LeafD3MapLayerComponent;
