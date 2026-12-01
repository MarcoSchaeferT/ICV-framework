"use client";

import dynamic from "next/dynamic";
import { apiRoutes } from "@/app/api_routes";
import { MapLoadingFallback } from "./MapLoadingFallback";

/**
 * Configuration properties interface for the Germany COVID-19 regional map component (`LeafD3MapGermanyComponent`).
 *
 * Configures spatial map bounds (center `[9.7, 52]`), administrative state boundaries (`GERMANY_MAP_STATES`),
 * epidemiological feature selections, and temporal date filters.
 *
 * @see {@link LeafD3MapGermanyProps} (factory function)
 * @see {@link LeafD3MapGermanyComponent} for primary map component.
 * @see {@link useInterfaceContext} for multi-view state context synchronization.
 * @see {@link useGetJSONData} for API payload fetching.
 *
 * @example
 * ```tsx
 * import { apiRoutes } from "@/app/api_routes";
 * import { LeafD3MapGermanyProps } from "@/components/plots/maps/LeafD3MapGermanyCovid";
 *
 * const germanyConfig: LeafD3MapGermanyProps = LeafD3MapGermanyProps(
 *   "germany-covid-map",
 *   apiRoutes.FETCH_MAP_DATA.GERMANY_MAP_STATES,
 *   apiRoutes.fetchDbData({
 *     relationName: "aktuell_deutschland_sarscov2_infektionen",
 *     feature: "accuCasesPerWeek",
 *   }),
 *   { defaultFeatureName: "accuCasesPerWeek", isDatePicker: true },
 *   [52, 9.7],
 *   6,
 * );
 * ```
 */
export interface LeafD3MapGermanyProps {
  /** Unique DOM ID for the chart container element */
  chartName: string;
  /** GeoJSON URL or FeatureCollection object for German state boundaries */
  mapDataURL: any;
  /** Dataset URL endpoint for regional COVID-19 metrics */
  dataURL: any;
  /** Viewport center coordinates `[latitude, longitude]` for Leaflet. */
  center: [number, number];
  /** Viewport zoom level */
  zoom: number;
  /** UI settings toggle object */
  mapUIsettings: {
    isLongitudeSlider: boolean;
    isLatitudeSlider: boolean;
    isZoomSlider: boolean;
    isColorMapSelectionDropdown: boolean;
    isFeatureSelectionDropdown: boolean;
    isDatasetSelectionDropdown: boolean;
    isDistanceLegend: boolean;
    isColorMapLegend: boolean;
    isDatePicker?: boolean;
    defaultFeatureName?: string;
  };
  /** Whether linked selection changes animate the map view. */
  isApplySelectionsTransition: boolean;
  /** Whether a static render fills the available map container. */
  isStaticAutoFitFullSize: boolean;
  /** Whether the map uses an equirectangular CRS. */
  isProjection_equirectangular?: boolean;
  /** Whether the map seeds initial values into linked-view context. */
  isSetIntialContextDataFromComponent?: boolean;
}

/**
 * Creates a complete configuration for the Germany COVID-19 Leaflet/D3 map.
 *
 * @param chartName - Stable DOM identifier for the map.
 * @param mapDataURL - German state-boundary GeoJSON endpoint.
 * @param dataURL - Epidemiological dataset endpoint.
 * @param mapUIsettings - Partial overrides for map-control visibility and default feature.
 * @param center - Initial `[latitude, longitude]` center used by Leaflet.
 * @param zoom - Initial Leaflet zoom.
 * @param _mapBaseColor - Legacy base-color argument retained for compatibility.
 * @param isStaticAutoFitFullSize - Fits static rendering to the complete available container.
 * @param isApplySelectionsAndTransitions - Applies linked selections and animated map transitions.
 * @param isProjection_equirectangular - Uses EPSG:4326 rather than Web Mercator.
 * @param isSetContextData - Seeds linked-view context values from this map.
 * @returns A configuration accepted by `LeafD3MapGermanyComponent`.
 *
 * @remarks The factory currently defaults `center` to `[9.7, 52]`, which is
 * outside Germany in Leaflet's latitude-first order. Germany Vis. Interfaces
 * should pass an explicit center such as `[52, 9.7]`.
 */
export function LeafD3MapGermanyProps(
  chartName = "D3mapLayer",
  mapDataURL = apiRoutes.FETCH_MAP_DATA.GERMANY_MAP_STATES,
  dataURL?: string,
  mapUIsettings: any = {},
  center: [number, number] = [9.7, 52],
  zoom = 2,
  _mapBaseColor?: any,
  isStaticAutoFitFullSize = false,
  isApplySelectionsAndTransitions = false,
  isProjection_equirectangular = false,
  isSetContextData = false,
): LeafD3MapGermanyProps {
  return {
    chartName,
    mapDataURL,
    dataURL,
    center,
    zoom,
    mapUIsettings: {
      isLongitudeSlider: true,
      isLatitudeSlider: true,
      isZoomSlider: true,
      isColorMapSelectionDropdown: true,
      isFeatureSelectionDropdown: true,
      isDatasetSelectionDropdown: true,
      isDistanceLegend: true,
      isColorMapLegend: true,
      isDatePicker: false,
      defaultFeatureName: "",
      ...mapUIsettings,
    },
    isStaticAutoFitFullSize,
    isApplySelectionsTransition: isApplySelectionsAndTransitions,
    isSetIntialContextDataFromComponent: isSetContextData,
    isProjection_equirectangular,
  };
}

const LazyLeafD3MapGermanyComponent = dynamic(
  () => import("./LeafD3MapGermanyCovidImpl"),
  {
    ssr: false,
    loading: () => <MapLoadingFallback />,
  },
);

/**
 * Lazy-loaded wrapper for the supported Germany COVID-19 Leaflet/D3 map (`ssr: false`).
 *
 * @param props - Germany map configuration created by {@link LeafD3MapGermanyProps}.
 * @returns The lazily loaded map with card-scoped asynchronous loading feedback.
 *
 * @example
 * ```tsx
 * import GermanyCovidMap, { LeafD3MapGermanyProps } from "@/components/plots/maps/LeafD3MapGermanyCovid";
 * import { InterfaceContextProvider } from "@/components/contexts/InterfaceContext";
 * const mapProps = LeafD3MapGermanyProps("covid-states");
 * <InterfaceContextProvider><GermanyCovidMap props={mapProps} /></InterfaceContextProvider>;
 * ```
 */
const LeafD3MapGermanyComponent = ({ props }: { props: LeafD3MapGermanyProps }) => {
  return <LazyLeafD3MapGermanyComponent props={props} />;
};

/** Default export for the supported Germany COVID-19 Leaflet/D3 map. */
export default LeafD3MapGermanyComponent;
