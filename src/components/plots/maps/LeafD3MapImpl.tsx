"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot, Root } from "react-dom/client";
import {useLoadingTask, LoadingSpinnerAnimation} from './utils/loadingSpinner';

// ─── Shared hooks & utils (extracted from nested component definitions) ───
import {
    useLeafletInit,
    useMapPosition,
    useMapResize,
    useMapTransition,
    useGridDataParser,
    useBinaryGridData,
    isBinaryGridCapableUrl,
    useDeckGridLayer,
    useLayerUpdateDebounce,
    useTooltipCleanup,
} from './hooks';
import { parseColorToRGBA } from './deck/mapGeometry';
import type { MapLabelDatum, MapPointDatum } from './deck/MapRendererTypes';
import { clampCoordinates, removeReusedTooltip } from './utils/mapUtils';
import MapContentChild from './MapContentChild';
import {
    CALCER,
} from './constants';
import {
    availableColorMaps,
    categoricalColors,
    getPresenceDataColor,
} from '../colorMaps';
import {
    buildCountryLocalizationIndex,
    categoryCoordsMap,
    extractCountryOptionsFromFeatures,
    GERMAN_STATE_ALIASES,
    getFeatureIsoA3,
} from './countryData';

import {
    getMinMaxFeature,
    getGridCellIndex,
    pointParser,
    getGridOffset,
    snapToGrid,
    roundLatLng,
    getCountryCenterFromMapData,
    getContrastTextColorForBgColor,
    renderStandardTooltipHTML,
    getGoodReadableRange,
    getActiveStringFilters,
    isDatasetIncluded,
} from './helpers';
import stateMappersGermany, { PrintDataLoadingErrors, handleLoadDataError } from '@/app/helpers';
import {
    metaDataT,
    alignFeature_to_Metadata,
} from '../MetaDataHandler';
import * as d3 from 'd3';
import 'd3-transition';
import {useInterfaceContext} from '@/components/contexts/InterfaceContext';
import { apiRoutes } from '@/app/api_routes';
import { useGetJSONData } from '@/app/hooks/useFetchAndCache';
import SizeHook from '@/app/hooks/useResizeObserver';
import { useLocale ,useTranslations } from "next-intl";
import { t_richConfig, dbDATA } from '@/app/const_store';
import { Locale } from '@/i18n/routing';
import useChartResizer from '@/app/hooks/useChartResizer';
import * as GEOjson from 'geojson';
import { CardHeaderAction } from '@/components/layout/CardHeaderAction';
import ColorMapLegend from './overlays/ColorMapLegend';
import LatLngZoomLegend from './overlays/LatLngZoomLegend';
import { DonutTooltip } from './overlays/DonutTooltip';
import {
    AutoHideSettingsOverlay,
    ColorMapSelectionOverlay,
    CountrySelectionOverlay,
    DataFilteringCheckboxesOverlay,
    DatasetSelectionOverlay,
    DateRangeOverlay,
    FeatureSelectionOverlay,
    NavigationSlidersOverlay,
    PresenceDataOverlay,
    SequenceMetaDataOverlay,
} from './overlays/controls';
import {MDXContentProvider} from '@messages/markdown/MDXContentProvider';

// Icons
import {Settings} from "iconoir-react";

// Leaflet
import LeafletMapComponent, {LeafletComponentProps} from './BaseMap';

import { format } from "date-fns";
import { CheckCircle2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type * as Leaflet from "leaflet";
import { buildMapDatasetURL } from "./mapDatasetUrl";
import type { LeafD3MapLayerProps } from "./LeafD3Map";

/** Pre-configured Leaflet base-map props used as a starting template by every `LeafD3MapLayerComponent` instance. */
let leafProps = LeafletComponentProps("LeafletMap1", apiRoutes.FETCH_MAP_DATA.WORLD_MAP, "exampleVar");
leafProps.center = [-20, 25.8];
leafProps.zoom = 1.5;

function getRelationNameFromDatasetURL(url: string): string {
    if (!url) return "";
    try {
        return new URL(url, "http://localhost").searchParams.get("relationName") || "";
    } catch {
        return "";
    }
}

/**
 * Parse species, year, and month from a habitat-suitability dataset table name.
 *
 * Matches the naming convention:
 *   `t_{year}_monthly_mean_{month}_ocsvm_{species}_predictions_...`
 *
 * @example
 * parseHabitatDatasetMeta("t_2024_monthly_mean_4_ocsvm_albopictus_predictions_2023_mod_sim")
 * // Returns the year, month, and species parsed from the relation name.
 */
function parseHabitatDatasetMeta(datasetName: string): {
    year: string | null;
    month: number | null;
    species: string | null;
} {
    const match = datasetName.match(
        /^t_(\d{4})_monthly_mean_(\d{1,2})_ocsvm_(\w+)_predictions/
    );
    if (!match) return { year: null, month: null, species: null };
    return {
        year: match[1],
        month: parseInt(match[2]),
        species: match[3],
    };
}

/**
 * Duration in milliseconds for the animated `flyTo` transition when the map
 * navigates to a newly selected country or region.
 *
 * @remarks
 * This value is shared with `useMapTransition` and controls both the Leaflet
 * `flyTo` animation and the grid-layer transition guard that suppresses
 * redundant canvas redraws during the tween.
 */
const mapFlyTransitionTime = 1800;

/** Horizontal pixel offset between overlay legends and the map container edge. */
const legendDistanceToMapBorderX = 5;
/** Vertical pixel offset between overlay legends and the map container edge. */
const legendDistanceToMapBorderY = 5;
/** Approximate pixel height of the Leaflet attribution logo, used to offset the color-map legend. */
const leafletLogoHeight = 14;
/** ISO-3 column used by the epidemiology dataset for country filtering. */
const COVID_COUNTRY_FILTER_COLUMN = "iso_3166_1_alpha_3";

// Default dates moved to state within the component


/** Success banner shown after presence data has finished loading. */
function DataLoadSuccessAlert({ locationCount }: { locationCount: number }) {
    return (
        <div
            role="alert"
            className="flex items-start gap-3 rounded-md border border-green-300 bg-green-50 p-4 text-green-800 dark:border-green-700 dark:bg-green-950 dark:text-green-100"
        >
            <CheckCircle2Icon className="mt-1 h-5 w-5 text-green-500" />
            <div className="flex flex-col">
                <span className="font-semibold"></span>
                <span className="text-sm text-green-700 dark:text-green-300">
                    {locationCount > 0
                        ? `Data loaded for ${locationCount} locations.`
                        : "Data loaded. No new data points for the selection."}
                </span>
            </div>
        </div>
    );
}

/**
 * Primary ICV map component that composites a Leaflet base map with
 * D3-powered analytical overlays.
 *
 * Renders up to four visual layers on a single Leaflet map instance:
 * 1. **Country polygons** – GeoJSON boundaries with hover/click interaction.
 * 2. **Grid data overlay** – canvas-rendered cells coloured by a sequential
 *    D3 colour map (e.g. habitat-suitability predictions).
 * 3. **Presence data** – point observations drawn as circles or canvas dots.
 * 4. **Sequence metadata** – D3 donut/pie charts anchored to country centroids.
 *
 * State is synchronised across multiple map instances via `InterfaceContext`
 * (see `isApplyContextData` / `isSyncMapCoordsOnTheFly_SETTER`).
 *
 * @param props - Fully-defaulted configuration created by the
 *                {@link LeafD3MapLayerProps} factory function.
 * @returns A Leaflet map with the configured analytical layers and controls.
 *
 * @remarks
 * - The component contains several nested "hook-functions" (`MapDrawLayer_*`,
 *   `MapMouseEvents`) that are called unconditionally at the top level of
 *   the render function. They use `useEffect` internally and **must not**
 *   be called conditionally to comply with the Rules of Hooks.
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
const LeafD3MapLayerComponent = ({props}: {props: LeafD3MapLayerProps}) => {



    leafProps.zoom = props.zoom;
    leafProps.center = props.center;
    leafProps.isProjection_equirectangular = props.isProjection_equirectangular;

    // If UI settings enable presence data or sequence metadata, ensure dataset capability flags are enabled
    if (props.mapUIsettings.isPresenceData) {
        props.mapDataSets.isPresenceData = true;
    }
    if (props.mapUIsettings.isSequenceMetaData) {
        props.mapDataSets.isSequenceMetaData = true;
    }


   

    const defaultColorMap = props.mapUIsettings.defaultFeatureColorMap || "interpolateInferno"; // default color map for the map layer

    const t = useTranslations("component_D3MapLayerComponent");
    const locale = useLocale() as Locale; 

    const MDX = MDXContentProvider[locale].MapUI || MDXContentProvider["en"].MapUI;

    // legend difenition
    // general
    const id_scaleBar = "scale-bar"+props.chartName;
    const id_colorMap = "color-map"+props.chartName;
        let mapSvg = document.getElementById(props.chartName) as HTMLElement;
        let mapSvgHeight = mapSvg ? mapSvg.clientHeight : 0;
        let mapSvgWidth = mapSvg ? mapSvg.clientWidth : 0;
        let barWidth = 10;

    // color map
        const colMapHeight = 160;
        const colMapWidth = 60;
        const colMapDims = useMemo(() => ({
            width: colMapWidth,
            height: colMapHeight,
            posX: mapSvgWidth - colMapWidth - legendDistanceToMapBorderX,
            posY: mapSvgHeight - colMapHeight - legendDistanceToMapBorderY-leafletLogoHeight
        }), [mapSvgWidth, mapSvgHeight, colMapWidth, colMapHeight]);
    // distance legend
        const scaleLegHeight = 35;
        const scaleLegWidth = 118;
        const scaleLegDims = useMemo(() => ({
            width: scaleLegWidth,
            height: scaleLegHeight,
            posX: legendDistanceToMapBorderX,
            posY: legendDistanceToMapBorderY
        }), [scaleLegWidth, scaleLegHeight]);

        // country  countours

       
const strokeWidth = props.mapStyles?.strokeWidth ?? 1.5;

        if(props.mapUIsettings.isDistanceLegend === false){
            scaleLegDims.width = 0; // hide distance legend
        }

        const SVG_ref = useRef<d3.Selection<SVGGElement, unknown, null, undefined> | undefined>(undefined);
        const SVGLayer_ref = useRef<L.SVG  | null>(null);
        const SVG_tooltip_ref = useRef<HTMLDivElement | null>(null);
        const piesMerged = useRef<d3.Selection<SVGGElement, any, SVGGElement, unknown> | undefined>(undefined);
        const root = useRef<Root | undefined>(undefined);
        useEffect(() => {
            if (SVG_tooltip_ref.current && root.current == undefined) {
                root.current = createRoot(SVG_tooltip_ref.current!);
            }
        }, [SVG_tooltip_ref.current]);
    

    // *** Leaflet *** //
    /***************************************************************/

    // ─── Shared hook: SSR-safe Leaflet init (replaces nested useEffect + import) ───
    const L = useLeafletInit();

    const [map, setMap] = useState<L.Map | null>(null);
    const mapRefVal = useRef<L.Map | null>(null);
    const mapRef = useMemo(() => {
        return {
            get current() {
                return mapRefVal.current;
            },
            set current(value: L.Map | null) {
                mapRefVal.current = value;
                setMap(value);
            }
        };
    }, []);


    // map settings
    useEffect(() => {
        if (!map) return;
        if (props.mapInteractions.disableMouse) {
            map.dragging.disable();
        }
        if (props.mapInteractions.disableScroll) {
            map.scrollWheelZoom.disable();
        }

    }, [map, props.mapInteractions.disableMouse, props.mapInteractions.disableScroll]);

    /******************************************************** Leaflet */

    // initialize component variables
    let contextT = useInterfaceContext();
    const syncAllContext = props.isApplyContextData;
    const syncColorMap = syncAllContext || props.contextSync?.colorMap === true;
    const syncLayerOpacity = syncAllContext || props.contextSync?.layerOpacity === true;
    const syncPresenceData = syncAllContext || props.contextSync?.presenceData === true;
    const syncSequenceMetaData = syncAllContext || props.contextSync?.sequenceMetaData === true;
    const hasContextSync = syncColorMap || syncLayerOpacity || syncPresenceData || syncSequenceMetaData;
    let collectDataLoadingErrors =  useRef<React.ReactNode[]>([]);
    let chart:string = props.chartName;

     
    const mapUIsettings = { ...props.mapUIsettings };
    const useCompactGridResponse = props.mapDataSets.isGridData && !mapUIsettings.inCovidDataView;
    const covidQueryOptions = mapUIsettings.inCovidDataView
        ? { aggregateByLocation: true, includeGeometry: false, orderById: false }
        : {};
    const defaultCandidates = getActiveStringFilters(mapUIsettings.defaultDatasetName);
    const primaryDefaultDataset = defaultCandidates[0] || "";
    const resolvedDefaultDatasetURL = mapUIsettings.defaultDatasetURL || (
        primaryDefaultDataset
            ? buildMapDatasetURL({
                relationName: primaryDefaultDataset,
                feature: mapUIsettings.defaultFeatureName,
                aggregation_level: mapUIsettings.inCovidDataView ? (mapUIsettings.isCountryLevelData ? 0 : mapUIsettings.isSubregionLevelData ? 1 : undefined) : undefined,
                startDate: mapUIsettings.inCovidDataView && contextT.dateRange?.from && contextT.dateRange?.to
                    ? format(contextT.dateRange.from, "yyyy-MM-dd")
                    : undefined,
                endDate: mapUIsettings.inCovidDataView && contextT.dateRange?.from && contextT.dateRange?.to
                    ? format(contextT.dateRange.to, "yyyy-MM-dd")
                    : undefined,
                ...covidQueryOptions,
            }, useCompactGridResponse)
            : ""
    );
    mapUIsettings.defaultDatasetURL = resolvedDefaultDatasetURL;

    // *** Types *** //

    /**
     * Parsed visual-data record for a single grid cell.
     *
     * @remarks
     * The `geometry` array contains the polygon vertices as
     * `[latitude, longitude]` pairs (equirectangular grid cells are
     * typically rectangles with 5 vertices including the closing point).
     * `visDatIdx` is the flat index into the original response array;
     * `rowID` maps back to the database primary key for drill-down.
     */
    type visDataT = {
        /** Polygon vertices as `[lat, lng]` tuples. */
        geometry?: [number, number][];
        /** Compact north-west anchor for uniform grid cells. */
        topLeft?: [number, number];
        /** Exact projection-aware bounds `[north, south, west, east]`. */
        bounds?: [number, number, number, number];
        /** Four source corners as flat `[lat0,lng0,...,lat3,lng3]`. */
        corners?: [number, number, number, number, number, number, number, number];
        /** Numeric feature value for this cell (e.g. habitat-suitability probability). */
        feature: number;
        /** Index within the parsed visual-data `Map`. */
        visDatIdx?: number;
        /** Database row id, used for linking click events back to raw records. */
        rowID?: number;
    }

    /**
     * Raw presence / occurrence record as returned by the ICV backend.
     *
     * In the standard (non-COVID) flow the `geometry` field is a WKT
     * `POINT(lng lat)` string parsed by `pointParser()`. In COVID view,
     * `latitude` / `longitude` are used directly.
     */
    type presDBdataT = {
        /** WKT geometry string (e.g. `"POINT(13.4 52.5)"`). */
        geometry: string
        /** String-encoded feature value (cast to `number` at render time). */
        feature: string
        /** Optional parsed coordinate tuples. */
        longLat?: [number, number][]
        /** Decimal longitude (used in COVID epidemiology view). */
        longitude?: number
        /** Decimal latitude (used in COVID epidemiology view). */
        latitude?: number
        /** Sub-region / state name (e.g. `"Bayern"`). */
        subregion_name?: string
        /** Country name (e.g. `"Germany"`). */
        country_name?: string
        /** Date string (YYYY-MM-DD). */
        date?: string
    }

    /**
     * Shape returned by `getUniqueEntries` API tasks –
     * a single string value per unique entry.
     */
    type UniquesDB_entriesT = {
        /** Unique value string (species name, year, serotype, etc.). */
        feature: string
    }

    /** Typed wrapper around a database response containing unique-entry rows. */
    interface UniquesDB_entriesI extends dbDATA {
        response: UniquesDB_entriesT[]
    }

    /** Typed wrapper around a database response containing presence-data rows. */
    interface presDBdataI extends dbDATA {
        response: presDBdataT[]
    }

    /**
     * Internal representation of the most recent map mouse event,
     * used to coordinate tooltip rendering across synced map instances.
     */
    interface  mapMouseEvents {
        /** Event category. */
        type?: string; // "hover" | "click"
        /** Cursor position as `[lng, lat]`. */
        position?: [number, number];
        /** Raw Leaflet mouse event (shared via `InterfaceContext.mouseEvent`). */
        event?: L.LeafletMouseEvent | null;
        /** `Date.now()` timestamp of the last context broadcast (16 ms throttle). */
        lastSetTime?: number;
    }

    /** GeoJSON properties for a world-capital feature (localised titles). */
    interface CapitalProperties {
        /** Localised capital-city name. */
        title: {
            en:string;
            de:string;
        };
    }

    /** GeoJSON `Point` geometry narrowed to a 2D coordinate tuple. */
    type CapitalGeometry = GEOjson.Point & { coordinates: [number, number] };

    /** A single capital-city GeoJSON feature. */
    type CapitalFeature = GEOjson.Feature<CapitalGeometry, CapitalProperties>;

    /** GeoJSON `FeatureCollection` of world-capital points. */
    interface CapitalsFeatureCollection extends GEOjson.FeatureCollection<CapitalGeometry, CapitalProperties> {
        features: CapitalFeature[];
    }

    const inheritedDatasetURL = props.isApplyContextData ? contextT.curDatasetURL : "";
    const initialDatasetURL = inheritedDatasetURL || resolvedDefaultDatasetURL;
    const initialFeature = (props.isApplyContextData ? contextT.curFeature : "") || props.mapUIsettings.defaultFeatureName || "";
    const initialColorMap = (syncColorMap ? contextT.curColorMap : "") || props.mapUIsettings.defaultFeatureColorMap || defaultColorMap;
    const initialRelationName = getRelationNameFromDatasetURL(initialDatasetURL) || getActiveStringFilters(props.mapUIsettings.defaultDatasetName)[0] || "";

    const initialCoords: [number, number, number] = (
        (props.isSyncMapCoordsOnTheFly_SETTER || props.isSyncMapCoordsOnTheFly_RECIEVER) &&
        (contextT.mapCoords.latitude !== 0 || contextT.mapCoords.longitude !== 0 || contextT.mapCoords.zoom !== 0)
    )
        ? [contextT.mapCoords.latitude, contextT.mapCoords.longitude, contextT.mapCoords.zoom]
        : [leafProps.center?.[0] ?? 0, leafProps.center?.[1] ?? 0, leafProps.zoom ?? 1];

    const [[latitude, longitude, zoom], setCoordinates] = useState<[number, number, number]>(initialCoords);
    const isZoomingRef = useRef(false);
    const zoomDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const coordsRef = useRef([latitude, longitude, zoom]);
    coordsRef.current = [latitude, longitude, zoom];
    const [curColorMapType, setColorMapType] = useState<string>(initialColorMap);
    const [layerOpacity, setLayerOpacity] = useState(
        syncLayerOpacity ? contextT.curLayerOpacity : props.mapUIsettings.defaultLayerOpacity || contextT.curLayerOpacity
    );
    const [dateRange, setDateRange] = useState<{ from: Date | undefined; to?: Date | undefined; } | undefined>(contextT.dateRange);
    const [selectedFeature, setSelectedFeature] = useState<string>(initialFeature);
    const [selectedCountry, setSelectedCountry] = useState<string>("");
    const [isSettingsOpen, setIsSettingsOpen] = useState(true);
    const [isSettingsOpenFixed, setIsSettingsOpenFixed] = useState(props.mapUIsettings.areSettingsOpen ?? true);
    const curMouseEvent = useRef<string>("null");
    const curDatasetname = useRef<string>(initialRelationName);
    const [selectedDatasetKey, setSelectedDatasetKey] = useState<string>(initialRelationName);
    const curPropertyNames = useRef<string>("");
    const hoverCountry = useRef<string>("0");
    const toolTipRef = useRef<any>(null);
    const isDonutTooltipVisibleRef = useRef(false);
    const cursorMarkerRef = useRef<L.Marker | null>(null);
    const [showSuccessCountryDropdown, setShowSuccessCountryDropdown] = useState(false);
    const [showSuccessTimerangeDropdown, setShowSuccesTimerangeDropdown] = useState(false);

    const [min_date, setMinDate] = useState<Date>(new Date("2020-01-01"));
    const [max_date, setMaxDate] = useState<Date>(new Date("2022-02-14"));

    const disabledMatcher = useMemo(() => [
        { before: min_date },
        { after: max_date },
    ], [min_date, max_date]);

    // mosquito data (grid data)
    const [selectedDatasetURL, setSelectedDataset] = useState<string>(initialDatasetURL);

    // ── Loading task hooks (for real async network / context sync work only) ──
    const L_dataLoading = useLoadingTask('Data');
    const {
        start: startContextSync,
        stop: stopContextSync,
    } = useLoadingTask('Context Sync');

    const curMapMouseEvents = useRef<mapMouseEvents>({ type: "null", position: [0, 0], event: null, lastSetTime: 0 });
    // ── Grid-layer transition guard ──────────────────────────────────────────
    // Set to true in onTransitionStart so createTile() returns blank canvases
    // during the D3 tween (avoids 60 synchronous redraws/s). Set to false +
    // trigger redraw in onTransitionEnd for a single clean repaint.
    const gridLayerTransitionRef = useRef<boolean>(false);



    // data loading
    const [isLoading_mapData, rawMapData] = useGetJSONData(props.mapDataURL);
    const [isLoadingDatalist, dataList] = useGetJSONData(apiRoutes.GET_LIST_OF_DATASETS)
    const [isLoading_Metadata, rawMetaData] = useGetJSONData(apiRoutes.getDatasetsMetadata({ LANGID: locale }));
    const [isLoadingCapitals, rawCapitalsData] = useGetJSONData(
        apiRoutes.FETCH_MAP_DATA.CAPITALS,
        props.mapDataSets.isCityNames,
    );


     // column names from database
    const columnNamesURL = useMemo(() => {
        const candidate = getRelationNameFromDatasetURL(selectedDatasetURL) || curDatasetname.current || getActiveStringFilters(props.mapUIsettings.defaultDatasetName)[0];
        if (candidate) {
            return apiRoutes.fetchDbColumnNames({ relationName: candidate });
        }
        return "";
    }, [props.mapUIsettings.defaultDatasetName, selectedDatasetURL]);
    const [isLoading_ColumnNames, rawColumnNames] = useGetJSONData(columnNamesURL, props.mapDataSets.isGridData || props.mapUIsettings.inCovidDataView);

    const dateColumn = useMemo(() => {
        if (!mapUIsettings.isDatePicker || !Array.isArray(rawColumnNames)) return "";
        if (rawColumnNames.includes("date")) return "date";
        if (rawColumnNames.includes("datenstand")) return "datenstand";
        return "";
    }, [mapUIsettings.isDatePicker, rawColumnNames]);
    const minMaxDateURL = useMemo(() => {
        if (!dateColumn || !curDatasetname.current) return "";
        return apiRoutes.fetchDbData({
            relationName: curDatasetname.current,
            feature: dateColumn,
            task: "getMinMax",
        });
    }, [dateColumn, selectedDatasetURL]);
    const [, rawMinMaxDate] = useGetJSONData(minMaxDateURL, Boolean(minMaxDateURL));

    /* eslint-disable react-hooks/set-state-in-effect -- Date bounds intentionally mirror the completed server response. */
    useEffect(() => {
        const values = (rawMinMaxDate as dbDATA | undefined)?.response;
        if (!values?.min_val || !values?.max_val) return;

        const parsedMin = new Date(values.min_val);
        const parsedMax = new Date(values.max_val);
        const cutoffMax = new Date("2022-02-14");
        if (!isNaN(parsedMin.getTime())) setMinDate(parsedMin);
        if (!isNaN(parsedMax.getTime())) setMaxDate(parsedMax > cutoffMax ? cutoffMax : parsedMax);
    }, [rawMinMaxDate]);
    /* eslint-enable react-hooks/set-state-in-effect */

    // Wait for column names and metadata to load and set default feature name if not already set
    /* eslint-disable react-hooks/set-state-in-effect -- The first available server column initializes controlled feature state. */
    useEffect(() => {
        if (!isLoading_ColumnNames && !isLoading_Metadata && rawColumnNames && Array.isArray(rawColumnNames) && rawColumnNames.length > 0 && props.mapUIsettings.defaultFeatureName === "") {
            let selectedColumnName = "";
            const filteredRawColumnNames = rawColumnNames.filter((name: string) => name !== "id");
            if (filteredRawColumnNames.length === 0) return;

            const metaData = rawMetaData as unknown as metaDataT | undefined;
            // First pass: look for a column that is in metadata and has availability enabled
            for (const columnName of filteredRawColumnNames) {
                if (metaData && metaData[columnName as keyof typeof metaData]) {
                    const columnMeta = metaData[columnName as keyof typeof metaData];
                    if (columnMeta.availability === true || columnMeta.availability === undefined) {
                        selectedColumnName = columnName;
                        break;
                    }
                }
            }

            // Final fallback: use the first column of the filtered names
            if (selectedColumnName === "") {
                selectedColumnName = filteredRawColumnNames[0];
            }

            props.mapUIsettings.defaultFeatureName = selectedColumnName;
            setSelectedFeature(selectedColumnName);
        }
    }, [isLoading_ColumnNames, isLoading_Metadata, rawColumnNames, rawMetaData]);
    /* eslint-enable react-hooks/set-state-in-effect */

    // Synchronize dataset and feature when mapUIsettings change dynamically without remounting
    /* eslint-disable react-hooks/set-state-in-effect -- Prop changes intentionally replace the active map request. */
    useEffect(() => {
        const nextDatasets = getActiveStringFilters(props.mapUIsettings.defaultDatasetName);
        const nextDataset = nextDatasets[0];
        const nextFeature = props.mapUIsettings.defaultFeatureName;

        let needsUpdate = false;
        let targetDataset = curDatasetname.current;
        let targetFeature = selectedFeature;

        if (nextDataset && nextDataset !== curDatasetname.current) {
            curDatasetname.current = nextDataset;
            setSelectedDatasetKey(nextDataset);
            targetDataset = nextDataset;
            needsUpdate = true;
        }

        if (nextFeature !== undefined && nextFeature !== "" && nextFeature !== selectedFeature) {
            setSelectedFeature(nextFeature);
            targetFeature = nextFeature;
            needsUpdate = true;
        }

        if (needsUpdate && targetDataset) {
            const url = buildMapDatasetURL(
                { relationName: targetDataset, feature: targetFeature },
                useCompactGridResponse,
            );
            setSelectedDataset(url);
            if (props.isSetIntialContextDataFromComponent) {
                contextT.setCurDatasetURL(url);
                contextT.setCurFeature(targetFeature);
            }
        }
    }, [props.mapUIsettings.defaultDatasetName, props.mapUIsettings.defaultFeatureName]);
    /* eslint-enable react-hooks/set-state-in-effect */

    

    // COVID layers are rendered from the date- and aggregation-filtered
    // presence request below. Fetching selectedDatasetURL here as well used to
    // download and parse the complete epidemiology table even though the
    // result was never drawn as a grid.
    const useBinaryGrid = useCompactGridResponse && isBinaryGridCapableUrl(selectedDatasetURL);
    const binaryGrid = useBinaryGridData(selectedDatasetURL, Boolean(props.mapDataSets.isGridData && useBinaryGrid));
    const [isLoading_JsonGrid, rawMosquitoData] = useGetJSONData(
        selectedDatasetURL,
        Boolean(props.mapDataSets.isGridData && !useBinaryGrid),
    );
    const isLoading_MosquitoData = useBinaryGrid ? binaryGrid.isLoading : isLoading_JsonGrid;
    
   
    
    const [gridData, setGridData] = useState<Map<number, visDataT>>(new Map<number, visDataT>());
    const gridcellSizeLatLng = useRef<{ lng: number; lat: number }>({ lng: 0, lat: 0 });
    const curGridCell = useRef<[number, number]>([0, 0]);
    const curGridCellFeature = useRef<number>(0);
    const curGridCellID = useRef<number>(0);
    const curGridCellRowID = useRef<number>(0);
    const hoverGridCellLayerRef = useRef<Leaflet.Rectangle | null>(null);
    const selectedGridCellLayerRef = useRef<Leaflet.Rectangle | null>(null);


    // presence data
    const [isPresData, setIsPresData] = useState(
        props.mapUIsettings.isPresenceDataChecked ||
        mapUIsettings.inCovidDataView ||
        (syncPresenceData && contextT.isPresenceData) ||
        false
    );
    const [presData, setPresData] = useState<{geometry: [number, number], feature: string, latLng?: [number, number], country_name?: string, subregion_name?: string;}[]>([]);
    const defaultPresenceDataURL = mapUIsettings.inCovidDataView
        ? resolvedDefaultDatasetURL
        : (syncPresenceData && contextT.curPresenceDatasetURL) ||
          apiRoutes.fetchDbData({ relationName: contextT.curPresenceDatasetName, feature: "pointtype", filterBy: "pointtype", filterValue: "point, exact location" });
    const [presenceDataURL, setPresenceDataURL] = useState<string>(defaultPresenceDataURL);
    const shouldLoadPresenceData = props.mapDataSets.isPresenceData && isPresData;
    const shouldLoadPresenceDropdowns = (props.mapUIsettings.isPresenceData || props.mapDataSets.isPresenceData) && !props.mapUIsettings.inCovidDataView;
    const [isLoadingPresenceData, rawPresenceData] = useGetJSONData(presenceDataURL, shouldLoadPresenceData);
    const [isLoadingP_species, rawP_species] = useGetJSONData( apiRoutes.fetchDbData({ relationName: contextT.curPresenceDatasetName, feature: "species", task: "getUniqueEntries" }), shouldLoadPresenceDropdowns);
    const [isLoadingP_years, rawP_years] = useGetJSONData( apiRoutes.fetchDbData({ relationName: contextT.curPresenceDatasetName, feature: "year", task: "getUniqueEntries" }), shouldLoadPresenceDropdowns);
    const effectiveTargetDate = dateRange?.to
        ? format(dateRange.to, "yyyy-MM-dd")
        : dateRange?.from
        ? format(dateRange.from, "yyyy-MM-dd")
        : contextT.targetDate;

    const rkiDataURL = mapUIsettings.inCovidDataView
        ? apiRoutes.fetchDbData({
              relationName: "aktuell_deutschland_sarscov2_infektionen_aggregated",
              feature: "ALL",
              targetDate: effectiveTargetDate,
              startDate: (dateRange?.from && dateRange?.to) ? format(dateRange.from, "yyyy-MM-dd") : undefined,
              endDate: (dateRange?.from && dateRange?.to) ? format(dateRange.to, "yyyy-MM-dd") : undefined,
          })
        : "";
    const [isLoadingCOVIDData, rawRkiData] = useGetJSONData(rkiDataURL, mapUIsettings.inCovidDataView);
    const [curSpecies, setCurSpecies] = useState<string>("ALL")
    const [curYear, setCurYear] = useState<string>("ALL")

    // memoize sorted presence data and per-country max to avoid re-sorting on every render
    const sortedPresDataMemo = useMemo(() => {
        return [...presData].sort((a, b) => Number(a.feature) - Number(b.feature));
    }, [presData]);

    const maxFeaturePerCountryMemo = useMemo(() => {
        return sortedPresDataMemo.reduce((maxByCountry, d) => {
            if (d.country_name) {
                maxByCountry[d.country_name] = Math.max(maxByCountry[d.country_name] || -Infinity, Number(d.feature));
            }
            return maxByCountry;
        }, {} as Record<string, number>);
    }, [sortedPresDataMemo]);

    // sequence metadata
    const sequenceColumnForDonut = contextT.donutChartSelectedColumnName || "species";
    const geoAssignmentColumn = contextT.geoAssignmentColumnNameForDonut || "country";
    const [isSequenceMetaData, setIsSequenceMetaData] = useState(
        props.mapUIsettings.isSequenceMetaDataChecked ||
        (syncSequenceMetaData && contextT.isSequenceMetaData) ||
        false
    );
    const [sequenceMetaDataURL, setSequenceMetaDataURL] = useState<string>(
        (syncSequenceMetaData ? contextT.curDonutChartDataURL : "") ||
        apiRoutes.fetchDbData({ relationName: contextT.curDonutChartDatasetName, feature: geoAssignmentColumn, task: "getCount" })
    );
    const [cur_Sorgansim, setCur_SOrgansim] = useState<string>(
        syncSequenceMetaData ? contextT.curSOrgansim : "ALL"
    )
    const [cur_SYear, setCur_SYear] = useState<string>(
        syncSequenceMetaData ? contextT.curSyear : "ALL"
    )

    const shouldLoadSequenceData = props.mapDataSets.isSequenceMetaData && isSequenceMetaData;
    const shouldLoadSequenceDropdowns = props.mapUIsettings.isSequenceMetaData;
    const [isLoading_sequenceMetadata, rawSequenceMetaData] = useGetJSONData(sequenceMetaDataURL, shouldLoadSequenceData);
    const [isLoadingS_organism, rawS_organsim] = useGetJSONData( apiRoutes.fetchDbData({ relationName: contextT.curDonutChartDatasetName, feature: sequenceColumnForDonut, task: "getUniqueEntries" }), shouldLoadSequenceDropdowns);
    const [isLoadingS_years, rawS_years] = useGetJSONData( apiRoutes.fetchDbData({ relationName: contextT.curDonutChartDatasetName, feature: "date", task: "getUniqueEntries" }), shouldLoadSequenceDropdowns);
    const sequenceBreakdownURL = useMemo(() => apiRoutes.fetchDbData({
        relationName: contextT.curDonutChartDatasetName,
        feature: geoAssignmentColumn,
        task: "getGroupedCount",
        groupBy: sequenceColumnForDonut,
        filterBy: `'${sequenceColumnForDonut}','date'`,
        filterValue: `'${cur_Sorgansim}','${cur_SYear}'`,
    }), [contextT.curDonutChartDatasetName, geoAssignmentColumn, sequenceColumnForDonut, cur_Sorgansim, cur_SYear]);
    const [isLoadingSequenceBreakdown, rawSequenceBreakdown] = useGetJSONData(
        sequenceBreakdownURL,
        shouldLoadSequenceData,
    );

    const [pieSize, setPieSize] = useState<number>(
        syncSequenceMetaData ? contextT.pieSize_sequenceMetaData : props.mapUIsettings.defaultDonutSize || 40
    );
    const [isCountryLevelData, setIsCountryLevelData] = useState(props.mapUIsettings.isCountryLevelData);
    const [isSubregionLevelData, setIsSubregionLevelData] = useState(props.mapUIsettings.isSubregionLevelData);

    /**
     * Clears the country selection and reloads the full (unfiltered) presence
     * dataset for all countries.
     *
     * @remarks
     * Invoked by a background click in the world COVID maps. It rebuilds
     * the API URL without a `filterBy` / `filterValue` clause, updates country
     * state, and shows a transient success toast. The caller also clears
     * `mapSelectionObj` so the `useDeckGridLayer` highlight is removed.
     */
    const handleResetToAllCountries = useCallback(() => {
        setSelectedCountry("");
        contextT.setSelectedCountry("");

        if (mapUIsettings.inCovidDataView) {
            let url = apiRoutes.fetchDbData({
                relationName: curDatasetname.current,
                feature: contextT.curFeature || selectedFeature || mapUIsettings.defaultFeatureName,
                startDate: contextT.dateRange?.from ? format(contextT.dateRange.from, "yyyy-MM-dd") : undefined,
                endDate: contextT.dateRange?.to ? format(contextT.dateRange.to, "yyyy-MM-dd") : undefined,
                aggregation_level: isCountryLevelData ? 0 : isSubregionLevelData ? 1 : undefined,
                ...covidQueryOptions,
            });
            console.log("handleResetToAllCountries", url);

            contextT.setCurDatasetURL(url);
            contextT.setCurPresenceDatasetURL(url);
            contextT.setIsPresenceData(true);
            setIsPresData(true);
            setPresenceDataURL(url);
            setShowSuccessCountryDropdown(true);

            setTimeout(() => {
                setShowSuccessCountryDropdown(false);
            }, 5000);
        }
    }, [mapUIsettings.inCovidDataView, contextT.dateRange, contextT.curFeature, selectedFeature, mapUIsettings.defaultFeatureName, isCountryLevelData, isSubregionLevelData, map])

    const handleResetToAllCountriesRef = useRef(handleResetToAllCountries);
    useEffect(() => {
        handleResetToAllCountriesRef.current = handleResetToAllCountries;
    }, [handleResetToAllCountries]); 
    // collect data loading errors
    collectDataLoadingErrors.current = [];
    collectDataLoadingErrors.current.push(handleLoadDataError(isLoading_mapData, rawMapData as unknown as dbDATA));
    collectDataLoadingErrors.current.push(
        useBinaryGrid
            ? (binaryGrid.error ? <div>{binaryGrid.error}</div> : undefined)
            : handleLoadDataError(isLoading_JsonGrid, rawMosquitoData as unknown as dbDATA)
    );
    collectDataLoadingErrors.current.push(handleLoadDataError(isLoadingDatalist, dataList as unknown as dbDATA));
    collectDataLoadingErrors.current.push(handleLoadDataError(isLoading_Metadata, rawMetaData as unknown as dbDATA));
    collectDataLoadingErrors.current.push(handleLoadDataError(isLoadingPresenceData, rawPresenceData as unknown as dbDATA));
    collectDataLoadingErrors.current.push(handleLoadDataError(isLoadingP_species, rawP_species as unknown as dbDATA));
    collectDataLoadingErrors.current.push(handleLoadDataError(isLoadingP_years, rawP_years as unknown as dbDATA));
    collectDataLoadingErrors.current.push(handleLoadDataError(isLoading_sequenceMetadata, rawSequenceMetaData as unknown as dbDATA));
    collectDataLoadingErrors.current.push(handleLoadDataError(isLoadingS_organism, rawS_organsim as unknown as dbDATA));
    collectDataLoadingErrors.current.push(handleLoadDataError(isLoadingS_years, rawS_years as unknown as dbDATA));
    collectDataLoadingErrors.current.push(handleLoadDataError(isLoadingCapitals, rawCapitalsData as unknown as dbDATA));
    collectDataLoadingErrors.current.push(handleLoadDataError(isLoading_ColumnNames, rawColumnNames as unknown as dbDATA));


    // Clear loading spinner when all main datasets finish loading
    useEffect(() => {
        const isCOVIDLoading = mapUIsettings.inCovidDataView && isLoadingCOVIDData;
        if (!isLoading_mapData &&
            !isLoading_MosquitoData && 
            !isLoadingPresenceData && 
            !isCOVIDLoading &&
            !isLoading_sequenceMetadata &&
            !isLoadingDatalist && 
            !isLoading_Metadata && 
            !isLoadingP_species && 
            !isLoadingP_years && 
            !isLoadingS_organism && 
            !isLoadingS_years && 
            !isLoadingCapitals && 
            !isLoading_ColumnNames) {
            L_dataLoading.stop();
        } else {
            L_dataLoading.start();
        }
    }, [isLoading_mapData,
        isLoading_MosquitoData, 
        isLoadingPresenceData, 
        isLoadingCOVIDData,
        mapUIsettings.inCovidDataView,
        isLoading_sequenceMetadata, 
        isLoadingDatalist, 
        isLoading_Metadata, 
        isLoadingP_species, 
        isLoadingP_years, 
        isLoadingS_organism, 
        isLoadingS_years, 
        isLoadingCapitals, 
        isLoading_ColumnNames]);

    // assign data types
    let presenceDat= rawPresenceData as unknown as presDBdataI;
    let sequenceMetaData = rawSequenceMetaData as unknown as presDBdataI;
    let mosquitoData = rawMosquitoData as unknown as presDBdataI;
    let P_species = rawP_species as unknown as UniquesDB_entriesI;
    let P_years = rawP_years as unknown as UniquesDB_entriesI;
    let S_organism = rawS_organsim as unknown as UniquesDB_entriesI;
    let S_years = rawS_years as unknown as UniquesDB_entriesI;
    let capitalsData = rawCapitalsData as unknown as CapitalsFeatureCollection;
   
    const listOfDataSets = useMemo(() => {
        const datasets = dataList as unknown as { [key: string]: string };
        return Object.keys(datasets).sort().reduce((acc, key) => {
            acc[key] = datasets[key];
            return acc;
        }, {} as { [key: string]: string });
    }, [dataList]);
    const metaData = rawMetaData as unknown as metaDataT;
    const colNames = useMemo(() => {
        if (mapUIsettings.inCovidDataView && Array.isArray(rawColumnNames)) {
            return rawColumnNames.filter((name: string) => name !== "id");
        }
        if (useBinaryGrid) {
            if (!binaryGrid.error && binaryGrid.header.length > 0 && (binaryGrid.packedGrid?.rowCount ?? 0) > 0) {
                return binaryGrid.header.filter((name: string) => name !== "id");
            }
            return [] as string[];
        }
        const responseHasRows = Array.isArray(mosquitoData.response) && mosquitoData.response.length > 1;
        if(mosquitoData.response !== undefined && mosquitoData.header && mosquitoData.error == null && responseHasRows) {
            return mosquitoData.header.filter((name: string) => name !== "id");
        }
        else {
            return [] as string[];
        }
    }, [binaryGrid.error, binaryGrid.header, binaryGrid.packedGrid?.rowCount, mapUIsettings.inCovidDataView, mosquitoData, rawColumnNames, useBinaryGrid]);
    const mapData = useMemo<GEOjson.FeatureCollection>(() => {
        const incoming = (rawMapData as unknown as GEOjson.FeatureCollection | null) ?? null;

        if (isLoading_mapData || !incoming || !Array.isArray(incoming.features)) {
            return {
                type: "FeatureCollection",
                features: [],
            };
        }

        // filter out features with undefined, null, Alaska, or Hawaii country names
        const filteredFeatures = incoming.features.filter((feature: any) => {
            const country =
                feature?.properties?.name ??
                feature?.properties?.NAME;
            if (country === "Alaska" || country === "Hawaii") {
                console.warn(
                    "Country name is undefined, null, Alaska, or Hawaii for feature:",
                    feature
                );
                return false;
            }
            return true;
        });

        return {
            ...incoming,
            features: filteredFeatures,
        };
    }, [isLoading_mapData, rawMapData]);

    const selected_country_names = useMemo(
        () => extractCountryOptionsFromFeatures(mapData.features, locale),
        [mapData.features, locale],
    );
    const countryLocalizationIndex = useMemo(
        () => buildCountryLocalizationIndex(mapData.features),
        [mapData.features],
    );
    // 'zoomBreakpoint' defines the zoom level threshold for switching between country-level and subregion-level data.
    // zoom < zoomBreakpoint => country-level (aggregation_level=0)
    // zoom >= zoomBreakpoint => subregion-level (aggregation_level=1)
    const zoomBreakpoint = 3;



 useEffect(() => {
    console.log("setDateRange ", contextT.dateRange?.to);
 }, [contextT.dateRange]);

 
    /**
     * Synchronises local component state with the shared `InterfaceContext`.
     *
     * Full receivers mirror every linked field. Selective receivers mirror
     * only the configured visual overlays, preserving their local dataset and
     * feature selection.
     *
     * @remarks
     * In COVID view, the incoming `presenceDatasetURL` from the context
     * is sanitised to strip the sender's `aggregation_level` and
     * re-apply the correct level for **this** map's current zoom.
     */
    const applyGlobalContext = useCallback(() => {
        if(syncColorMap && curColorMapType != contextT.curColorMap){
            setColorMapType(contextT.curColorMap);
        }
        if(syncAllContext && selectedDatasetURL !== contextT.curDatasetURL && contextT.curDatasetURL != ""){
            const relationName = getRelationNameFromDatasetURL(contextT.curDatasetURL);
            if (relationName) {
                curDatasetname.current = relationName;
                setSelectedDatasetKey(relationName);
            }
            setSelectedDataset(contextT.curDatasetURL);
        }
        if(syncPresenceData && isPresData != contextT.isPresenceData && contextT.isPresenceData !== undefined){
            
            setIsPresData(contextT.isPresenceData);
           
        }
        if(syncSequenceMetaData && isSequenceMetaData != contextT.isSequenceMetaData && contextT.isSequenceMetaData !== undefined){
            setIsSequenceMetaData(contextT.isSequenceMetaData);
        }
        if(syncSequenceMetaData && pieSize != contextT.pieSize_sequenceMetaData && contextT.pieSize_sequenceMetaData !== undefined){
            setPieSize(contextT.pieSize_sequenceMetaData);
        }
        if(syncSequenceMetaData && cur_SYear != contextT.curSyear && contextT.curSyear !== undefined){
            setCur_SYear(contextT.curSyear);
        }
        if(syncSequenceMetaData && cur_Sorgansim != contextT.curSOrgansim && contextT.curSOrgansim !== undefined){
            setCur_SOrgansim(contextT.curSOrgansim);
        }
        if(syncLayerOpacity && layerOpacity != contextT.curLayerOpacity){
            setLayerOpacity(contextT.curLayerOpacity);
        }
        if (syncSequenceMetaData &&
            sequenceMetaDataURL !== contextT.curDonutChartDataURL &&
            contextT.curDonutChartDataURL !== undefined &&
            contextT.curDonutChartDataURL !== "") {
            setSequenceMetaDataURL(contextT.curDonutChartDataURL);
        }
        if (syncPresenceData &&
            presenceDataURL !== contextT.curPresenceDatasetURL &&
            contextT.curPresenceDatasetURL !== undefined &&
            contextT.curPresenceDatasetURL !== "") {
            // In COVID view, the receiving map must enforce its own
            // aggregation_level based on its local zoom, not the sender's.
            if (mapUIsettings.inCovidDataView) {
                let incomingURL = contextT.curPresenceDatasetURL;
                // Strip any aggregation_level the sender may have baked in
                incomingURL = incomingURL.replace(/&aggregation_level=[01]/g, "");
                // Re-apply the correct level for *this* map's zoom
                const localAbove = zoom >= zoomBreakpoint;
                incomingURL += localAbove ? "&aggregation_level=1" : "&aggregation_level=0";
                setPresenceDataURL(incomingURL);
            } else {
                setPresenceDataURL(contextT.curPresenceDatasetURL);
            }
        }

        if(syncAllContext && selectedFeature != contextT.curFeature && contextT.curFeature != "") {
            setSelectedFeature(contextT.curFeature);
        }
            

        if (syncAllContext) {
            if (props.mapUIsettings.isDoNotApplyCountryFromContext === false) {
                setSelectedCountry(contextT.selectedCountry);
            }
            setDateRange(contextT.dateRange);
        }

         stopContextSync();
    }, [
        contextT.curColorMap,
        contextT.curDatasetURL,
        contextT.isPresenceData,
        contextT.isSequenceMetaData,
        contextT.pieSize_sequenceMetaData,
        contextT.curLayerOpacity,
        contextT.curDonutChartDataURL,
        contextT.curPresenceDatasetURL,
        contextT.curFeature,
        contextT.selectedCountry,
        contextT.dateRange,
        contextT.curSyear,
        contextT.curSOrgansim,
        curColorMapType,
        isPresData,
        isSequenceMetaData,
        cur_SYear,
        cur_Sorgansim,
        layerOpacity,
        pieSize,
        sequenceMetaDataURL,
        presenceDataURL,
        selectedFeature,
        selectedDatasetURL,
        props.mapUIsettings.isDoNotApplyCountryFromContext,
        mapUIsettings.inCovidDataView,
        zoom,
        stopContextSync,
        syncAllContext,
        syncColorMap,
        syncLayerOpacity,
        syncPresenceData,
        syncSequenceMetaData
    ]);


    // synchronize selected feature with month selection
    const syncSelectedFeatureWithMonthSelection = useCallback(() => {
        if (contextT.curMonth <= 0 || contextT.curMonth > 12) return;
        const monthlyFeature = getActiveStringFilters(props.mapUIsettings.filterStringForAvailableFeature)
            .map((filter) => `${filter}_${contextT.curMonth}`)
            .find((feature) => colNames.includes(feature));
        if (monthlyFeature) {
            if (selectedFeature !== monthlyFeature) {
                setSelectedFeature(monthlyFeature);
                const url = buildMapDatasetURL(
                    { relationName: curDatasetname.current, feature: monthlyFeature },
                    useCompactGridResponse,
                );
                setSelectedDataset(url);
            }
        } else {
            // Handle monthly-split tables (e.g. t_2024_monthly_mean_4_ocsvm_albopictus_predictions_2023_mod)
            // where the month is encoded in the table name, not the feature column
            const monthlyMatch = curDatasetname.current.match(/^(t_\d+_monthly_mean_)\d+(_.*)/);
            if (monthlyMatch) {
                const newDatasetName = `${monthlyMatch[1]}${contextT.curMonth}${monthlyMatch[2]}`;
                if (newDatasetName !== curDatasetname.current) {
                    curDatasetname.current = newDatasetName;
                    setSelectedDatasetKey(newDatasetName);
                    const url = buildMapDatasetURL(
                        { relationName: newDatasetName, feature: selectedFeature },
                        useCompactGridResponse,
                    );
                    setSelectedDataset(url);
                }
            }
        }
    }, [contextT.curMonth, colNames, selectedFeature, props.mapUIsettings.filterStringForAvailableFeature]);

    /* eslint-disable react-hooks/set-state-in-effect -- Month changes intentionally synchronize the selected dataset or feature. */
    useEffect(() => {
        syncSelectedFeatureWithMonthSelection();
    }, [syncSelectedFeatureWithMonthSelection]);
    /* eslint-enable react-hooks/set-state-in-effect */

    /* eslint-disable react-hooks/set-state-in-effect -- This receiver intentionally mirrors shared context into local map state. */
    useEffect(() => {
        if(hasContextSync) {
            // Only show loading spinner if data-related context values changed
            const needsLoading =
                (syncAllContext && (
                    selectedDatasetURL !== contextT.curDatasetURL ||
                    selectedFeature !== contextT.curFeature
                )) ||
                (syncPresenceData && presenceDataURL !== contextT.curPresenceDatasetURL) ||
                (syncSequenceMetaData && sequenceMetaDataURL !== contextT.curDonutChartDataURL);
            if (needsLoading) {
                startContextSync();
            }
            applyGlobalContext();
        }
    }, [hasContextSync, syncAllContext, syncColorMap, syncLayerOpacity, syncPresenceData, syncSequenceMetaData, applyGlobalContext,
        startContextSync, presenceDataURL, selectedDatasetURL, selectedFeature, sequenceMetaDataURL,
        contextT.curDatasetURL, contextT.curFeature, 
        contextT.curPresenceDatasetURL, contextT.curDonutChartDataURL,
        contextT.curColorMap, contextT.isPresenceData, contextT.isSequenceMetaData,
        contextT.pieSize_sequenceMetaData, contextT.curLayerOpacity,
        contextT.selectedCountry, contextT.dateRange,
        contextT.curSyear, contextT.curSOrgansim]);
    /* eslint-enable react-hooks/set-state-in-effect */

    // if isSetIntialContextDataFromComponent is true set context values from component
    useEffect(() => {
        if (props.isSetIntialContextDataFromComponent === true) {
            // Set all relevant context values from component state
            contextT.setIsPresenceData(isPresData);
            contextT.setIsSequenceMetaData(isSequenceMetaData);
            contextT.setCurDatasetURL(selectedDatasetURL);
            contextT.setCurPresenceDatasetURL(presenceDataURL);
            contextT.setCurDonutChartDataURL(sequenceMetaDataURL);
            contextT.setCurFeature(selectedFeature);
            contextT.setCurColorMap(curColorMapType);
            contextT.setPieSize_sequenceMetaData(pieSize);
            contextT.setCurSyear(cur_SYear);
            contextT.setCurSOrgansim(cur_Sorgansim);
            contextT.setCurLayerOpacity(layerOpacity);
            contextT.setSelectedCountry(selectedCountry);
            //contextT.setDateRange(dateRange);
            // Optionally log for debugging
            console.log("SET context from component:", {
                isPresData,
                isSequenceMetaData,
                selectedDatasetURL,
                presenceDataURL,
                sequenceMetaDataURL,
                selectedFeature,
                curColorMapType,
                pieSize,
                cur_SYear,
                cur_Sorgansim,
                layerOpacity,
                selectedCountry,
               // dateRange
            });
        }
    }, [props.isSetIntialContextDataFromComponent, selectedDatasetURL, selectedFeature, curColorMapType]);


    useEffect(() => {
        if (props.isSyncMapCoordsOnTheFly_RECIEVER === true) {
            if (gridLayerTransitionRef.current) return;
            updateCoordinates(contextT.mapCoords.latitude, contextT.mapCoords.longitude, contextT.mapCoords.zoom);
            console.log("updateCoordinates:", latitude, longitude, zoom);
        }
    }, [props.isSyncMapCoordsOnTheFly_RECIEVER, contextT.mapCoords]);

    useEffect(() => {
        if(props.isSyncMapCoordsOnTheFly_SETTER === true) {
            if(contextT.mapCoords.latitude === 0 && contextT.mapCoords.longitude === 0 && contextT.mapCoords.zoom === 0) {
                contextT.setMapCoords({
                    latitude: latitude,
                    longitude: longitude,
                    zoom: zoom
                });
            }
        }
    }, [props.isSyncMapCoordsOnTheFly_SETTER, contextT.mapCoords, latitude, longitude, zoom]);

    /* eslint-disable react-hooks/set-state-in-effect -- Dataset discovery initializes the map after the server list loads. */
    useEffect(() => {
        const currentRelation = getRelationNameFromDatasetURL(selectedDatasetURL);
        const isCurrentRelationAvailable = currentRelation ? Boolean(listOfDataSets[currentRelation]) : false;
        if (props.isApplyContextData || isLoadingDatalist || (selectedDatasetURL && isCurrentRelationAvailable) || Object.keys(listOfDataSets).length === 0) return;

        const defaultCandidates = getActiveStringFilters(props.mapUIsettings.defaultDatasetName);
        let key = "-1";

        // 1. Try default candidates in priority order (candidate 0, candidate 1, ...)
        for (const candidate of defaultCandidates) {
            const foundKey = Object.keys(listOfDataSets).find(k => k === candidate || k.includes(candidate));
            if (foundKey) {
                key = foundKey;
                break;
            }
        }

        // 2. If none matched or none given, fallback to filter strings or first available
        if(key === "-1") {
            key = Object.keys(listOfDataSets).find(k => isDatasetIncluded(k, props.mapUIsettings.filterStringForAvailableDatasetInclude, props.mapUIsettings.filterStringForAvailableDatasetExclude)) || Object.keys(listOfDataSets)[0];
        }
        console.log("key:", key, "defaultCandidates:", defaultCandidates, "listOfDataSets:", listOfDataSets);
        curDatasetname.current = listOfDataSets[key];
        setSelectedDatasetKey(listOfDataSets[key]);
        const fallbackFeature = props.mapUIsettings.defaultFeatureName || "";
        setSelectedFeature(fallbackFeature);
        const url = buildMapDatasetURL(
            { relationName: listOfDataSets[key], feature: fallbackFeature },
            useCompactGridResponse,
        );
        setSelectedDataset(url);
    }, [props.isApplyContextData, props.mapUIsettings.defaultDatasetName,
        props.mapUIsettings.defaultFeatureName, props.mapUIsettings.filterStringForAvailableDatasetInclude,
        props.mapUIsettings.filterStringForAvailableDatasetExclude, isLoadingDatalist,
        listOfDataSets, selectedDatasetURL, useCompactGridResponse]);
    /* eslint-enable react-hooks/set-state-in-effect */

    /* eslint-disable react-hooks/set-state-in-effect -- Keep dropdown state synchronized with active dataset URL */
    useEffect(() => {
        const relation = getRelationNameFromDatasetURL(selectedDatasetURL);
        if (relation && relation !== selectedDatasetKey) {
            setSelectedDatasetKey(relation);
            curDatasetname.current = relation;
        }
    }, [selectedDatasetURL]);
    /* eslint-enable react-hooks/set-state-in-effect */

    // ── Initial Smart Cross-Dataset Filter Sync (useEffect) ─────────────
    // When the component mounts and resolves its initial dataset, parse
    // species and year from the table name and pre-populate the Presence
    // Data and Dengue Serotype dropdowns. Uses a ref guard so it fires
    // exactly once per mount — subsequent dataset changes go through the
    // onValueChange handler instead.
    const initialSyncDone = useRef(false);
    useEffect(() => {
        const dataset = curDatasetname.current;
        if (!dataset || initialSyncDone.current) return;
        const meta = parseHabitatDatasetMeta(dataset);
        if (!meta.species && !meta.year) return;

        initialSyncDone.current = true;

        if (meta.species) {
            setCurSpecies(meta.species);
        }
        if (meta.year) {
            setCurYear(meta.year);
            setCur_SYear(meta.year);
            contextT.setCurSyear(meta.year);
        }

        const syncedSpecies = meta.species || "ALL";
        const syncedYear = meta.year || "ALL";

        const presUrl = apiRoutes.fetchDbData({
            relationName: contextT.curPresenceDatasetName,
            feature: "pointtype",
            filterBy: "'pointtype','species','year'",
            filterValue: `'point, exact location','${syncedSpecies}','${syncedYear}'`,
        });
        setPresenceDataURL(presUrl);
        contextT.setCurPresenceDatasetURL(presUrl);

        if (meta.year) {
            const serotypeUrl = apiRoutes.fetchDbData({
                relationName: contextT.curDonutChartDatasetName,
                feature: geoAssignmentColumn,
                task: "getCount",
                filterBy: `'${sequenceColumnForDonut}','date'`,
                filterValue: `'${cur_Sorgansim}','${meta.year}'`,
            });
            setSequenceMetaDataURL(serotypeUrl);
            contextT.setCurDonutChartDataURL(serotypeUrl);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedDatasetURL]);


   
    /**
     * Resolves a raw country name (which may be in English, German, or ISO
     * format) to the correctly localised display name for the current locale.
     *
     * @param rawCountryName  - Country name as received from the API (may be
     *                          English, German, or an ISO 3166-1 alpha-3 code).
     * @param currentLocale   - Active UI locale (`"en"` or `"de"`).
     * @returns The localised country name, or the raw input unchanged if no
     *          match is found.
     */
    function getLocalizedCountryName(rawCountryName: string | undefined, currentLocale: string): string {
        if (!rawCountryName) return "";
        const norm = rawCountryName.trim().toLowerCase();
        const entry = countryLocalizationIndex.get(norm);
        if (entry) {
            return currentLocale === "de" ? entry.de : entry.en;
        }
        return rawCountryName;
    }

    /**
     * Translates a sub-region / federal-state name to its German alias
     * when the current locale is `"de"` (e.g. `"Bavaria"` → `"Bayern"`).
     *
     * @param subName        - Raw sub-region name from the API.
     * @param currentLocale  - Active UI locale.
     * @returns The localised sub-region name, or the raw input unchanged.
     */
    function getLocalizedSubregionName(subName: string | undefined, currentLocale: string): string {
        if (!subName || subName === "NULL") return "";
        if (currentLocale === "de") {
            const subLower = subName.trim().toLowerCase();
            return GERMAN_STATE_ALIASES[subLower] || subName;
        }
        return subName;
    }

    /**
     * Extracts a numeric feature value from a raw RKI (Robert Koch Institute)
     * COVID-19 record by trying a prioritised list of column-name synonyms.
     *
     * @remarks
     * RKI datasets use German column names (`accucases`, `newdeaths`, etc.)
     * while the ICV frontend normalises to English (`cumulative_confirmed`,
     * `new_deceased`). This function bridges the two naming conventions via
     * a static lookup table with ordered fallback keys.
     *
     * @param rkiRecord    - A single row from the RKI API response.
     * @param featureName  - The ICV-normalised feature name to resolve.
     * @returns The numeric value if found, or `undefined` if no matching
     *          column exists or the value is non-numeric.
     */
    function getRkiFeatureValue(rkiRecord: any, featureName: string): number | undefined {
        if (!rkiRecord) return undefined;
        const featureMap: Record<string, string[]> = {
            cumulative_confirmed: ["accucases", "newcases"],
            new_confirmed: ["newcases", "accucasesperweek"],
            cases: ["accucases", "newcases"],
            cumulative_deceased: ["accudeaths", "newdeaths"],
            accudeaths: ["accudeaths", "newdeaths"],
            deaths: ["accudeaths", "newdeaths"],
            new_deceased: ["newdeaths", "accudeathsperweek"],
            newdeaths: ["newdeaths", "accudeathsperweek"],
            accucasesperweek: ["accucasesperweek", "accucases"],
            accudeathsperweek: ["accudeathsperweek", "accudeaths"],
            cumulative_recovered: ["accurecovered", "newrecovered"],
            new_recovered: ["newrecovered"],
        };
        const keysToTry = [...(featureMap[featureName] || [featureName]), featureName, "feature"];
        for (const key of keysToTry) {
            if (rkiRecord[key] != null) {
                const num = Number(rkiRecord[key]);
                if (!isNaN(num)) return num;
            }
        }
        return undefined;
    }

    interface PreparedRkiLookup {
        hasRange: boolean;
        startRecords: any[];
        endRecords: any[];
        countryFeatureValue: string | null;
    }

    function prepareRkiLookup(
        rkiResp: any[] | undefined,
        activeFeature: string,
        isCountryLevel?: boolean,
    ): PreparedRkiLookup | null {
        if (!Array.isArray(rkiResp) || rkiResp.length === 0) return null;

        let minDate: string | undefined;
        let maxDate: string | undefined;
        for (const r of rkiResp) {
            const d = String(r?.datenstand || r?.date || "").slice(0, 10);
            if (d.length !== 10) continue;
            if (!minDate || d < minDate) minDate = d;
            if (!maxDate || d > maxDate) maxDate = d;
        }

        const hasRange = Boolean(minDate && maxDate && minDate !== maxDate);
        const endRecords = maxDate
            ? rkiResp.filter((r: any) => String(r?.datenstand || r?.date || "").slice(0, 10) === maxDate)
            : rkiResp;
        const startRecords = (hasRange && minDate)
            ? rkiResp.filter((r: any) => String(r?.datenstand || r?.date || "").slice(0, 10) === minDate)
            : [];

        let countryFeatureValue: string | null = null;
        if (isCountryLevel) {
            let totalEnd = 0, foundEnd = false;
            for (const r of endRecords) {
                const val = getRkiFeatureValue(r, activeFeature);
                if (val !== undefined) { totalEnd += val; foundEnd = true; }
            }
            if (foundEnd) {
                let totalStart = 0, foundStart = false;
                if (hasRange) {
                    for (const r of startRecords) {
                        const val = getRkiFeatureValue(r, activeFeature);
                        if (val !== undefined) { totalStart += val; foundStart = true; }
                    }
                }
                const rangeVal = (hasRange && foundStart) ? Math.max(0, totalEnd - totalStart) : totalEnd;
                countryFeatureValue = String(rangeVal);
            }
        }

        return { hasRange, startRecords, endRecords, countryFeatureValue };
    }

    /**
     * Replaces the feature value of a Germany presence-data entry with the
     * corresponding aggregated value from the precomputed RKI lookup.
     */
    function processRkiGermanyDataReplacement(
        item: presDBdataT,
        rkiLookup: PreparedRkiLookup | null,
        activeFeature: string,
        isCountryLevel?: boolean
    ): presDBdataT {
        const isDE = item.country_name === "Germany" || item.country_name === "Deutschland" || (item as any).iso_a3 === "DEU" || (item as any).country_code === "DE";
        if (!isDE || !rkiLookup) return { ...item };

        const newItem = { ...item };

        if (isCountryLevel) {
            if (rkiLookup.countryFeatureValue !== null) {
                newItem.feature = rkiLookup.countryFeatureValue;
            }
        } else {
            const rawSub = (newItem.subregion_name || (newItem as any).subregion1_name || (newItem as any).name || "").trim();
            const normName = GERMAN_STATE_ALIASES[rawSub.toLowerCase()] || rawSub;
            const normLower = normName.toLowerCase();

            const findStateRec = (records: any[]) => {
                // Priority 1: Exact state ID match via stateMappersGermany
                const tableId = stateMappersGermany.Table__State_to_ID(normName);
                const mapId = stateMappersGermany.Map__State_to_ID(normName);
                const expectedTableId = tableId !== -1 ? tableId : (mapId !== -1 ? stateMappersGermany.mapper__MapTable__ID_to_ID(mapId) : -1);

                if (expectedTableId !== -1) {
                    const matchById = records.find((r: any) => r && Number(r.idbundesland) === expectedTableId);
                    if (matchById) return matchById;
                }

                // Priority 2: Exact string match (case-insensitive)
                const matchByExactName = records.find((r: any) => {
                    if (!r) return false;
                    const b = (r.bundesland || "").trim().toLowerCase();
                    return b === normLower || b === rawSub.toLowerCase();
                });
                if (matchByExactName) return matchByExactName;

                // Priority 3: Fallback alias/substring match ONLY if exact match fails
                return records.find((r: any) => {
                    if (!r) return false;
                    const b = (r.bundesland || "").trim().toLowerCase();
                    if (!b) return false;
                    if (normLower === "sachsen" && (b === "sachsen-anhalt" || b === "niedersachsen")) return false;
                    if (rawSub.toLowerCase() === "sachsen" && (b === "sachsen-anhalt" || b === "niedersachsen")) return false;
                    return b.includes(normLower) || normLower.includes(b);
                });
            };

            const recEnd = findStateRec(rkiLookup.endRecords);
            if (recEnd) {
                const valEnd = getRkiFeatureValue(recEnd, activeFeature);
                if (valEnd !== undefined) {
                    let valStart: number | undefined = undefined;
                    if (rkiLookup.hasRange) {
                        const recStart = findStateRec(rkiLookup.startRecords);
                        if (recStart) {
                            valStart = getRkiFeatureValue(recStart, activeFeature);
                        }
                    }
                    const rangeVal = (rkiLookup.hasRange && valStart !== undefined) ? Math.max(0, valEnd - valStart) : valEnd;
                    newItem.feature = String(rangeVal);
                }
            }
        }
        return newItem;
    }

    /* eslint-disable react-hooks/set-state-in-effect -- Parsed fetch results intentionally replace the rendered presence layer. */
    useEffect(() => {
        const isRkiLoading = mapUIsettings.inCovidDataView && isLoadingCOVIDData;
        if (!isLoadingPresenceData && !isRkiLoading && props.mapDataSets.isPresenceData && presenceDat?.response) {
            let presDat: { geometry: [number, number]; feature: string; country_name?: string; subregion_name?: string }[] = [];
            const groupedPresMap = new Map<string, presDBdataT>();
            const rkiResp = (rawRkiData as unknown as dbDATA)?.response;
            const activeFeature = selectedFeature || contextT.curFeature || props.mapUIsettings.defaultFeatureName;
            const isCumulative = activeFeature.startsWith("cumulative_") || activeFeature.startsWith("accu");
            const rkiLookup = mapUIsettings.inCovidDataView
                ? prepareRkiLookup(rkiResp, activeFeature, isCountryLevelData)
                : null;

            try {
                presenceDat.response.forEach((d: presDBdataT) => {
                    let item = mapUIsettings.inCovidDataView
                        ? processRkiGermanyDataReplacement(d, rkiLookup, activeFeature, isCountryLevelData)
                        : { ...d };

                    if (item.geometry || (item.latitude && item.longitude && !isNaN(item.latitude) && !isNaN(item.longitude))) {
                        if (item.latitude && item.longitude && !isNaN(item.latitude) && !isNaN(item.longitude)) {
                            if (mapUIsettings.inCovidDataView == true) {
                                preprocessPresenceDataForLatLng(item, groupedPresMap, isCumulative);
                            } else {
                                presDat.push({ geometry: [item.latitude, item.longitude], feature: item.feature });
                            }
                        } else {
                            const coords = pointParser(item.geometry);
                            if (!isNaN(coords[0]) && !isNaN(coords[1])) {
                                presDat.push({ geometry: coords, feature: item.feature });
                            }
                        }
                    }
                });
                if (groupedPresMap.size > 0) {
                    for (const item of groupedPresMap.values()) {
                        if (item.latitude && item.longitude && !isNaN(item.latitude) && !isNaN(item.longitude)) {
                            presDat.push({
                                geometry: [item.latitude, item.longitude],
                                feature: item.feature,
                                subregion_name: item.subregion_name,
                                country_name: item.country_name,
                            });
                        }
                    }
                }
            } catch (e) {
                const errorMsg = "Error while parsing the dataset. CSV format is required: " + e;
                console.log("Error:", errorMsg);
                collectDataLoadingErrors.current.push(<div>{errorMsg}</div>);
            }
            setPresData(presDat);
        }
    }, [presenceDat, isLoadingPresenceData, rawRkiData, isLoadingCOVIDData, selectedFeature, contextT.curFeature, contextT.targetDate, dateRange, props.mapUIsettings.defaultFeatureName, isCountryLevelData]);
    /* eslint-enable react-hooks/set-state-in-effect */

    // ------------------------------------------------------------------
    // Zoom-dependent auto-switch between country-level and subregion-level
    // ------------------------------------------------------------------
    // Track the previous zoom "side" of the threshold so we only re-fetch
    // when the user actually crosses the boundary.
    const prevZoomAboveThreshold = useRef<boolean | null>(null);

    /* eslint-disable react-hooks/set-state-in-effect -- Crossing the zoom threshold intentionally switches aggregation state. */
    useEffect(() => {
        if (!mapUIsettings.inCovidDataView) return;

        const isAboveThreshold = zoom >= zoomBreakpoint;

        // Skip if the side hasn't changed (or on first mount we initialise)
        if (prevZoomAboveThreshold.current === isAboveThreshold) return;
        prevZoomAboveThreshold.current = isAboveThreshold;

        // Determine the new data-level flags
        const newCountryLevel = !isAboveThreshold;
        const newSubregionLevel = isAboveThreshold;

        // Only act if the flags actually need to change
        if (newCountryLevel === isCountryLevelData && newSubregionLevel === isSubregionLevelData) return;

        // Update local + context state
        setIsCountryLevelData(newCountryLevel);
        setIsSubregionLevelData(newSubregionLevel);
        contextT.setIsCountryLevelData(newCountryLevel);
        contextT.setIsSubregionLevelData(newSubregionLevel);

        // Re-build the local presence data URL with the correct aggregation level.
        // Do not push this URL to context, so each map keeps its own
        // zoom-appropriate aggregation level independently.
        let url = presenceDataURL;
        // Strip any existing aggregation_level parameter.
        url = url.replace(/&aggregation_level=[01]/g, "");
        // Append the correct one.
        url += newCountryLevel ? "&aggregation_level=0" : "&aggregation_level=1";
        setPresenceDataURL(url);

        console.log(
            `[Zoom-switch] zoom=${zoom}, threshold=${zoomBreakpoint}, ` +
            `country=${newCountryLevel}, subregion=${newSubregionLevel}`
        );
    }, [zoom, mapUIsettings.inCovidDataView, isCountryLevelData, isSubregionLevelData, presenceDataURL]);
    /* eslint-enable react-hooks/set-state-in-effect */

     // *** useRef *** //
    const divRef = useRef<HTMLDivElement | null>(null);
    let layerUpdateHandlerTime = useRef<ReturnType<typeof setTimeout> | null>(null);


    
  const DonutColors = useMemo(() => {
        const colors: Record<string, string> = {};
        const entries = Array.isArray(S_organism?.response)
            ? [...S_organism.response]
                .filter((item: any) => typeof item?.feature === "string" && item.feature !== "")
                .sort((a: any, b: any) => a.feature.localeCompare(b.feature))
            : [];
        entries.forEach((item: any, index: number) => {
            colors[item.feature] = categoricalColors[index % categoricalColors.length] || "#808080";
        });
        return colors;
    }, [S_organism]);

// Derive country counts for the selected countries
const countryCounts = useMemo<{ [key: string]: any }>(() => {
    if (
        !shouldLoadSequenceData ||
        isLoading_sequenceMetadata ||
        isLoadingSequenceBreakdown ||
        isLoading_mapData
    ) return {};

    const totals = Array.isArray(sequenceMetaData?.response) ? sequenceMetaData.response : [];
    const breakdownResponse = rawSequenceBreakdown as unknown as dbDATA;
    const breakdown = Array.isArray(breakdownResponse?.response) ? breakdownResponse.response : [];
    const counts: { [key: string]: any } = {};

    totals.forEach((item: any) => {
        let countryCenter = getCountryCenterFromMapData(mapData, item.feature);
        if (countryCenter && countryCenter.lat === 0 && countryCenter.lng === 0) {
            const fallback = categoryCoordsMap[item.feature];
            if (fallback) countryCenter = { lat: fallback[0], lng: fallback[1] };
        }
        if (countryCenter && (countryCenter.lat !== 0 || countryCenter.lng !== 0)) {
            counts[item.feature] = {
                count: item.count,
                center: countryCenter,
                counts: [],
                labels: [],
            };
        }
    });

    breakdown.forEach((item: any) => {
        const country = counts[item.feature];
        if (!country) return;
        country.counts.push(Number(item.count));
        country.labels.push(item.category);
    });

    return counts;
}, [
    shouldLoadSequenceData,
    sequenceMetaData,
    rawSequenceBreakdown,
    isLoading_sequenceMetadata,
    isLoadingSequenceBreakdown,
    isLoading_mapData,
    mapData,
]);


  

    const sequenceMedatdata_colorMap = useMemo(() => {
        if (!sequenceMetaData || !isSequenceMetaData) return null;
        let colorMap = d3.scaleSequential(d3.interpolateCividis);
        // Convert countryCounts object to array of { feature: number }
        const countryCountsArr = Object.values(countryCounts)
            .map((obj: any) => ({ feature: obj.count }))
            .filter((obj: any) => typeof obj.feature === "number" && !isNaN(obj.feature));
        let [mi, ma] = getMinMaxFeature(countryCountsArr);
        colorMap.domain([mi, ma]);
        console.log("sequenceMetaData domain:", colorMap, mi ,ma);
        return colorMap;
    }, [countryCounts, sequenceMetaData, isSequenceMetaData]);



// ─── Shared hook: parse raw polygon data → Map<gridCellIndex, VisDataT> ───
    const {
        gridData: parsedGridData,
        parseErrors,
        featureRange: gridFeatureRange,
        cellSize: parsedGridCellSize,
    } = useGridDataParser({
        isLoading: useBinaryGrid || isLoading_MosquitoData || (mapUIsettings.inCovidDataView ?? false),
        rawData: mosquitoData,
        gridcellSizeRef: gridcellSizeLatLng,
    });

    useEffect(() => {
        if (useBinaryGrid && binaryGrid.cellSize.lat > 0 && binaryGrid.cellSize.lng > 0) {
            gridcellSizeLatLng.current.lat = binaryGrid.cellSize.lat;
            gridcellSizeLatLng.current.lng = binaryGrid.cellSize.lng;
        }
    }, [binaryGrid.cellSize.lat, binaryGrid.cellSize.lng, useBinaryGrid]);

    const activeGridCellSize = useBinaryGrid ? binaryGrid.cellSize : parsedGridCellSize;
    const activeGridFeatureRange = useBinaryGrid ? binaryGrid.featureRange : gridFeatureRange;
    const activeGridHasError = useBinaryGrid ? binaryGrid.error !== null : mosquitoData?.error != null;
    const activeGridCellCount = useBinaryGrid
        ? (binaryGrid.packedGrid?.buffers.cellCount ?? 0)
        : parsedGridData.size;

    /* eslint-disable react-hooks/set-state-in-effect -- Successful parser output replaces the retained render grid. */
    useEffect(() => {
        if (parsedGridData.size > 0) {
            setGridData(parsedGridData);
        }
        if (parseErrors.length > 0) {
            parseErrors.forEach(e => collectDataLoadingErrors.current.push(<div>{e}</div>));
        }
    }, [parsedGridData, parseErrors]);
    /* eslint-enable react-hooks/set-state-in-effect */



    // *** functions *** //

    // Debounce timer for broadcasting coordinates to other synced maps via context.
    // This prevents rapid zoom (wheel) or pan events from flooding the context
    // while still keeping the local map responsive.
    const mapCoordsDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const MAP_COORDS_DEBOUNCE_MS = 250;

    // Clean up on unmount
    useEffect(() => {
        return () => {
            if (mapCoordsDebounceRef.current) clearTimeout(mapCoordsDebounceRef.current);
        };
    }, []);

    /**
     * Sets the map viewport to the given coordinates after clamping them
     * to valid world bounds.
     *
     * When this component is configured as a SETTER (`isSyncMapCoordsOnTheFly_SETTER`),
     * the coordinates are also debounced (250 ms) and broadcast to
     * `InterfaceContext.mapCoords` so that RECEIVER maps can mirror the viewport.
     *
     * @param latitude  - Target latitude (will be clamped to `[-90, 90]`).
     * @param longitude - Target longitude (will be clamped to `[-180, 180]`).
     * @param zoom      - Target zoom level (clamped to `[MIN_ZOOM, MAX_ZOOM]`).
     */
    function updateCoordinates(latitude: number, longitude: number, zoom: number) {
        const [clampedLat, clampedLng, clampedZoom] = clampCoordinates(latitude, longitude, zoom);

        if(props.isSyncMapCoordsOnTheFly_SETTER === true) {
            // Debounce the context broadcast so rapid zoom / pan events
            // are batched before other maps react.
            if (mapCoordsDebounceRef.current) clearTimeout(mapCoordsDebounceRef.current);
            mapCoordsDebounceRef.current = setTimeout(() => {
                contextT.setMapCoords({
                    latitude: clampedLat,
                    longitude: clampedLng,
                    zoom: clampedZoom
                });
            }, MAP_COORDS_DEBOUNCE_MS);
        }
        // update the local state immediately so this map stays responsive
        setCoordinates([clampedLat, clampedLng, clampedZoom]);
    }

    /**
     * Country-selection handler used by `useDeckGridLayer` polygon hits and the dropdown.
     *
     * Performs the following steps:
     * 1. Resolves `countryIdentifier` (ISO alpha-3, English name, or
     *    localised name) to the matching GeoJSON feature.
     * 2. In COVID data view, builds a filtered API URL scoped to the
     *    selected country and updates `InterfaceContext` + local state
     *    (dataset URL, date range, country code).
     * 3. Stores the selected country locally and, when configured, in the
     *    shared context. A map-based dropdown can fit the polygon bounds.
     * 4. Stores the feature in `mapSelectionObj` for linked views and optional
     *    map transitions. The `useDeckGridLayer` click handler owns polygon highlighting.
     *
     * @param countryIdentifier - ISO 3166-1 alpha-3 code, GeoJSON `name`,
     *                            or `NAME` property of the target country.
     *
     * @param directFeature - Polygon already resolved by `useDeckGridLayer` hit testing.
     *
     * @remarks The `useDeckGridLayer` click handler checks `mapInteractions.disableClick`
     * before calling this function. COVID selection shows a 3 s toast.
     */
    function selectCountry(countryIdentifier: string, directFeature?: GEOjson.Feature) {
        if (!map) return;

        // 1. Find the matching GeoJSON feature in mapData (or use directFeature if already resolved)
        const lowerId = countryIdentifier.trim().toLowerCase();
        const matchesCountryIdentifier = (value: unknown) =>
            String(value ?? '').trim().toLowerCase() === lowerId;
        const matchingFeature = directFeature || mapData?.features?.find(
            (f: any) => {
                const p = f.properties || {};
                return (
                    matchesCountryIdentifier(getFeatureIsoA3(p)) ||
                    matchesCountryIdentifier(p.iso_a3) ||
                    matchesCountryIdentifier(p.name) ||
                    matchesCountryIdentifier(p.NAME) ||
                    matchesCountryIdentifier(p.name_de) ||
                    matchesCountryIdentifier(p.NAME_de) ||
                    matchesCountryIdentifier(p.name_en) ||
                    matchesCountryIdentifier(p.NAME_en) ||
                    matchesCountryIdentifier(p.admin)
                );
            }
        );
        if (!matchingFeature) return;

        const countryName = (matchingFeature.properties as any)?.name ?? (matchingFeature.properties as any)?.NAME ?? "";
        const countryCode = getFeatureIsoA3(matchingFeature.properties as Record<string, unknown>) ?? countryIdentifier;
        curPropertyNames.current = countryName;
        hoverCountry.current = countryName;

        // 2. COVID data view: build API URL and update state
        if (mapUIsettings.inCovidDataView) {
            d3.selectAll(".leaflet-popup-pane").each(function () {
                d3.select(this).selectAll(".custom-popup").remove();
            });

            let featureName = contextT.curFeature || selectedFeature;
            if (!featureName) {
                featureName = mapUIsettings.defaultFeatureName;
                contextT.setCurFeature(featureName);
            }

            const datasetName =
                curDatasetname.current ||
                getActiveStringFilters(props.mapUIsettings.defaultDatasetName)[0] ||
                contextT.curPresenceDatasetName ||
                (mapUIsettings.inCovidDataView ? "epidemiology_geography_whole_df_w_geometry" : "");

            if (!curDatasetname.current && datasetName) {
                curDatasetname.current = datasetName;
            }

            const url = apiRoutes.fetchDbData({
                relationName: datasetName,
                feature: featureName,
                filterBy: COVID_COUNTRY_FILTER_COLUMN,
                filterValue: countryCode,
                startDate: (dateRange?.from && dateRange?.to) ? format(dateRange.from, "yyyy-MM-dd") : undefined,
                endDate: (dateRange?.from && dateRange?.to) ? format(dateRange.to, "yyyy-MM-dd") : undefined,
                aggregation_level: isCountryLevelData ? 0 : isSubregionLevelData ? 1 : undefined,
                ...covidQueryOptions,
            });

            if (dateRange?.from && dateRange?.to) {
                setDateRange({ from: dateRange.from, to: dateRange.to });
                contextT.setDateRange({ from: dateRange.from, to: dateRange.to });
            }

            contextT.setCurPresenceDatasetName(datasetName);
            contextT.setCurDatasetURL(url);
            contextT.setCurPresenceDatasetURL(url);
            contextT.setIsPresenceData(true);
            setIsPresData(true);
            setPresenceDataURL(url);
            setShowSuccessCountryDropdown(true);

            setTimeout(() => {
                setShowSuccessCountryDropdown(false);
            }, 3000);
        }

        setSelectedCountry(countryIdentifier);
        if (props.mapUIsettings.isDoNotApplyCountryFromContext === false) {
            contextT.setSelectedCountry(countryCode);
        }

        // 3. Zoom/move to country bounds ONLY when explicitly configured (e.g. map-based country selection dropdown)
        if (props.mapUIsettings.isCountrySelectionDropdownMapBased && matchingFeature && L && map) {
            const bounds = L.geoJSON(matchingFeature as any).getBounds();
            if (bounds && bounds.isValid()) {
                map.fitBounds(bounds, { maxZoom: 8, padding: [20, 20] });
            }
        }

        contextT.setMapSelectionObj(matchingFeature as GEOjson.Feature);
        curPropertyNames.current = countryName;
    }

    /**
     * Groups presence-data records by geographic coordinate, aggregating
     * feature values for duplicate `[latitude, longitude]` pairs.
     *
     * When a record with the same coordinates already exists in
     * `groupedPresData`, its feature value is updated via
     * {@link updateFeatureValueForLatLng}. Otherwise a new entry is
     * appended.
     *
     * @param d              - A single presence-data record to merge.
     * @param groupedPresData - Accumulator array of already-grouped records
     *                          (mutated in place).
     * @returns The same `groupedPresData` reference, now containing the
     *          merged entry (returned for chaining convenience).
     *
     * @remarks
     * Used exclusively in the COVID epidemiology data pipeline where
     * multiple daily records share the same sub-region centroid and need
     * to be collapsed into a single visual point.
     *
     * @see {@link updateFeatureValueForLatLng}
     */
    function preprocessPresenceDataForLatLng(
        d: presDBdataT,
        groupedPresMap: Map<string, presDBdataT>,
        isCumulative: boolean,
    ): void {
        const key = `${d.latitude},${d.longitude}`;
        const existing = groupedPresMap.get(key);
        if (existing) {
            existing.latitude = d.latitude;
            existing.longitude = d.longitude;
            existing.geometry = d.geometry;
            existing.feature = isCumulative
                ? String(Math.max(Number(existing.feature), Number(d.feature)))
                : String(Number(existing.feature) + Number(d.feature));
        } else {
            groupedPresMap.set(key, {
                geometry: d.geometry,
                feature: d.feature,
                latitude: d.latitude,
                longitude: d.longitude,
                subregion_name: d.subregion_name,
                country_name: d.country_name,
            });
        }
    }
   
   /*************************
  * *** DETECT RESIZE *** *
  **************************/
  let {dimensions, setSizes, element, sizeRef } = useChartResizer(props.chartName);
  dimensions = dimensions || { width: 0, height: 0 };


  useEffect(() => {
    // remove existing scale bar
   d3.select("#"+id_scaleBar).remove();
   d3.select("#"+id_colorMap).remove();
}, [dimensions, id_scaleBar, id_colorMap]);




  /*********************************
   * *** Layer Update Handler **** *
   *********************************/
// The deck.gl grid and point layers render directly from map events at 60 FPS without
// debouncing or spinners. Only temporary drag-hidden settings chrome uses this debounce.
useLayerUpdateDebounce({
    curMouseEventRef: curMouseEvent,
    timerRef: layerUpdateHandlerTime,
    interactionMap: map,
    onDebounceComplete: () => {
        setIsSettingsOpen((prev) => (prev ? prev : true));
    },
    deps: [dimensions, map, latitude, longitude, zoom, curColorMapType, isPresData],
});


// ─── Shared hook: sync React state → Leaflet map view (replaces nested RenderMap_onPosUpdate) ───
useMapPosition({ map, latitude, longitude, zoom });


// ─── Shared hook: fly-to transition (replaces nested MapTransition) ───
useMapTransition({
    map,
    L,
    isEnabled: !!props.isApplyTransitions,
    selectionObj: contextT.mapSelectionObj,
    latitude,
    longitude,
    duration: mapFlyTransitionTime,
    updateCoordinates,
    resolveCenter: (selObj) => {
        // World variant: try to resolve center from mapData first
        const countryName = selObj?.properties?.name || selObj?.properties?.NAME;
        if (!countryName) return null;
        const center = getCountryCenterFromMapData(mapData, countryName);
        if (center && (center.lat !== 0 || center.lng !== 0)) return center;
        return null; // fall back to geometry bounds (handled by the hook)
    },
    onTransitionStart: () => {
        gridLayerTransitionRef.current = true;
        if (props.mapUIsettings.isSettingsBlendAnimation) {
            setIsSettingsOpen(false);
        }
    },
    onTransitionEnd: () => {
        // Restore UI after transition.
        gridLayerTransitionRef.current = false;
        if (props.mapUIsettings.isSettingsBlendAnimation) {
            setIsSettingsOpen(true);
        }
    },
});


// ─── Shared hook: invalidateSize on resize (replaces nested MapWatchRezies) ───
useMapResize({ map, dimensions });


const isCapitalLabel = zoom >= 3.9;


/**
 * Creates a throttled wrapper around `func` that ensures at most one
 * invocation per `delay` milliseconds (leading-edge).
 *
 * @param func  - The function to throttle.
 * @param delay - Minimum interval between invocations (ms).
 * @returns A throttled function with the same signature.
 */
const throttle = (func: Function, delay: number) => {
    let lastCall = 0;
    return (...args: any[]) => {
        const now = Date.now();
        if (now - lastCall >= delay) {
            lastCall = now;
            func(...args);
        }
    };
};

const removeGridCellHighlight = useCallback((
    layerRef: React.MutableRefObject<Leaflet.Rectangle | null>,
) => {
    const layer = layerRef.current;
    if (layer && map?.hasLayer(layer)) map.removeLayer(layer);
    layerRef.current = null;
}, [map]);

const showGridCellHighlight = useCallback((
    layerRef: React.MutableRefObject<Leaflet.Rectangle | null>,
    bounds: [[number, number], [number, number]],
    style: Leaflet.PathOptions,
) => {
    if (!map || !L) return;

    if (layerRef.current) {
        layerRef.current.setBounds(bounds);
        if (!map.hasLayer(layerRef.current)) layerRef.current.addTo(map);
    } else {
        layerRef.current = L.rectangle(bounds, {
            ...style,
            interactive: false,
        }).addTo(map);
    }
    layerRef.current.bringToFront();
}, [L, map]);

useEffect(() => () => {
    const layers = [hoverGridCellLayerRef, selectedGridCellLayerRef];
    for (const layerRef of layers) {
        const layer = layerRef.current;
        if (layer && map?.hasLayer(layer)) map.removeLayer(layer);
        layerRef.current = null;
    }
}, [map]);

/**
 * Throttled Leaflet `mousemove` handler responsible for grid-cell hit-
 * testing, tooltip rendering, feature-value lookup, and selected-cell
 * highlighting.
 *
 * @remarks
 * Wrapped in a 16 ms throttle (≈ 60 fps) to avoid layout thrashing.
 * In non-COVID view, calls {@link addToolTip} to render the hover
 * tooltip. In COVID view, point clicks open a popup via {@link handleDeckPointClick}.
 */
const HandleMouseMoveX = useCallback(
    throttle((event: L.LeafletMouseEvent, map: L.Map, gridData: any) => {

    let debug = false;

    if (!map || !L?.geoJSON || !gridData) {
        console.error("Map instance is not available.");
        return;
    }

    if (isDonutTooltipVisibleRef.current) return;

        
        removeAllTooltips();
        
        if (!mapUIsettings.inCovidDataView) {
            addToolTip();
        }
      
    
        /**
         * Renders the grid-cell hover tooltip (or pin marker) at the
         * current cursor position, showing the feature value, unit,
         * and cell coordinates.
         */
        function addToolTip() {
        let unit = "";
        let value: any = "";
        if(Number.isNaN(curGridCellFeature.current)) {
            value = "NA";
            unit = "";
        }
        else{
            ({ value, unit } = alignFeature_to_Metadata(curGridCellFeature.current, selectedFeature, metaData));
        }

        // Build color legend bar HTML
        let colorBarHtml = "";
        if (value !== "NA" && metaData[selectedFeature] !== undefined) {
            let minGoodVal = alignFeature_to_Metadata(minVal, selectedFeature, metaData).value;
            let maxGoodVal = alignFeature_to_Metadata(maxVal, selectedFeature, metaData).value;
            [minGoodVal, maxGoodVal] = getGoodReadableRange(minGoodVal, maxGoodVal);

            const cMap = d3.scaleSequential(availableColorMaps[curColorMapType as keyof typeof availableColorMaps]);
            cMap.domain([minGoodVal, maxGoodVal]);
            if (curColorMapType === "interpolateRdBu") {
                const cUnit = alignFeature_to_Metadata(minVal, selectedFeature, metaData).unit;
                if ((minGoodVal < 0 && maxGoodVal > 0) || (cUnit === "K" || cUnit === "°C")) {
                    const m = Math.max(Math.abs(minGoodVal), Math.abs(maxGoodVal));
                    minGoodVal = -m;
                    maxGoodVal = m;
                }
                cMap.domain([maxGoodVal, minGoodVal]);
            }

            // Build gradient stops
            const numStops = 12;
            const stops: string[] = [];
            for (let i = 0; i <= numStops; i++) {
                const t = i / numStops;
                const v = minGoodVal + t * (maxGoodVal - minGoodVal);
                const col = cMap(v);
                stops.push(`${col} ${(t * 100).toFixed(1)}%`);
            }

            // Compute arrow position (clamped 0-100%)
            const range = maxGoodVal - minGoodVal;
            const pct = range !== 0 ? Math.max(0, Math.min(100, ((value - minGoodVal) / range) * 100)) : 50;

            colorBarHtml = `
                <div style="position:relative; margin:8px 0 2px 0; padding-top:14px;">
                    <div style="position:absolute; left:${pct.toFixed(1)}%; top:0; transform:translateX(-50%); color:#fff; font-size:11px; line-height:1; text-shadow:0 1px 2px rgba(0,0,0,0.4);">▼</div>
                    <div style="height:8px; border-radius:4px; background:linear-gradient(to right, ${stops.join(", ")}); border:1px solid rgba(255,255,255,0.25);"></div>
                    <div style="display:flex; justify-content:space-between; margin-top:2px; font-size:9px; color:rgba(199,210,254,0.8);">
                        <span>${minGoodVal.toLocaleString(locale, { maximumFractionDigits: 1 })}</span>
                        <span>${maxGoodVal.toLocaleString(locale, { maximumFractionDigits: 1 })}</span>
                    </div>
                </div>
            `;
        }

        // Remove existing tooltip completely before re-adding
        if (map && toolTipRef.current && map.hasLayer(toolTipRef.current)) {
            map.removeLayer(toolTipRef.current);
        }
        
        toolTipRef.current.setLatLng(event.latlng);
        
        if( props.mapStyles.isTooltopVisible==true) {
           
        
        toolTipRef.current.setContent(
            renderStandardTooltipHTML({
                value: value.toLocaleString(locale),
                unit: unit,
                description: metaData[selectedFeature] !== undefined ? metaData[selectedFeature].description : "N/A",
                colorBarHtml: colorBarHtml,
                rows: [
                    { label: String(t.rich("tooltip.country")), value: getLocalizedCountryName(contextT.mouseEvent.current.country, locale) },
                    {
                        label: String(t.rich("tooltip.latLong")),
                        value: `${curGridCell.current[0].toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / ${curGridCell.current[1].toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                    },
                ],
                chartId: "toolTip" + chart,
            })
        );
        }if (props.mapStyles.isMapMarkerTooltipVisible==true) {
            // Use a real L.marker with a custom SVG divIcon so the pin tip sits
            if (L && map) {
                const pinSvg = `
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 36" width="24" height="36">
                        <path d="M12 0C5.373 0 0 5.373 0 12c0 9 12 24 12 24S24 21 24 12C24 5.373 18.627 0 12 0z"
                              fill="#4f46e5" stroke="#fff" stroke-width="1.5"/>
                        <circle cx="12" cy="12" r="5" fill="#fff" opacity="0.9"/>
                    </svg>`;
                const icon = L.divIcon({
                    html: pinSvg,
                    className: '',           // suppress Leaflet's default white box
                    iconSize: [24, 36],
                    iconAnchor: [12, 36],    // tip of the pin (bottom-centre)
                });
                if (!cursorMarkerRef.current) {
                    cursorMarkerRef.current = L.marker(event.latlng, {
                        icon,
                        interactive: false,
                        zIndexOffset: 9000,
                    }).addTo(map);
                } else {
                    cursorMarkerRef.current.setIcon(icon);
                    cursorMarkerRef.current.setLatLng(event.latlng);
                    if (!map.hasLayer(cursorMarkerRef.current)) {
                        cursorMarkerRef.current.addTo(map);
                    }
                }
            }
            return; // skip tooltip for the marker-only case
        }

        if (map) {
            map.openTooltip(toolTipRef.current);
        }
        }
        if (isLoading_MosquitoData) return;
        const gridCellDims = {
            lat: gridcellSizeLatLng.current.lat,
            lng: gridcellSizeLatLng.current.lng,
        };
        if (
            !Number.isFinite(gridCellDims.lat) || gridCellDims.lat <= 0 ||
            !Number.isFinite(gridCellDims.lng) || gridCellDims.lng <= 0 ||
            !Number.isFinite(event.latlng.lat) || !Number.isFinite(event.latlng.lng)
        ) return;

        let firstTopLeft: [number, number] | undefined;
        if (useBinaryGrid) {
            if (!binaryGrid.packedGrid || binaryGrid.packedGrid.rowCount === 0) return;
            firstTopLeft = binaryGrid.packedGrid.geometry.firstTopLeft;
        } else {
            const mapVal = gridData.entries().next();
            if (!mapVal || mapVal.done) return;
            const [, firstVisData] = mapVal.value;
            firstTopLeft = firstVisData.corners
                ? [
                    Math.max(firstVisData.corners[0], firstVisData.corners[2], firstVisData.corners[4], firstVisData.corners[6]),
                    Math.min(firstVisData.corners[1], firstVisData.corners[3], firstVisData.corners[5], firstVisData.corners[7]),
                ] as [number, number]
                : firstVisData.bounds
                    ? [firstVisData.bounds[0], firstVisData.bounds[2]] as [number, number]
                    : firstVisData.topLeft || firstVisData.geometry?.[0];
        }
        if (!firstTopLeft || !firstTopLeft.every(Number.isFinite)) return;
        let gridOffset = getGridOffset(
            firstTopLeft[0],
            firstTopLeft[1],
            gridcellSizeLatLng.current.lat,
            gridcellSizeLatLng.current.lng
        );
        const wrappedMousePosition = map.wrapLatLng(event.latlng);
        let coords = {lat: wrappedMousePosition.lat, lng: wrappedMousePosition.lng};
        let curSnapped = snapToGrid(coords, gridCellDims, gridOffset);

        // Compute the top-left corner of the current grid cell
        let rPoint = roundLatLng(curSnapped.topLeft); 

        let gridLat = rPoint.lat;
        let gridLng = rPoint.lng;
        if (!Number.isFinite(gridLat) || !Number.isFinite(gridLng)) return;

        // Leaflet allows horizontal world copies. Keep data lookup coordinates
        // normalized, but draw the highlight in the copy nearest this map.
        const longitudeWorldOffset = 360 * Math.round(
            (map.getCenter().lng - wrappedMousePosition.lng) / 360,
        );
        const displayGridLng = gridLng + longitudeWorldOffset;
        const gridLatBottom = gridLat - gridcellSizeLatLng.current.lat;
        const gridLngRight = displayGridLng + gridcellSizeLatLng.current.lng;
        showGridCellHighlight(
            hoverGridCellLayerRef,
            [[gridLatBottom, displayGridLng], [gridLat, gridLngRight]],
            {
                color: "black",
                weight: 1,
                fillColor: "red",
                fillOpacity: 0.5,
            },
        );

        // avoid unnecessary updates
        if (curGridCell.current[0] === curSnapped.center.lat && curGridCell.current[1] === curSnapped.center.lng) {
            return; // No change in grid cell
        }
        //console.log("drawTooltip...")
        curGridCell.current = [curSnapped.center.lat, curSnapped.center.lng];

        curGridCellID.current = getGridCellIndex(curSnapped.center, gridCellDims);
        curGridCellFeature.current = NaN; // Use NaN to indicate an invalid or uninitialized state

        // get gridCell Data
        const curGridCellDat = useBinaryGrid
            ? binaryGrid.packedGrid?.getCellAt(curGridCellID.current, curSnapped.center.lat, curSnapped.center.lng)
            : gridData.get(curGridCellID.current);
        curGridCellFeature.current = curGridCellDat?.feature ?? NaN;

        // get rowID
        let rowID = curGridCellDat?.rowID ?? NaN;
        curGridCellRowID.current = rowID;

        // Keep the selected cell above the moving hover highlight.
        DrawSelectedGridCell(contextT.selectedGridcellID);

        let textFields = d3.selectAll(".grid-cell-text");
        if (textFields.size() > 30) {
            textFields.remove();
        }
        // Draw the grid cell text
        if(debug) {
            const topLeft = map.latLngToLayerPoint([gridLat, displayGridLng]);
            const bottomRight = map.latLngToLayerPoint([gridLatBottom, gridLngRight]);
            const width = Math.abs(bottomRight.x - topLeft.x);
            d3.select(map.getContainer()).select("svg").append("text")
                .attr("class", "grid-cell-text")
                .attr("x", topLeft.x + width / 2)
                .attr("y", topLeft.y + width / 2)
                .attr("text-anchor", "middle")
                .attr("dominant-baseline", "middle")
                .attr("fill", "white")
                .attr("font-size", "12px")
                .text(`${curGridCellID.current} [idx: ${curGridCellDat?.visDatIdx ?? "N/A"}]`);
        }

    }, 16), [map, L, gridData, binaryGrid.packedGrid, useBinaryGrid, isLoading_MosquitoData, metaData, selectedFeature, locale, t, contextT.selectedGridcellID, curColorMapType, showGridCellHighlight]);
 // first call of draw function: keeps rectangle correctly projected during zooming/panning   
DrawSelectedGridCell(contextT.selectedGridcellID);

/**
 * Hook-function that registers Leaflet map interaction listeners
 * (`moveend`, `zoomend`, `mousemove`, `mouseout`) and wires them
 * to `HandleMouseMoveX` and `updateCoordinates`.
 */
function MapMouseEvents() {
    useEffect(() => {
        if (!map) return;
        if (true) {
            const handleMouseEvent = () => {
                if (gridLayerTransitionRef.current) return;
                let curCenter = map.getCenter();
                let curZoom = map.getZoom();
                curCenter.lat = Math.round(curCenter.lat * CALCER) / CALCER;
                curCenter.lng = Math.round(curCenter.lng * CALCER) / CALCER;
                curZoom = Math.round(curZoom * 100) / 100;

                const [currentLat, currentLng, currentZoom] = coordsRef.current;
                if (curCenter) {
                    if (curCenter.lng !== currentLng || curCenter.lat !== currentLat || curZoom !== currentZoom) {
                        updateCoordinates(curCenter.lat, curCenter.lng, curZoom);
                    }
                }
            };

              const handleMouseMove = (event: L.LeafletMouseEvent) => {
                if (isDonutTooltipVisibleRef.current) return;

               
           
                if (event.originalEvent.buttons === 1) { // 1 means left mouse button is pressed
                    setIsSettingsOpen((prev) => prev ? false : prev);
                    curMouseEvent.current = "drag";
                } else {
                    curMouseEvent.current = "mousemove";
                }
                //console.log("setMouseEvent:", curMouseEvent.current, event);
                    if (
                    typeof curMapMouseEvents.current.lastSetTime === "number" &&
                    Date.now() - curMapMouseEvents.current.lastSetTime > 16
                ) {
                    //console.log("time:",  Date.now() - curMapMouseEvents.current.lastSetTime );
                    contextT.mouseEvent.current.type = curMouseEvent.current;
                    contextT.mouseEvent.current.event = event;
                    contextT.mouseEvent.current.position = [event.latlng.lng, event.latlng.lat];
                    contextT.notifyMouseEvent();
                 
                    curMapMouseEvents.current.lastSetTime = Date.now();

        }
            };
            const handleMouseClick = () => {
                if(props.mapInteractions.disableClick) {
                    return; // Ignore click events if interaction is disabled
                }
                // Handle click event here
                contextT.setSelectedGridcellID( curGridCellID.current);
                contextT.setDbRowID_of_selectedGridcellID(curGridCellRowID.current);
                if(!mapUIsettings.inCovidDataView) {
                    contextT.setCurFeatureValue(Number.isNaN(curGridCellFeature.current) ? "NA" : curGridCellFeature.current.toString());
                }

                if (!mapUIsettings.inCovidDataView && hoverCountry.current == "" && !curPropertyNames.current) {
                    // set the dummy feature with empty country name to allow
                    // selection of grid cells that are not in a country
                    // important for e.g. line chart component
                    // to show the history for a feature of one grid cell
                    const dummyFeature = {
                        type: "Feature",
                        properties: { name: "" },
                        geometry: {
                            type: "Polygon",
                            coordinates: [[
                                [-10.0, 10.0],
                                [-10.0, 20.0],
                                [0.0, 20.0],
                                [0.0, 10.0],
                                [-10.0, 10.0]
                            ]]
                        }
                    };
                    contextT.setMapSelectionObj(dummyFeature);
                }

                // Draw the selected grid cell (non-filled yellow rectangle)
               
            };
            const handleZoomStart = () => {
                isZoomingRef.current = true;
                curMouseEvent.current = "wheel";
                if (zoomDebounceRef.current) {
                    clearTimeout(zoomDebounceRef.current);
                    zoomDebounceRef.current = null;
                }
            };

            const scheduleZoomSettled = () => {
                if (zoomDebounceRef.current) {
                    clearTimeout(zoomDebounceRef.current);
                }
                zoomDebounceRef.current = setTimeout(() => {
                    zoomDebounceRef.current = null;
                    isZoomingRef.current = false;
                }, 150);
            };
            const handleZoomEnd = () => {
                handleMouseEvent();
                scheduleZoomSettled();
            };
            const handleMoveStart = () => {
                if (!isZoomingRef.current || !zoomDebounceRef.current) return;
                clearTimeout(zoomDebounceRef.current);
                zoomDebounceRef.current = null;
            };
            const handleMoveEnd = () => {
                handleMouseEvent();
                if (isZoomingRef.current) scheduleZoomSettled();
            };

            map.on("click", handleMouseClick);
            map.on("movestart", handleMoveStart);
            map.on("moveend", handleMoveEnd);
            map.on("zoomstart", handleZoomStart);
            map.on("zoomend", handleZoomEnd);
            map.on("mousemove", handleMouseMove);

            // Cleanup function to remove event listeners when component unmounts
            return () => {
                if (zoomDebounceRef.current) {
                    clearTimeout(zoomDebounceRef.current);
                }
                map.off("zoomstart", handleZoomStart);
                map.off("zoomend", handleZoomEnd);
                map.off("movestart", handleMoveStart);
                map.off("moveend", handleMoveEnd);
                map.off("mousemove", handleMouseMove);
                map.off("click", handleMouseClick);
            };
        }
    }, [map] );
    return null;
}

// This effect handles the wheel event to close settings when zooming
useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    const handleWheel = () => {
        setIsSettingsOpen((prev) => prev ? false : prev);
        curMouseEvent.current = "wheel";
    };
    container.addEventListener("wheel", handleWheel);

    return () => {
        container.removeEventListener("wheel", handleWheel);
    };
}, [map]);

    const removeAllTooltips = useCallback(() => {
        removeReusedTooltip(map, L, toolTipRef);
        // Also remove the cursor marker when tooltips are cleared (e.g. mouse leave)
        if (cursorMarkerRef.current && map && map.hasLayer(cursorMarkerRef.current)) {
            map.removeLayer(cursorMarkerRef.current);
        }
    }, [map, L]);

    // ─── Shared hook: hide tooltip when cursor leaves the map container ───
    const handleTooltipMouseLeave = useCallback(() => {
        removeGridCellHighlight(hoverGridCellLayerRef);
        // Clear the shared tooltip state and notify linked maps once.
        contextT.mouseEvent.current.event = undefined;
        contextT.mouseEvent.current.type = 'mouseout';
        contextT.mouseEvent.current.position = [0, 0];
        contextT.notifyMouseEvent();
    }, [contextT.mouseEvent, contextT.notifyMouseEvent, removeGridCellHighlight]);
    useTooltipCleanup({ map, L, toolTipRef, onMouseLeave: handleTooltipMouseLeave });

    // Synchronize linked-map tooltips only when a source map publishes a new
    // mouse event. The previous implementation kept one requestAnimationFrame
    // loop per map alive forever and compared incompatible values (LatLng vs.
    // tuple), causing the same event to be processed up to 60 times per second.
    useEffect(() => {
        if (!map) return;

        const handleSharedMouseEvent = () => {
            const mouseData = contextT.mouseEvent.current;
            const sharedPosition = mouseData.position;
            const localPosition = curMapMouseEvents.current.position;
            const positionChanged = Boolean(sharedPosition) && (
                !localPosition ||
                sharedPosition![0] !== localPosition[0] ||
                sharedPosition![1] !== localPosition[1]
            );
            const typeChanged = mouseData.type !== curMapMouseEvents.current.type;

            if (!positionChanged && !typeChanged) return;

            curMapMouseEvents.current.type = mouseData.type;
            curMapMouseEvents.current.position = sharedPosition
                ? [sharedPosition[0], sharedPosition[1]]
                : undefined;

            if (mouseData.type === 'mouseout') {
                removeAllTooltips();
                removeGridCellHighlight(hoverGridCellLayerRef);
                return;
            }
            if (mouseData.event) {
                if (!(mouseData.event.originalEvent as MouseEvent)?.buttons) {
                    HandleMouseMoveX(mouseData.event, map, gridData);
                }
            }
        };

        return contextT.subscribeMouseEvent(handleSharedMouseEvent);
    }, [HandleMouseMoveX, contextT.mouseEvent, contextT.subscribeMouseEvent, gridData, map, removeAllTooltips, removeGridCellHighlight]);

/**
 * Draws a non-filled yellow-stroke Leaflet rectangle highlighting the
 * currently selected grid cell.
 *
 * @remarks
 * Called both from inside `HandleMouseMoveX` (to survive cursor
 * movements) and at the component's top-level render (to survive
 * zoom / pan reprojections).
 *
 * @param GridCellID - Index into the `gridData` Map. A value of `-1`
 *                     clears any existing highlight.
 */
function DrawSelectedGridCell(GridCellID: number) {
    if (!map) return;
    if (GridCellID === -1) {
        removeGridCellHighlight(selectedGridCellLayerRef);
        return;
    }

    // Find the selected grid cell's coordinates.
    let north: number;
    let south: number;
    let west: number;
    let east: number;

    if (useBinaryGrid) {
        const binaryCell = binaryGrid.packedGrid?.getCellAt(GridCellID);
        if (!binaryCell) {
            removeGridCellHighlight(selectedGridCellLayerRef);
            return;
        }
        ({ north, south, west, east } = binaryCell);
    } else {
        const selectedGridData = gridData.get(GridCellID);
        if (!selectedGridData || !(selectedGridData.corners || selectedGridData.bounds || selectedGridData.topLeft || selectedGridData.geometry)) {
            removeGridCellHighlight(selectedGridCellLayerRef);
            return;
        }

        if (selectedGridData.corners) {
            const corners = selectedGridData.corners;
            north = Math.max(corners[0], corners[2], corners[4], corners[6]);
            south = Math.min(corners[0], corners[2], corners[4], corners[6]);
            west = Math.min(corners[1], corners[3], corners[5], corners[7]);
            east = Math.max(corners[1], corners[3], corners[5], corners[7]);
        } else if (selectedGridData.bounds) {
            [north, south, west, east] = selectedGridData.bounds;
        } else if (selectedGridData.topLeft) {
            [north, west] = selectedGridData.topLeft;
            south = north - gridcellSizeLatLng.current.lat;
            east = west + gridcellSizeLatLng.current.lng;
        } else {
            const geometry = selectedGridData.geometry!;
            const selectedLatitudes = geometry.map(([lat]) => lat);
            const selectedLongitudes = geometry.map(([, lng]) => lng);
            north = Math.max(...selectedLatitudes);
            south = Math.min(...selectedLatitudes);
            west = Math.min(...selectedLongitudes);
            east = Math.max(...selectedLongitudes);
        }
    }

    const selectedCenterLongitude = (west + east) * 0.5;
    const longitudeWorldOffset = 360 * Math.round(
        (map.getCenter().lng - selectedCenterLongitude) / 360,
    );
    west += longitudeWorldOffset;
    east += longitudeWorldOffset;

    showGridCellHighlight(
        selectedGridCellLayerRef,
        [[south, west], [north, east]],
        {
            color: "yellow",
            weight: 3,
            fill: false,
        },
    );
}


// ─── Hook invocations (nested functions still called as hooks, shared ones replaced above) ───
MapMouseEvents();
MapDrawLayer_SequenceMetadata(countryCounts);


/** Handles the longitude range-slider `onChange`, forwarding the new value to {@link updateCoordinates}. */
const handleInputChange1 = (event: React.ChangeEvent<HTMLInputElement>) => {
    updateCoordinates(latitude, Number(event.target.value), zoom);
    curMouseEvent.current = "slider";
};
/** Handles the latitude range-slider `onChange`, forwarding the new value to {@link updateCoordinates}. */
const handleInputChange2 = (event: React.ChangeEvent<HTMLInputElement>) => {
    updateCoordinates( Number(event.target.value), longitude, zoom);
    curMouseEvent.current = "slider";
};

/** Handles the zoom range-slider `onChange`, forwarding the new value to {@link updateCoordinates}. */
const handleInputChangeZoom = (event: React.ChangeEvent<HTMLInputElement>) => {
    updateCoordinates(latitude, longitude, Number(event.target.value));
    curMouseEvent.current = "slider";
};

    /**
     * Handles the layer-opacity slider `onChange`. Clamps the value to
     * `[0, 1]` and propagates to both local state and `InterfaceContext`.
     */
    const handleLayerOpacityChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = Math.max(0, Math.min(1, Number(event.target.value)));
    curMouseEvent.current = "opacity";
    setLayerOpacity(value);
    contextT.setCurLayerOpacity(value);
};

const [minVal, maxVal] = useMemo(() => {
    if (mapUIsettings.inCovidDataView) {
        if (!presData || presData.length === 0) {
            return [0, 0];
        }
        return getMinMaxFeature(
            presData.map(d => ({
                feature: Number(d.feature)
            }))
        );
    } else {
        if (isLoading_MosquitoData || activeGridHasError || activeGridCellCount === 0) {
            return [0, 0];
        }
        return activeGridFeatureRange;
    }
}, [isLoading_MosquitoData, activeGridHasError, activeGridCellCount, activeGridFeatureRange, presData, mapUIsettings.inCovidDataView]);

const isColorMapLegendReady = mapUIsettings.inCovidDataView
    ? (!isLoadingCOVIDData && !isLoadingPresenceData && presData.length > 0)
    : (props.mapDataSets.isGridData !== false && !isLoading_MosquitoData && !activeGridHasError);


const radiusScale = useMemo(() => {
    return d3.scaleSqrt()
        .domain([minVal, maxVal])
        .range([1, 5]);
}, [minVal, maxVal]);

const colorMap = useMemo(() => {
    const c = d3.scaleSequential(availableColorMaps[curColorMapType as keyof typeof availableColorMaps]);
    
    let minG = alignFeature_to_Metadata(minVal, selectedFeature, metaData).value;
    let maxG = alignFeature_to_Metadata(maxVal, selectedFeature, metaData).value;
    [minG, maxG] = getGoodReadableRange(minG, maxG);

    c.domain([minG, maxG]);
    if (curColorMapType === "interpolateRdBu") {
        const u = alignFeature_to_Metadata(minVal, selectedFeature, metaData).unit;
        if ((minG < 0 && maxG > 0) || u === "K" || u === "°C") {
            const m = Math.max(Math.abs(minG), Math.abs(maxG));
            minG = -m;
            maxG = m;
        }
        c.domain([maxG, minG]);
    }
    
    return (v: number) => {
        const aligned = alignFeature_to_Metadata(v, selectedFeature, metaData).value;
        return c(aligned);
    };
}, [curColorMapType, minVal, maxVal, selectedFeature, metaData]);




// ─── Deck.gl (WebGL2 + Canvas 2D Fallback) Grid, Basemap & Ocean Mask Layer ─
// Renders country polygons, borders, land ocean masking, spatial grid cells, and point/label overlays on a single overlay canvas.
const deckPolygonStyles = useMemo(() => ({
    backgroundColor: props.mapStyles?.backgroundColor ?? "#ffffff",
    baseFillColor: props.mapStyles?.fillColor ?? "#ffffff",
    baseFillOpacity: props.mapStyles?.fillOpacity ?? 1,
    baseStrokeColor: props.mapStyles?.strokeColor ?? "#000000",
    strokeWidth: props.mapStyles?.strokeWidth ?? strokeWidth,
    hoverStrokeWidth: (props.mapStyles?.strokeWidth ?? strokeWidth) + 3,
    activeStrokeWidth: (props.mapStyles?.strokeWidth ?? strokeWidth) + 3,
    hoverStrokeColor: "rgb(24, 245, 216)",
    activeStrokeColor: "rgb(234, 255, 0)",
}), [
    props.mapStyles?.backgroundColor,
    props.mapStyles?.fillColor,
    props.mapStyles?.fillOpacity,
    props.mapStyles?.strokeColor,
    props.mapStyles?.strokeWidth,
    strokeWidth,
]);

const deckPointsData = useMemo<MapPointDatum[]>(() => {
    const points: MapPointDatum[] = [];

    const isCovidView = mapUIsettings.inCovidDataView;
    const showPresencePoints = isPresData && (isCovidView || Boolean(props.mapDataSets.isPresenceData));

    if (showPresencePoints) {
        const covidOuterBase = 5;
        const mosquitoFillColor = isCovidView
            ? null
            : parseColorToRGBA(
                getPresenceDataColor(curColorMapType, props.mapUIsettings.presenceDataColor),
                [0, 0, 0, 255],
                0.65,
            );
        for (const d of sortedPresDataMemo) {
            if (!d.geometry) continue;
            if (isCovidView && !(zoom > zoomBreakpoint || (d.country_name && Number(d.feature) === maxFeaturePerCountryMemo[d.country_name]))) {
                continue;
            }
            const [lat, lng] = !isCovidView && d.latLng ? d.latLng : d.geometry;
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
            const numericFeature = Number(d.feature);
            points.push({
                lat,
                lng,
                radiusPx: isCovidView ? radiusScale(numericFeature) * covidOuterBase : 4,
                fillColor: isCovidView
                    ? parseColorToRGBA(colorMap(numericFeature), [0, 0, 0, 0], layerOpacity)
                    : mosquitoFillColor!,
                strokeColor: [0, 0, 0, 180],
                strokeWidth: 1,
                interactive: isCovidView,
                ...(isCovidView ? { payload: d } : {}),
            });
        }
    }

    if (props.mapDataSets.isCityNames && !isLoadingCapitals && capitalsData?.features?.length) {
        for (const feature of capitalsData.features) {
            const coords = (feature.geometry as GEOjson.Point)?.coordinates;
            if (!Array.isArray(coords) || coords.length < 2) continue;
            const [lng, lat] = coords;
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
            points.push({
                lat,
                lng,
                radiusPx: 3,
                fillColor: [0, 0, 0, 255],
                interactive: false,
            });
        }
    }

    return points;
}, [
    mapUIsettings.inCovidDataView,
    props.mapDataSets.isPresenceData,
    props.mapDataSets.isCityNames,
    props.mapUIsettings.presenceDataColor,
    isPresData,
    sortedPresDataMemo,
    maxFeaturePerCountryMemo,
    zoom,
    radiusScale,
    colorMap,
    layerOpacity,
    curColorMapType,
    isLoadingCapitals,
    capitalsData,
]);

const deckLabelsData = useMemo<MapLabelDatum[]>(() => {
    if (!props.mapDataSets.isCityNames || isLoadingCapitals || !isCapitalLabel || !capitalsData?.features?.length) {
        return [];
    }
    const labels: MapLabelDatum[] = [];
    for (const feature of capitalsData.features) {
        const coords = (feature.geometry as GEOjson.Point)?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const [lng, lat] = coords;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const capitalName = feature.properties.title[locale] || feature.properties.title.en || "";
        if (!capitalName) continue;
        labels.push({ lat, lng, text: capitalName });
    }
    return labels;
}, [props.mapDataSets.isCityNames, isLoadingCapitals, isCapitalLabel, capitalsData, locale]);

const handleDeckPointClick = useCallback((point: MapPointDatum) => {
    if (props.mapInteractions.disableClick || !map || !L) return;
    const d = point.payload as typeof sortedPresDataMemo[number] | undefined;
    if (!d?.geometry) return;

    const latlng = L.latLng(+d.geometry[0], +d.geometry[1]);
    const curFeatKey = selectedFeature || contextT.curFeature || props.mapUIsettings.defaultFeatureName;
    const featMeta = metaData && curFeatKey ? metaData[curFeatKey as keyof typeof metaData] : undefined;
    const featLabel = featMeta?.description ? featMeta.description : curFeatKey;
    const featDimension = featMeta?.dimension ? ` [${featMeta.dimension}]` : '';

    const rawCountry = d.country_name != null ? d.country_name : contextT.mouseEvent.current.country;
    const localizedCountry = getLocalizedCountryName(rawCountry, locale);

    const rawSubregion = d.subregion_name;
    const hasSubregion = rawSubregion && rawSubregion !== 'NULL' && rawSubregion !== '';
    const localizedSubregion = hasSubregion ? getLocalizedSubregionName(rawSubregion, locale) : '';

    const numFormatted = new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-US').format(Number(d.feature));
    const dateFormatStr = locale === 'de' ? 'dd.MM.yyyy' : 'MM/dd/yyyy';
    const dateFromStr = dateRange?.from ? format(dateRange.from, dateFormatStr) : undefined;
    const dateToStr = dateRange?.to ? format(dateRange.to, dateFormatStr) : undefined;
    const toWord = locale === 'de' ? 'bis' : 'to';

    const formattedDateRange = dateFromStr
        ? (dateToStr
            ? `<div class="inline-block text-right font-medium leading-tight"><span>${dateFromStr}</span><div class="text-[10px] text-indigo-300 font-normal italic my-0.5 text-center">${toWord}</div><span>${dateToStr}</span></div>`
            : dateFromStr)
        : 'N/A';

    const content = renderStandardTooltipHTML({
        value: numFormatted,
        unit: featDimension,
        description: featLabel,
        rows: [
            { label: String(t.rich('covid19_world_data.country', {...t_richConfig})), value: localizedCountry },
            ...(hasSubregion ? [{ label: String(t.rich('covid19_world_data.subregion', {...t_richConfig})), value: localizedSubregion }] : []),
            { label: String(t.rich('covid19_world_data.time_range', {...t_richConfig})), value: formattedDateRange },
        ],
        chartId: "toolTipPresence_" + props.chartName,
    });

    setTimeout(() => {
        if (!L || !map?.getContainer?.()) return;
        const tooltip = L.popup({ className: 'custom-popup' });
        tooltip
            .setLatLng(latlng)
            .setContent(content)
            .openOn(map);
        setTimeout(() => {
            if (map?.hasLayer?.(tooltip)) {
                map.removeLayer(tooltip);
            }
        }, 10000);
    }, 0);
}, [
    props.mapInteractions.disableClick,
    props.mapUIsettings.defaultFeatureName,
    props.chartName,
    map,
    L,
    selectedFeature,
    contextT,
    metaData,
    locale,
    dateRange,
    getLocalizedCountryName,
    t,
]);

useDeckGridLayer({
    map,
    L,
    isLoading: isLoading_MosquitoData,
    hasError: activeGridHasError,
    gridData,
    gridBuffers: useBinaryGrid ? (binaryGrid.packedGrid?.buffers ?? null) : null,
    cellSize: activeGridCellSize,
    dimensions,
    colorMap,
    layerOpacity,
    isProjection_equirectangular: props.isProjection_equirectangular,
    mapData: mapData?.features?.length ? mapData : null,
    useOceanMask: true,
    selectedCountryName:
        contextT.mapSelectionObj?.properties?.name ||
        contextT.mapSelectionObj?.properties?.NAME ||
        curPropertyNames.current ||
        "",
    polygonStyles: deckPolygonStyles,
    pointsData: deckPointsData,
    labelsData: deckLabelsData,
    onSelectCountry: (countryCode, feature) => {
        const cName = (feature as any)?.properties?.name || (feature as any)?.properties?.NAME || countryCode;
        hoverCountry.current = cName;
        curPropertyNames.current = cName;
        selectCountry(countryCode, feature as any);
    },
    onClickBackground: mapUIsettings.inCovidDataView ? () => {
        if (!selectedCountry && !contextT.selectedCountry && !curPropertyNames.current) return;
        hoverCountry.current = "";
        curPropertyNames.current = "";
        contextT.setMapSelectionObj(null);
        handleResetToAllCountriesRef.current();
    } : undefined,
    onClickPoint: mapUIsettings.inCovidDataView ? handleDeckPointClick : undefined,
    onHoverCountry: (translated) => {
        hoverCountry.current = translated;
        contextT.mouseEvent.current.country = translated;
    },
    onHoverLeave: () => {
        hoverCountry.current = "";
        removeAllTooltips();
        contextT.mouseEvent.current.country = "NA";
    },
    locale,
    disableClick: props.mapInteractions.disableClick,
    debug: false,
});


/**
 * Hook-function that renders per-country D3 donut / pie charts for
 * sequence-metadata distributions (e.g. Dengue serotype DENV-1–4).
 *
 * @remarks
 * Creates a dedicated Leaflet SVG renderer (`piesPane`) at z-index 650
 * and positions each donut at the computed country centroid. Donut size
 * is driven by a `d3.scaleSqrt` based on sample counts; slice colours
 * are drawn from the `DonutColors` palette.
 *
 * On hover, individual slices enlarge with a D3 tween animation and a
 * React-rendered `<DonutTooltip>` is mounted into `SVG_tooltip_ref`.
 *
 * @param countryCounts - Object keyed by country name, each value
 *                        containing `count`, `center`, `counts[]`, and `labels[]`.
 */
function MapDrawLayer_SequenceMetadata(countryCounts: { [key: string]: any }) {

    useEffect(() => {
        if (!L || !map) return;
        // Don't render if data is loading or rendering is disabled or countryCounts is empty
        if (
            isLoading_sequenceMetadata ||
            isLoadingSequenceBreakdown ||
            !isSequenceMetaData ||
            !countryCounts ||
            Object.keys(countryCounts).length === 0
        ) {
            isDonutTooltipVisibleRef.current = false;
            root.current?.render(null);
            if (map && SVGLayer_ref.current) {
                if (map.hasLayer(SVGLayer_ref.current)) {
                    map.removeLayer(SVGLayer_ref.current);
                }
                SVGLayer_ref.current = null;
                SVG_ref.current = undefined;
                piesMerged.current = undefined;
            }
            return;
        }

        createPieCharts(countryCounts, pieSize);
        updatePieCharts();

        // cleanup function to remove the SVG layer when component unmounts or dependencies change
        return () => {
            isDonutTooltipVisibleRef.current = false;
            root.current?.render(null);
            if (map) {
                map.off("zoom move viewreset", updatePieCharts);
                if (SVGLayer_ref.current && map.hasLayer(SVGLayer_ref.current)) {
                    map.removeLayer(SVGLayer_ref.current);
                }
            }
            SVGLayer_ref.current = null;
            SVG_ref.current = undefined;
            piesMerged.current = undefined;
        };

    }, [countryCounts, isSequenceMetaData, pieSize, isLoading_sequenceMetadata, isLoadingSequenceBreakdown, map, L, removeAllTooltips, removeGridCellHighlight, contextT.mouseEvent, contextT.notifyMouseEvent]);

    /**
     * Re-projects and re-scales all existing donut-chart `<g>` groups
     * after a zoom or pan event, keeping them anchored to their country
     * centroids.
     *
     * @remarks
     * The base zoom level for scale calculation is `3.0`. Each donut's
     * outer `<g>` is translated to `latLngToLayerPoint` and the inner
     * `<g.pie-scale>` is uniformly scaled by `getZoomScale(zoom, 3.0)`.
     */
    function updatePieCharts() {
        if (!L || !map || isLoading_sequenceMetadata || !isSequenceMetaData) return;
        const z = 3.0;
        const s = map.getZoomScale( map.getZoom(), z); // scale factor relative to base zoom

        // position each pie and scale its inner group
        if (piesMerged.current) {
            piesMerged.current.each(function(d: any) {
                const p = map.latLngToLayerPoint([d.lat, d.lng]);
                const outer = d3.select(this);    // g.pie (translation)
                const inner = outer.select<SVGGElement>("g.pie-scale"); // g.pie-scale (scale)
                outer.attr("transform", `translate(${p.x},${p.y})`);
                inner.attr("transform", `scale(${s})`);
            });
        }
    }


    /**
     * Creates the D3 donut / pie charts from scratch inside a dedicated
     * Leaflet SVG pane (`piesPane`, z-index 650).
     *
     * Each country entry in `countryCounts` produces one `<g.pie>` group
     * positioned at the country centroid. Slice arcs are coloured from
     * the `DonutColors` palette. Hover interactions trigger a D3 arc-
     * tween enlargement and mount a `<DonutTooltip>` into `SVG_tooltip_ref`.
     *
     * @param countryCounts - Object keyed by country name, each value
     *                        containing `count`, `center`, `counts[]`,
     *                        and `labels[]`.
     * @param pieSize       - Base diameter (px) before zoom-dependent scaling.
     */
    function createPieCharts(countryCounts: { [key: string]: any }, pieSize: number) {
            if (!L || !map) return;
            if (!countryCounts || Object.keys(countryCounts).length === 0) return;

            // Remove existing SVG layer if present to avoid duplicate layers
            if (SVGLayer_ref.current && map.hasLayer(SVGLayer_ref.current)) {
                map.removeLayer(SVGLayer_ref.current);
            }
            SVGLayer_ref.current = null;
            SVG_ref.current = undefined;
            piesMerged.current = undefined;

            // 1) Ensure the Leaflet pane exists
            if (!map.getPane("piesPane")) {
                map.createPane("piesPane");
            }
            const piesPane = map.getPane("piesPane");
            if (piesPane) {
                piesPane.style.zIndex = "650"; // Ensure it is above the base pane
            }

            // 2) Create Leaflet SVG layer
            SVGLayer_ref.current = L.svg({ pane: 'piesPane' });
            SVGLayer_ref.current.addTo(map);
            SVG_ref.current = {
                renderer: SVGLayer_ref.current,
                baseZoom: map.getZoom(),
                handlersAttached: true,
            } as any;

            if (!piesPane) return;
            const rootSvg = d3.select(piesPane).select("svg");
            rootSvg.selectAll(`.pies-${props.chartName}`).remove();
            const piesG = rootSvg.append("g")
                .attr("class", `pies-${props.chartName}`)
                .style("pointer-events", "all")
                .style("overflow", "visible");

            // 3) Define sizeScale based on countryCounts
            const counts = Object.values(countryCounts).map((c: any) => c.count || 0);
            const maxCount = d3.max(counts) || 1;
            const sizeScale = d3.scaleSqrt()
                .domain([1, maxCount])
                .range([pieSize * 0.5, pieSize * 1.5]);

            const pieGen      = d3.pie<number>();

            // prepare data
            let isInvalid = false;
            const dataArr = Object.entries(countryCounts)
                .map(([id, c]: [string, any]) => {
                    // Ensure c.center exists and has lat/lng, and counts is always an array
                    const lat = c.center?.lat ?? 0;
                    const lng = c.center?.lng ?? 0;
                    // If counts is not an array, wrap count in an array
                    const values = Array.isArray(c.counts) ? c.counts : [c.count ?? null];
                    const labels = Array.isArray(c.labels) ? c.labels : [c.label ?? ""];
                    if(values == null || labels == "") {
                        isInvalid = true;
                    }
                    if (c.count > 0) {
                        return {
                            id,
                            lat,
                            lng,
                            values,
                            labels,
                        };
                    }
                    return undefined;
                })
                .filter((d) => d !== undefined);
            if(isInvalid) {
                // Handle invalid data case
                console.error("Invalid data found");
                return;
            }

            // 4) JOIN (bind data)
            const pies = piesG.selectAll<SVGGElement, any>("g.pie")
                .data(dataArr, d => d.id);

            const piesEnter = pies.enter()
                .append("g")
                .attr("class", "pie"); // parent group for translation only

            // inner group for scale so translation isn't scaled
            const piesInner = piesEnter.append("g").attr("class", "pie-scale");
            const enlargeBy = 4; // pixels to grow outward

            // draw slices once at base size
            piesInner.each(function(d) {
                const g = d3.select(this);
                const pieData = pieGen(d.values); // pie data for this country

                const countryCount = countryCounts[d.id]?.count || 1;
                const basePieSize = sizeScale(countryCount);
                const thickness = Math.ceil(basePieSize / 3.333);

                const arcGen = d3.arc<d3.PieArcDatum<number>>()
                    .innerRadius(basePieSize / 2 - thickness)
                    .outerRadius(basePieSize / 2);

                // Initial arc generator with zero angle (for animation start)
                const arcGenZero = d3.arc<d3.PieArcDatum<number>>()
                    .innerRadius(basePieSize / 2 - thickness)
                    .outerRadius(basePieSize / 2)
                    .startAngle((a: any) => a.startAngle)
                    .endAngle((a: any) => a.startAngle)

                // Create background circle under the donut chart
                g.append("circle")
                    .attr("cx", 0)
                    .attr("cy", 0)
                    .attr("r", basePieSize / 2 )
                    .attr("fill", "none")
                    .attr("stroke", "white")
                    .attr("stroke-width", thickness/2 + 0.5)
                    .style("pointer-events", "none");
                 g.append("circle")
                    .attr("cx", 0)
                    .attr("cy", 0)
                    .attr("r", basePieSize / 2 - thickness)
                    .attr("fill", "none")
                    .attr("stroke", "white")
                    .attr("stroke-width", thickness/2 )
                    .style("pointer-events", "none");

                // Create paths with initial collapsed state
                const paths = g.selectAll("path")
                    .data(pieData)
                    .enter()
                    .append("path")
                    .attr("d", arcGenZero as any)
                    .attr("labelID", (_: d3.PieArcDatum<number>, i) => i.toString())
                    .attr("fill", (_: d3.PieArcDatum<number>, i) =>
                        DonutColors[d.labels[i]] || categoricalColors[i % categoricalColors.length] || "#808080"
                    )
                    .attr("label", (_: d3.PieArcDatum<number>,i) => d.labels[i])
                    .attr("stroke-opacity", 0.0)
                    .attr("stroke", "black")
                    .attr("stroke-width", 0.5)
                    .style("pointer-events", "all")
                    .style("cursor", "pointer")
                    .on("click", function(event) {
                        event.stopPropagation();
                    })
                    .on("mousemove", function(event) {
                        event.stopPropagation();
                    })
                    .on("mouseover", function(event, arcData) {
                       event.stopPropagation();
                         isDonutTooltipVisibleRef.current = true;
                         removeAllTooltips();
                         removeGridCellHighlight(hoverGridCellLayerRef);
                         contextT.mouseEvent.current.type = 'mouseout';
                         contextT.mouseEvent.current.event = undefined;
                         contextT.mouseEvent.current.position = [0, 0];
                         contextT.notifyMouseEvent();
                         // Show the donut tooltip after clearing grid hover state.
                        const renderLabel = d3.select(this).attr("label");
                        const renderColor = d3.select(this).attr("fill");
                          

                        if (root.current && map) {
                            root.current.render(
                                <DonutTooltip
                                    map={map}
                                    mapData={mapData}
                                    arcData={arcData}
                                    d={d}
                                    renderColor={renderColor}
                                    countryCounts={countryCounts}
                                    locale={locale}
                                    basePieSize={basePieSize}
                                    thickness={thickness}
                                    HexHighlightCol={"#ffffff"}
                                    label={renderLabel}
                                    t={t}
                                    selection={cur_Sorgansim}
                                    isVisible={true}
                                    />
                            );
                        }
                        const select = d3.select(this);
                        

                        // Elongate: transition outerRadius from normal to enlarged
                        select.transition()
                            .duration(200)
                            .attrTween("d", function() {
                                const outerInterp = d3.interpolate(basePieSize / 2, basePieSize / 2 + enlargeBy);
                                return function(t) {
                                    const expandedArc = d3.arc<d3.PieArcDatum<number>>()
                                        .innerRadius(basePieSize / 2 - thickness)
                                        .outerRadius(outerInterp(t));
                                    return expandedArc(arcData as any) || "";
                                };
                            })
                          .attr("stroke", "black")
                    .attr("stroke-width", 0.5)
                            .attr("stroke-opacity", 1.0);
                        select.raise(); // bring to front
                    })
                    .on("mouseout", function(_event, arcData) {
                        isDonutTooltipVisibleRef.current = false;
                        root.current?.render(null);
                        const select = d3.select(this);
                        // Shrink back: transition outerRadius from enlarged to normal
                        select.transition()
                            .duration(300)
                            .attrTween("d", function() {
                                const outerInterp = d3.interpolate(basePieSize / 2 + enlargeBy, basePieSize / 2);
                                return function(t) {
                                    const shrinkArc = d3.arc<d3.PieArcDatum<number>>()
                                        .innerRadius(basePieSize / 2 - thickness)
                                        .outerRadius(outerInterp(t));
                                    return shrinkArc(arcData as any) || "";
                                };
                            })
                            .attr("stroke", "black")
                            .attr("stroke-width", 0.5)
                            .attr("stroke-opacity", 1.0);
                    });

                    let bgColor = d3.color(sequenceMedatdata_colorMap ? sequenceMedatdata_colorMap(countryCounts[d.id]?.count) : "#0d3eec");
                    let textColor = getContrastTextColorForBgColor(bgColor);
                    // add colored background for text
                    const textSize = thickness
                    g.append("text")
                        .attr("x", 0)
                        .attr("y", -((basePieSize/2)+textSize))
                        .attr("opacity", 0.0)
                        .attr("text-anchor", "middle")
                        .attr("dominant-baseline", "middle")
                        .attr("font-size", textSize+"px")
                        .attr("fill",  bgColor ? bgColor.toString() : "white")
                        .text("■■■")
                        .attr("paint-order", "stroke") // Ensures stroke is painted below fill
                        .attr("stroke", bgColor ? bgColor.toString() : "white")
                        .attr("stroke-width", textSize-2)
                         .transition()
                            .duration(2000)
                            .attr("opacity", 1.0)
                            .attr("font-size", textSize+"px")
                    // add the text (counts)
                    g.append("text")
                        .attr("x", 0)
                        .attr("y", -((basePieSize/2)+textSize-1))
                        .attr("opacity", 0.0)
                        .attr("text-anchor", "middle")
                        .attr("dominant-baseline", "middle")
                        .attr("font-size", "0px")
                        .attr("fill",textColor.rgb().toString())
                        .text(countryCounts[d.id]?.count || "0")
                        .transition()
                            .duration(2000)
                            .attr("opacity", 1.0)
                            .attr("font-size", textSize+"px")



                // Animate to full arc (spinner effect)
                // Animate each arc so that the startAngle and endAngle grows from curStartAngle to the curCumulative endAngle,
                setTimeout(() => {
                    paths.transition()
                        .duration(1500)
                        .delay((_, i) => i * 80)
                        .ease(d3.easeCubicOut)
                        .attr("stroke-opacity", 1.0)
                        .attrTween("d", function(a) {
                            // Animate both startAngle and endAngle from collapsed to full arc
                            const startInterpolator = d3.interpolate(a.startAngle, a.startAngle);
                            const endInterpolator = d3.interpolate(a.startAngle, a.endAngle);
                            return function(t) {
                                const currentArc = { ...a, startAngle: startInterpolator(t-0.0001), endAngle: endInterpolator(t-0.0001) };
                                return arcGen(currentArc as any) || "";
                            };
                        });
                }, 0);
            });

            piesMerged.current = piesEnter.merge(pies as any);

            // 5) Attach handlers (recalculate on zoom/pan)
            map.off("zoom move viewreset", updatePieCharts);
            map.on("zoom move viewreset", updatePieCharts);
        }

    return null;
}



/* eslint-disable react-hooks/set-state-in-effect -- Loaded dataset metadata initializes the controlled feature selection. */
useEffect(() => {
    // Initialize the selected feature when column names are available.
    if (selectedFeature !== "" || isLoading_MosquitoData) return;

    const headerCols = useBinaryGrid ? binaryGrid.header : mosquitoData?.header;
    const hasError = useBinaryGrid ? binaryGrid.error !== null : mosquitoData?.error != null;
    if (!hasError && headerCols && headerCols.length > 0) {
        let index = Math.ceil(headerCols.length / 2)-1;
        const compactFeatureName = useBinaryGrid
            ? binaryGrid.featureName
            : undefined;
        const tempSelectedFeature = props.mapUIsettings.defaultFeatureName || compactFeatureName || headerCols[index];
        contextT.setCurFeature(tempSelectedFeature);
        setSelectedFeature(tempSelectedFeature);
        const curMonthNumber = tempSelectedFeature.split("_").length > 1 && !tempSelectedFeature.includes("prob") ? parseInt(tempSelectedFeature.split("_")[1]) : -1;
        if( curMonthNumber !== -1){contextT.setCurMonth(curMonthNumber);}
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mosquitoData, binaryGrid.header, binaryGrid.featureName, binaryGrid.error, isLoading_MosquitoData])
/* eslint-enable react-hooks/set-state-in-effect */

    const roundTo = 1;
    const  rounder = Math.pow(10, roundTo);



    


    const colWidth = 285; // Set the desired column width here in pixels

   // the page
    return (
        <>
  
       
<div className="@container/map relative size-full min-h-0 min-w-0" >
    {mapUIsettings.isSettingsToggleVisible !== false && (
      <CardHeaderAction>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t(isSettingsOpenFixed ? 'hideMapControls' : 'showMapControls')}
          title={t(isSettingsOpenFixed ? 'hideMapControls' : 'showMapControls')}
          onClick={() => {
            setIsSettingsOpen(true);
            setIsSettingsOpenFixed((open) => !open);
          }}
          className="h-8 w-8 text-white hover:text-slate-900 focus-visible:ring-white"
        >
          <Settings className="h-5 w-5" aria-hidden="true" />
        </Button>
      </CardHeaderAction>
    )}
    <PrintDataLoadingErrors listOfErrors={collectDataLoadingErrors.current}/>
    <SizeHook element={element} sizeRef={sizeRef} setSize={setSizes}/>

      <div
        className={`absolute inset-x-1 top-1 max-h-[calc(100%-0.5rem)] overflow-y-auto overscroll-contain grid gap-2 z-30 pointer-events-none ${
            props.mapUIsettings.isSettingsBlendAnimation
                ? (isSettingsOpen
                    ? "transition-all delay-1000 duration-1000 opacity-100 scale-100 z-30"
                    : "transition-all duration-500 opacity-0 scale-100")
                : ""
        }`}
        style={{
            gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, 240px), min(100%, ${colWidth}px)))`,
        }}
    >
    {(props.mapUIsettings.isSettingsBlendAnimation ? (isSettingsOpen && isSettingsOpenFixed) : isSettingsOpenFixed) && (
        <>
            <NavigationSlidersOverlay
                showLatitudeSlider={mapUIsettings.isLatitudeSlider}
                showLongitudeSlider={mapUIsettings.isLongitudeSlider}
                showZoomSlider={mapUIsettings.isZoomSlider}
                latitude={latitude}
                longitude={longitude}
                zoom={zoom}
                rounder={rounder}
                onLatitudeChange={handleInputChange2}
                onLongitudeChange={handleInputChange1}
                onZoomChange={handleInputChangeZoom}
            />

            {mapUIsettings.isDatasetSelectionDropdown && (
                <DatasetSelectionOverlay
                    datasets={listOfDataSets}
                    selectedDatasetKey={selectedDatasetKey}
                    currentDatasetName={curDatasetname.current}
                    includeFilter={props.mapUIsettings.filterStringForAvailableDatasetInclude}
                    excludeFilter={props.mapUIsettings.filterStringForAvailableDatasetExclude}
                    infoMdx={MDX.DataSet}
                    onSelectDataset={(value) => {
                        const dataset = listOfDataSets[value];
                        curDatasetname.current = dataset;
                        setSelectedDatasetKey(value);
                        const url = buildMapDatasetURL({
                            relationName: dataset,
                            feature: mapUIsettings.defaultFeatureName,
                            filterBy: mapUIsettings.inCovidDataView && selectedCountry ? COVID_COUNTRY_FILTER_COLUMN : undefined,
                            filterValue: mapUIsettings.inCovidDataView && selectedCountry ? selectedCountry : undefined,
                            aggregation_level: mapUIsettings.inCovidDataView ? (isCountryLevelData ? 0 : isSubregionLevelData ? 1 : undefined) : undefined,
                            startDate: mapUIsettings.inCovidDataView && (dateRange && dateRange.from && dateRange.to) ? format(dateRange.from, "yyyy-MM-dd") : undefined,
                            endDate: mapUIsettings.inCovidDataView && (dateRange && dateRange.from && dateRange.to) ? format(dateRange.to, "yyyy-MM-dd") : undefined,
                            ...covidQueryOptions,
                        }, useCompactGridResponse);

                        setSelectedDataset(url);
                        contextT.setCurDatasetURL(url);

                        contextT.setCurFeature("");
                        setSelectedFeature("");

                        // Extract month from monthly-split table names (e.g. t_2024_monthly_mean_7_...)
                        const monthlyMatch = dataset.match(/^t_\d+_monthly_mean_(\d+)_/);
                        if (monthlyMatch) {
                            contextT.setCurMonth(parseInt(monthlyMatch[1]));
                        }

                        // ── Smart Cross-Dataset Filter Sync ──────────────────────────
                        // When a habitat-suitability dataset is selected, parse species
                        // and year from the table name and propagate them as initial
                        // filter values to the Presence Data and Dengue Serotype
                        // dropdowns. This is a one-shot sync — the user retains full
                        // freedom to override the other dropdowns afterwards.
                        const habitatMeta = parseHabitatDatasetMeta(dataset);

                        if (habitatMeta.species) {
                            setCurSpecies(habitatMeta.species);
                        }
                        if (habitatMeta.year) {
                            setCurYear(habitatMeta.year);
                            setCur_SYear(habitatMeta.year);
                            contextT.setCurSyear(habitatMeta.year);
                        }

                        if (habitatMeta.species || habitatMeta.year) {
                            const syncedSpecies = habitatMeta.species || curSpecies;
                            const syncedYear = habitatMeta.year || curYear;
                            const presUrl = apiRoutes.fetchDbData({
                                relationName: contextT.curPresenceDatasetName,
                                feature: "pointtype",
                                filterBy: "'pointtype','species','year'",
                                filterValue: `'point, exact location','${syncedSpecies}','${syncedYear}'`,
                            });
                            setTimeout(() => {
                                setPresenceDataURL(presUrl);
                                contextT.setCurPresenceDatasetURL(presUrl);
                            }, 200);

                            const serotypeUrl = apiRoutes.fetchDbData({
                                relationName: contextT.curDonutChartDatasetName,
                                feature: geoAssignmentColumn,
                                task: "getCount",
                                filterBy: `'${sequenceColumnForDonut}','date'`,
                                filterValue: `'${cur_Sorgansim}','${habitatMeta.year}'`,
                            });
                            setTimeout(() => {
                                setSequenceMetaDataURL(serotypeUrl);
                                contextT.setCurDonutChartDataURL(serotypeUrl);
                            }, 250);
                        }

                        if (mapUIsettings.inCovidDataView) {
                            contextT.setCurPresenceDatasetURL(url);
                            contextT.setIsPresenceData(true);
                            setIsPresData(true);
                            setPresenceDataURL(url);
                        }
                    }}
                />
            )}

            {mapUIsettings.isFeatureSelectionDropdown && (
                <FeatureSelectionOverlay
                    selectedFeature={selectedFeature}
                    colNames={colNames}
                    metaData={metaData}
                    featureFilter={props.mapUIsettings.filterStringForAvailableFeature}
                    infoMdx={MDX.DataFeature}
                    onSelectFeature={(value) => {
                        contextT.setCurFeature(value);
                        const url = buildMapDatasetURL({
                            relationName: curDatasetname.current,
                            feature: value,
                            filterBy: mapUIsettings.inCovidDataView && selectedCountry ? COVID_COUNTRY_FILTER_COLUMN : undefined,
                            filterValue: mapUIsettings.inCovidDataView && selectedCountry ? selectedCountry : undefined,
                            startDate: mapUIsettings.inCovidDataView && (dateRange && dateRange.from && dateRange.to) ? format(dateRange.from, "yyyy-MM-dd") : undefined,
                            endDate: mapUIsettings.inCovidDataView && (dateRange && dateRange.from && dateRange.to) ? format(dateRange.to, "yyyy-MM-dd") : undefined,
                            aggregation_level: mapUIsettings.inCovidDataView ? (isCountryLevelData ? 0 : isSubregionLevelData ? 1 : undefined) : undefined,
                            ...covidQueryOptions,
                        }, useCompactGridResponse);

                        // get month from selection when feature includes a number after an underscore
                        const curMonthNumber = value.split("_").length > 1 && !value.includes("prob") ? parseInt(value.split("_")[1]) : -1;
                        if (curMonthNumber !== -1) {
                            contextT.setCurMonth(curMonthNumber);
                        }

                        setSelectedDataset(url);
                        contextT.setCurDatasetURL(url);

                        setSelectedFeature(value);
                        contextT.setCurFeature(value);

                        if (mapUIsettings.inCovidDataView) {
                            contextT.setCurPresenceDatasetURL(url);
                            contextT.setIsPresenceData(true);
                            setIsPresData(true);
                            setPresenceDataURL(url);
                        }
                    }}
                />
            )}

            {mapUIsettings.isColorMapSelectionDropdown && (
                <ColorMapSelectionOverlay
                    colorMapType={curColorMapType}
                    layerOpacity={layerOpacity}
                    infoMdx={MDX.ColorMap}
                    onColorMapChange={(value) => {
                        setColorMapType(value);
                        contextT.setCurColorMap(value);
                    }}
                    onOpacityChange={handleLayerOpacityChange}
                />
            )}

            {mapUIsettings.isPresenceData && (
                <PresenceDataOverlay
                    checked={isPresData}
                    species={curSpecies}
                    year={curYear}
                    speciesOptions={P_species?.response}
                    yearOptions={P_years?.response}
                    colorMapType={curColorMapType}
                    presenceDataColor={props.mapUIsettings.presenceDataColor}
                    infoMdx={MDX.MosquitoPresenceData}
                    onToggle={(isChecked) => {
                        contextT.setIsPresenceData(isChecked);
                        setIsPresData(isChecked);
                    }}
                    onSpeciesChange={(value) => {
                        const url = apiRoutes.fetchDbData({
                            relationName: contextT.curPresenceDatasetName,
                            feature: "pointtype",
                            filterBy: "'pointtype','species','year'",
                            filterValue: "'point, exact location','" + value + "','" + curYear + "'",
                        });
                        setCurSpecies(value);
                        setTimeout(() => {
                            contextT.setCurPresenceDatasetURL(url);
                            setPresenceDataURL(url);
                        }, 200);
                    }}
                    onYearChange={(value) => {
                        const url = apiRoutes.fetchDbData({
                            relationName: contextT.curPresenceDatasetName,
                            feature: "pointtype",
                            filterBy: "'pointtype','species','year'",
                            filterValue: "'point, exact location','" + curSpecies + "','" + value + "'",
                        });
                        setCurYear(value);
                        setTimeout(() => {
                            contextT.setCurPresenceDatasetURL(url);
                            setPresenceDataURL(url);
                        }, 200);
                    }}
                />
            )}

            {mapUIsettings.isSequenceMetaData && (
                <SequenceMetaDataOverlay
                    checked={isSequenceMetaData}
                    pieSize={pieSize}
                    organism={cur_Sorgansim}
                    year={cur_SYear}
                    organismOptions={S_organism?.response}
                    yearOptions={S_years?.response}
                    donutColors={DonutColors}
                    colorScale={sequenceMedatdata_colorMap}
                    infoMdx={MDX.DengueSerotypeCounts}
                    onToggle={(checked) => {
                        contextT.setIsSequenceMetaData(checked);
                        setIsSequenceMetaData(checked);
                        const url = apiRoutes.fetchDbData({
                            relationName: contextT.curDonutChartDatasetName,
                            feature: geoAssignmentColumn,
                            task: "getCount",
                            filterBy: "'" + sequenceColumnForDonut + "','date'",
                            filterValue: "'" + cur_Sorgansim + "','" + cur_SYear + "'",
                        });
                        setSequenceMetaDataURL(url);
                        contextT.setCurDonutChartDataURL(url);
                    }}
                    onDecreasePieSize={() => {
                        setPieSize((prev) => Math.max(10, prev - 5));
                        contextT.setPieSize_sequenceMetaData((prev) => Math.max(10, prev - 5));
                    }}
                    onIncreasePieSize={() => {
                        setPieSize((prev) => Math.min(200, prev + 5));
                        contextT.setPieSize_sequenceMetaData((prev) => Math.min(200, prev + 5));
                    }}
                    onOrganismChange={(value) => {
                        const url = apiRoutes.fetchDbData({
                            relationName: contextT.curDonutChartDatasetName,
                            feature: geoAssignmentColumn,
                            task: "getCount",
                            filterBy: "'" + sequenceColumnForDonut + "','date'",
                            filterValue: "'" + value + "','" + cur_SYear + "'",
                        });
                        setCur_SOrgansim(value);
                        contextT.setCurSOrgansim(value);
                        setTimeout(() => {
                            contextT.setCurDonutChartDataURL(url);
                            setSequenceMetaDataURL(url);
                        }, 200);
                    }}
                    onYearChange={(value) => {
                        const url = apiRoutes.fetchDbData({
                            relationName: contextT.curDonutChartDatasetName,
                            feature: geoAssignmentColumn,
                            task: "getCount",
                            filterBy: "'" + sequenceColumnForDonut + "','date'",
                            filterValue: "'" + cur_Sorgansim + "','" + value + "'",
                        });
                        setCur_SYear(value);
                        contextT.setCurSyear(value);
                        setTimeout(() => {
                            contextT.setCurDonutChartDataURL(url);
                            setSequenceMetaDataURL(url);
                        }, 200);
                    }}
                />
            )}

            {mapUIsettings.isCountrySelectionDropdownMapBased && Array.isArray(mapData.features) && mapData.features.length > 0 && map && (
                <CountrySelectionOverlay
                    variant="map"
                    selectedCountry={selectedCountry}
                    mapFeatures={mapData.features}
                    hasMetadata={Boolean(selected_country_names && metaData)}
                    infoMdx={MDX.CountrySelection}
                    onSelectCountry={(value) => selectCountry(value)}
                />
            )}

            {mapUIsettings.isCountrySelectionDropdown && (
                <CountrySelectionOverlay
                    variant="list"
                    selectedCountry={selectedCountry}
                    countryOptions={selected_country_names}
                    hasMetadata={Boolean(selected_country_names && metaData)}
                    infoMdx={MDX.CountrySelection}
                    onSelectCountry={(value) => selectCountry(value)}
                />
            )}

            {mapUIsettings.isDatePicker && (
                <DateRangeOverlay
                    dateRange={dateRange}
                    minDate={min_date}
                    maxDate={max_date}
                    disabledMatcher={disabledMatcher}
                    infoMdx={MDX.CalendarTimeRange}
                    onDateRangeChange={(nextRange) => setDateRange(nextRange)}
                    onApplyTimeRange={() => {
                        L_dataLoading.start();
                        if (dateRange?.from && dateRange?.to) {
                            contextT.setDateRange(dateRange);
                        }
                        const url = apiRoutes.fetchDbData({
                            relationName: curDatasetname.current,
                            feature: selectedFeature || contextT.curFeature,
                            filterBy: mapUIsettings.inCovidDataView && selectedCountry ? COVID_COUNTRY_FILTER_COLUMN : undefined,
                            filterValue: mapUIsettings.inCovidDataView && selectedCountry ? selectedCountry : undefined,
                            startDate: (dateRange?.from && dateRange?.to) ? format(dateRange.from, "yyyy-MM-dd") : undefined,
                            endDate: (dateRange?.from && dateRange?.to) ? format(dateRange.to, "yyyy-MM-dd") : undefined,
                            aggregation_level: mapUIsettings.inCovidDataView ? (isCountryLevelData ? 0 : isSubregionLevelData ? 1 : undefined) : undefined,
                            ...covidQueryOptions,
                        });

                        contextT.setCurDatasetURL(url);
                        contextT.setCurPresenceDatasetURL(url);
                        contextT.setIsPresenceData(true);
                        setIsPresData(true);
                        setPresenceDataURL(url);
                        setShowSuccesTimerangeDropdown(true);

                        setTimeout(() => {
                            setShowSuccesTimerangeDropdown(true);
                        }, 4000);

                        setTimeout(() => {
                            setShowSuccesTimerangeDropdown(false);
                        }, 5000);
                    }}
                    onShowCompleteData={() => {
                        const url = apiRoutes.fetchDbData({
                            relationName: curDatasetname.current,
                            feature: selectedFeature || contextT.curFeature,
                            filterBy: mapUIsettings.inCovidDataView && selectedCountry ? COVID_COUNTRY_FILTER_COLUMN : undefined,
                            filterValue: mapUIsettings.inCovidDataView && selectedCountry ? selectedCountry : undefined,
                            startDate: format(min_date, "yyyy-MM-dd"),
                            endDate: format(max_date, "yyyy-MM-dd"),
                            aggregation_level: mapUIsettings.inCovidDataView ? (isCountryLevelData ? 0 : isSubregionLevelData ? 1 : undefined) : undefined,
                            ...covidQueryOptions,
                        });

                        setDateRange({ from: min_date, to: max_date });
                        contextT.setDateRange({ from: min_date, to: max_date });

                        contextT.setCurDatasetURL(url);
                        contextT.setCurPresenceDatasetURL(url);
                        contextT.setIsPresenceData(true);
                        setIsPresData(true);
                        setPresenceDataURL(url);

                        setTimeout(() => {
                            setShowSuccesTimerangeDropdown(true);
                        }, 2000);

                        setTimeout(() => {
                            setShowSuccesTimerangeDropdown(false);
                        }, 5000);
                    }}
                />
            )}

            {mapUIsettings.isAutoHideSettingsToggle && (
                <AutoHideSettingsOverlay
                    defaultChecked={props.mapUIsettings.isSettingsBlendAnimation}
                    onCheckedChange={(checked) => {
                        props.mapUIsettings.isSettingsBlendAnimation = checked;
                    }}
                />
            )}
        </>
    )}

    {mapUIsettings.dataFilteringCheckboxes && (() => {
        const updateAggregationLevel = (nextCountry: boolean, nextSubregion: boolean) => {
            if (!nextCountry && !nextSubregion) {
                d3.selectAll('.leaflet-popup-pane').each(function () {
                    d3.select(this).selectAll('.custom-popup').remove();
                });
                return;
            }
            const base = presenceDataURL
                .replace("&aggregation_level=0", "")
                .replace("&aggregation_level=1", "");
            const suffix =
                nextCountry && nextSubregion ? "" : nextCountry ? "&aggregation_level=0" : "&aggregation_level=1";
            const url = `${base}${suffix}`;
            contextT.setCurPresenceDatasetURL(url);
            setPresenceDataURL(url);
        };

        return (
            <DataFilteringCheckboxesOverlay
                defaultCountryLevel={isCountryLevelData}
                defaultSubregionLevel={isSubregionLevelData}
                onCountryLevelChange={(isChecked) => {
                    contextT.setIsCountryLevelData(isChecked);
                    setIsCountryLevelData(isChecked);
                    updateAggregationLevel(isChecked, Boolean(isSubregionLevelData));
                }}
                onSubregionLevelChange={(isChecked) => {
                    contextT.setIsSubregionLevelData(isChecked);
                    setIsSubregionLevelData(isChecked);
                    updateAggregationLevel(Boolean(isCountryLevelData), isChecked);
                }}
            />
        );
    })()}
        
        {/* settings close */}
        
        

    </div>{/* grid close */}

        

    <LoadingSpinnerAnimation  />
    <div ref={divRef} className='flex justify-center items-center size-full'>
    <svg id={chart} className=' w-full h-full'></svg>

    <LeafletMapComponent chartProps={leafProps}>
        <MapContentChild
            variant="world"
            mapRef={mapRef}
            toolTipRef={toolTipRef}
            L={L}
            isDistanceLegend={mapUIsettings.isDistanceLegend}
        />
        <div ref={SVG_tooltip_ref} className='absolute pointer-events-none'></div>
    </LeafletMapComponent>

    {props.mapUIsettings.isLatLngZoomOverlay && (
        <LatLngZoomLegend
            latitude={latitude}
            longitude={longitude}
            zoom={zoom}
            scaleLegDims={scaleLegDims}
        />
    )}

    {/* Declarative color map legend (replaces imperative appendColorMap) */}
    {mapUIsettings.isColorMapLegend && isColorMapLegendReady && (
        <div
            style={{
                position: "absolute",
                right: legendDistanceToMapBorderX,
                bottom: legendDistanceToMapBorderY + leafletLogoHeight,
                pointerEvents: "none",
                zIndex: 50,
            }}
        >
            <ColorMapLegend
                chartId={chart}
                colorMapType={curColorMapType}
                minVal={minVal}
                maxVal={maxVal}
                selectedFeature={selectedFeature || contextT.curFeature || props.mapUIsettings.defaultFeatureName}
                metaData={metaData}
                layerOpacity={layerOpacity}
                locale={locale}
                height={dimensions.height > 0 ? Math.max(96, Math.min(colMapDims.height, Math.round(dimensions.height * 0.44))) : colMapDims.height}
                barWidth={barWidth}
                isVisible={mapUIsettings.isColorMapLegend}
            />
        </div>
    )}

    {(showSuccessCountryDropdown || showSuccessTimerangeDropdown) && (
        <div
            style={{
                position: "absolute",
                left: legendDistanceToMapBorderX ,
                bottom: legendDistanceToMapBorderY + scaleLegDims.height + 5,
                zIndex: 1000,
                pointerEvents: "auto",
                maxWidth: "350px",
            }}
            className="animate-in fade-in slide-in-from-bottom-2 duration-300"
        >
            <DataLoadSuccessAlert locationCount={presData.length} />
        </div>
    )}
   
    </div>
</div>

</>
    );
};


// LatLngZoomOverlay — extracted to ./LatLngZoomOverlay.tsx
// DonutTooltip, PolylineTooltip, getLabelPolyline — extracted to ./DonutTooltip.tsx



/** @see {@link LeafD3MapLayerComponent} */
export { LeafD3MapLayerComponent };
export default LeafD3MapLayerComponent;


