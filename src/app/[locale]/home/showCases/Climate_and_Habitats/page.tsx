
"use client";

import React, { useMemo } from 'react'
import {apiRoutes } from "@/app/api_routes";
import { useInterfaceContext } from '@/components/contexts/InterfaceContext';
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import { availableColorMapsNames } from '@/components/plots/colorMaps';
import LeafD3MapLayerComponent, {LeafD3MapLayerProps}  from '@/components/plots/maps/LeafD3Map';
import { LoadingSpinnerProvider } from '@/components/plots/maps/utils/loadingSpinner';
import LinechartComponent from '@/components/plots/linechart/linechart';
import { useSpatialFeatureLinechartProps } from './interaction';
import { useLocale ,useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import { useGetJSONData } from "@/app/hooks/useFetchAndCache";
import { metaDataT } from '@/components/plots/MetaDataHandler';
import { MDXContentProvider } from '@messages/markdown/MDXContentProvider';
import { Locale } from '@/i18n/routing';

const isSWAPY = true;

/**
 * Renders the linked climate and mosquito-habitat showcase.
 *
 * @returns Localized introduction plus five map/chart pairs in a Swapy grid.
 *
 * @remarks The view begins with April (`defaultMonth = "4"`) and compares
 * habitat suitability with precipitation, temperature, dew point, and wind
 * speed. The suitability map publishes viewport coordinates to
 * `InterfaceContext`; the climate maps receive them. Line charts use the
 * selected geography to query the corresponding feature series. Each
 * {@link ViewCard} owns its own loading state.
 *
 * @see {@link DynamicLineChart} for feature and geography query assembly.
 */
export default function Home() {
  
  const locale = useLocale() as Locale;
  const t = useTranslations("page_home.ShowCases.page_Climate_and_Habitats");
  let md = MDXContentProvider[locale];

  let mainInfoHeading = t('mainInfo.heading');

  const defaultMonth =  "4"; // april 

  let mapPropsWorld_precipitation = LeafD3MapLayerProps();
  mapPropsWorld_precipitation.chartName = 'map_World';
  mapPropsWorld_precipitation.dataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
//mapPropsWorld_precipitation.center = [10.5, -69.8];
//mapPropsWorld_precipitation.zoom = 3.0;
  mapPropsWorld_precipitation.center = [4.8,-68.8];
  mapPropsWorld_precipitation.zoom = 3.0;
  mapPropsWorld_precipitation.mapUIsettings.defaultLayerOpacity = 0.95;
  mapPropsWorld_precipitation.mapUIsettings.areSettingsOpen = false;
  mapPropsWorld_precipitation.mapUIsettings.isColorMapLegend = true;
  mapPropsWorld_precipitation.mapUIsettings.isFeatureSelectionDropdown = true;
  mapPropsWorld_precipitation.mapUIsettings.isDatasetSelectionDropdown = false;
  mapPropsWorld_precipitation.mapUIsettings.isColorMapSelectionDropdown = false;
  mapPropsWorld_precipitation.mapUIsettings.isCountrySelectionDropdown = false;
  mapPropsWorld_precipitation.mapUIsettings.isDatePicker = false;
  mapPropsWorld_precipitation.mapUIsettings.filterStringForAvailableDatasetInclude = "named";
  mapPropsWorld_precipitation.mapUIsettings.filterStringForAvailableFeature = "tp";
  mapPropsWorld_precipitation.mapUIsettings.isPresenceData = false;
  mapPropsWorld_precipitation.mapUIsettings.isSequenceMetaData = false;
  mapPropsWorld_precipitation.mapUIsettings.isLongitudeSlider = false;
  mapPropsWorld_precipitation.mapUIsettings.isLatitudeSlider = false;
  mapPropsWorld_precipitation.mapUIsettings.isDistanceLegend = false;
  mapPropsWorld_precipitation.mapUIsettings.isZoomSlider = false;
  mapPropsWorld_precipitation.mapUIsettings.isLatLngZoomOverlay = true;
  mapPropsWorld_precipitation.mapUIsettings.defaultFeatureName = "tp_"+defaultMonth;
  mapPropsWorld_precipitation.mapUIsettings.defaultDatasetName = "t_2024_climate_data_subset_pop_den_land_use_lat_lon";
  mapPropsWorld_precipitation.mapUIsettings.defaultFeatureColorMap = availableColorMapsNames.interpolateViridis;
  mapPropsWorld_precipitation.isApplyContextData = false;
  mapPropsWorld_precipitation.isSyncMapCoordsOnTheFly_SETTER = false;
  mapPropsWorld_precipitation.isSyncMapCoordsOnTheFly_RECIEVER = true;
  mapPropsWorld_precipitation.isSetIntialContextDataFromComponent = true;
  mapPropsWorld_precipitation.isProjection_equirectangular = true;
  mapPropsWorld_precipitation.mapDataSets = {
    isGridData: true,
    isPresenceData: false,
    isSequenceMetaData: false,
    isCityNames: true,
  };
  mapPropsWorld_precipitation.mapInteractions = {
    disableMouse: true,
    disableScroll: true,
    disableClick: false,
  };

  let  steerMap = JSON.parse(JSON.stringify(mapPropsWorld_precipitation));


  let mapPropsWorld_prediction = LeafD3MapLayerProps();
  

  let mapPropsWorld3_temperature: LeafD3MapLayerProps  = JSON.parse(JSON.stringify(mapPropsWorld_precipitation));
  mapPropsWorld3_temperature.chartName = 'map_World3';
  //mapPropsWorld3_temperature.mapUIsettings.defaultDatasetName = "t_2015_climate_data_subset_pop_den_land_use_lat_lon_named_csv";
  mapPropsWorld3_temperature.mapUIsettings.defaultDatasetName = "t_2024_climate_data_subset_pop_den_land_use_lat_lon";
  mapPropsWorld3_temperature.mapUIsettings.defaultFeatureName = "t2m_"+defaultMonth;
  mapPropsWorld3_temperature.mapUIsettings.filterStringForAvailableFeature ="t2m";
  mapPropsWorld3_temperature.mapUIsettings.defaultFeatureColorMap = availableColorMapsNames.interpolateRdBu;
  mapPropsWorld3_temperature.mapInteractions = {
    disableMouse: true,
    disableScroll: true,
    disableClick: false,
  };

  let mapPropsWorld_windspeed: LeafD3MapLayerProps  = JSON.parse(JSON.stringify(mapPropsWorld3_temperature));
  mapPropsWorld_windspeed.chartName = 'map_World4';
  mapPropsWorld_windspeed.mapUIsettings.defaultFeatureName = "si10_"+defaultMonth;
  mapPropsWorld_windspeed.mapUIsettings.filterStringForAvailableFeature ="si10";
  mapPropsWorld_windspeed.mapUIsettings.defaultFeatureColorMap = availableColorMapsNames.interpolateCividis;

  let mapPropsWorld_dewpoint: LeafD3MapLayerProps  = JSON.parse(JSON.stringify(mapPropsWorld3_temperature));
  mapPropsWorld_dewpoint.chartName = 'map_World5';
  mapPropsWorld_dewpoint.mapUIsettings.defaultFeatureName = "d2m_"+defaultMonth;
  mapPropsWorld_dewpoint.mapUIsettings.filterStringForAvailableFeature ="d2m";
  mapPropsWorld_dewpoint.mapUIsettings.defaultFeatureColorMap = availableColorMapsNames.interpolateRdBu;




let p2 = mapPropsWorld_prediction
  p2.chartName = 'map_World2';
  p2.dataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
  p2.center = mapPropsWorld_precipitation.center;
  p2.zoom = mapPropsWorld_precipitation.zoom;
  p2.mapUIsettings.defaultLayerOpacity = 0.95;
  p2.mapUIsettings.areSettingsOpen = false;
  p2.mapUIsettings.isLongitudeSlider = false;
  p2.mapUIsettings.isLatitudeSlider = false;
  p2.mapUIsettings.isZoomSlider = false;
  p2.mapUIsettings.isDatasetSelectionDropdown = false;
  p2.mapUIsettings.isColorMapSelectionDropdown = false;
  p2.mapUIsettings.isFeatureSelectionDropdown = false;
  p2.mapUIsettings.isDatasetSelectionDropdown = true;
  p2.mapUIsettings.filterStringForAvailableFeature = "prob";
  p2.mapUIsettings.isLatLngZoomOverlay = false;
  p2.mapUIsettings.isDistanceLegend = true;
  p2.mapUIsettings.isColorMapLegend = true;
  p2.mapUIsettings.isCountrySelectionDropdown = false;
  p2.mapUIsettings.isDatePicker = false;
  p2.isStaticAutoFitFullSize = false;
  p2.isProjection_equirectangular = true;
  p2.mapUIsettings.isPresenceDataChecked = true;
  p2.mapUIsettings.presenceDataColor = "rgb(2, 246, 250)";
  p2.mapUIsettings.filterStringForAvailableDatasetInclude = "ocsvm_albopictus_predictions_2023_mod";
  p2.mapUIsettings.defaultFeatureName = "prob_1";
  p2.isApplyContextData = false;
  p2.isApplyTransitions = true;
  p2.isSyncMapCoordsOnTheFly_RECIEVER = true;
  //p2.mapUIsettings.defaultDatasetName =   "t_2019_ocsvm_albopictus_probability_predictions_named";
  p2.mapUIsettings.defaultDatasetName =   "t_2024_monthly_mean_4_ocsvm_albopictus_predictions_2023_mod";
  p2.mapInteractions = {
    disableMouse: true,
    disableScroll: true,
    disableClick: false,
  };
  p2.mapDataSets = {
    isGridData: true,
    isPresenceData: false,
    isSequenceMetaData: false,
    isCityNames: true,
  };
  p2.mapStyles.strokeWidth = 1;

  p2.isSyncMapCoordsOnTheFly_RECIEVER =  false;
  p2.isSyncMapCoordsOnTheFly_SETTER = true;
  p2.mapInteractions = {
    disableMouse: false,
    disableScroll: false,
    disableClick: false,
  };



  const variablePanels = [
    {
      id: "Map2",
      featureRaw: "prob_" + defaultMonth,
      title: t.rich('card_map_suitability', {...t_richConfig})?.toString() || 'Habitat Suitability',
      chartTitle: t.rich('card_suitability', {...t_richConfig})?.toString() || 'Suitability',
      mapProps: p2,
      glow: true,
    },
    {
      id: "Map1",
      featureRaw: "tp_" + defaultMonth,
      title: t.rich('card_map_precipitation', {...t_richConfig})?.toString() || 'Precipitation',
      chartTitle: t.rich('card_precipitation', {...t_richConfig})?.toString() || 'Precipitation',
      mapProps: mapPropsWorld_precipitation,
      glow: false,
    },
    {
      id: "Map3",
      featureRaw: "t2m_" + defaultMonth,
      title: t.rich('card_map_temperature', {...t_richConfig})?.toString() || 'Temperature',
      chartTitle: t.rich('card_temperature', {...t_richConfig})?.toString() || 'Temperature',
      mapProps: mapPropsWorld3_temperature,
      glow: false,
    },
    {
      id: "Map5",
      featureRaw: "d2m_" + defaultMonth,
      title: t.rich('card_map_dewpoint', {...t_richConfig})?.toString() || 'Dew point',
      chartTitle: t.rich('card_dewpoint', {...t_richConfig})?.toString() || 'Dew point',
      mapProps: mapPropsWorld_dewpoint,
      glow: false,
    },
    {
      id: "Map4",
      featureRaw: "si10_" + defaultMonth,
      title: t.rich('card_map_windSpeed', {...t_richConfig})?.toString() || 'Wind speed',
      chartTitle: t.rich('card_windSpeed', {...t_richConfig})?.toString() || 'Wind speed',
      mapProps: mapPropsWorld_windspeed,
      glow: false,
    },
  ];

  // build the page
  return (
    <ViewPageShell
      heading={mainInfoHeading}
      infoMdx={md.pages.ShowCases.ClimateAndHabitats}
      autoFit
      swapMode="drop"
      swapyEnabled={isSWAPY}
    >
      {/*** Paired Variable Grid Cells (Line Chart + Spatial Map) ***/}
      {variablePanels.map((panel) => (
        <ViewCard
          key={panel.id}
          id={panel.id}
          span={[9, 1]}
          title={panel.title}
          glow={panel.glow}
        >
          <div className="flex size-full min-h-0 min-w-0 flex-col">
            <div className="relative h-[34%] min-h-[155px] shrink-0 border-b border-slate-200/80 px-1 pt-1">
              <LoadingSpinnerProvider>
                <DynamicLineChart featureRaw={panel.featureRaw} name={panel.chartTitle} />
              </LoadingSpinnerProvider>
            </div>
            <div className="gridPlotCardContent relative min-h-0 min-w-0 flex-1">
              <LoadingSpinnerProvider>
                <LeafD3MapLayerComponent props={panel.mapProps} />
              </LoadingSpinnerProvider>
            </div>
          </div>
        </ViewCard>
      ))}
    </ViewPageShell>
  );
}


/**
 * Formats a selected dataset, feature, country, or color-map summary card.
 *
 * @param props - Summary key, locale, and translation function.
 * @returns A compact value card or a metadata-loading spinner.
 *
 * @remarks This helper is retained for optional summary cards; its JSX call
 * sites are currently commented out in the active showcase grid. Feature
 * descriptions come from localized dataset metadata through `useGetJSONData`.
 */
function ShowDataSet({ query, locale, t }: { query: string ; locale: string; t: any }) {
  let c = useInterfaceContext();
  let queryV = query; 

 

  const [isLoading_Metadata, rawMetaData] = useGetJSONData(apiRoutes.getDatasetsMetadata({ LANGID: locale }));

  let metaData = useMemo(() => {
    if (rawMetaData) {
      return rawMetaData as unknown as metaDataT;
    }
    return null;
  }, [rawMetaData]);
  
  let dataSet = new URL("http://blub"+c.curDatasetURL).searchParams.get('relationName');
  let feature = c.curFeature 
  let country = c.mapSelectionObj ? c.mapSelectionObj.properties["name_"+locale] : null;
  let colorMap = c.curColorMap;
  let outVal = null;
  let cardName = "";

  if (queryV === 'dataSet') {
    outVal = dataSet;
    cardName = t.rich('card_dataSet', {...t_richConfig});
  }
  else if (queryV === 'feature') {
    if(metaData === null) return <LoadingSpinner/>;
    if(metaData[feature] != undefined) {
      let unit = metaData[feature].dimension;
      let description = metaData[feature].description;
      outVal = (
      <>
        <div className="text-center">
          {feature} [{unit}]
          <div className="text-sm text-gray-400">{description}</div>
        </div>
      </>
      );
    }
    cardName = t.rich('card_feature', {...t_richConfig});
  }
  else if (queryV === 'country'){
    outVal = country;
    cardName = t.rich('card_country', {...t_richConfig});
  }
  else if (queryV === 'colorMap'){
    outVal = colorMap;
    cardName = t.rich('card_colorMap', {...t_richConfig});
  }
  else if (queryV === 'hardcodededFeature'){
       if(metaData === null) return <LoadingSpinner/>;
       if(metaData[feature] != undefined) {
         let unit = metaData[feature].dimension;
         let description = metaData[feature].description;
         outVal = (
         <>
           <table className="text-center">
             <tbody>
               <tr>
                 <td>{feature} [{unit}]</td>
                 <td className="text-xs pl-1 text-gray-400 wrap-break-word whitespace-pre-line">{description}</td>
               </tr>
             </tbody>
           </table>
         </>
         );
       }
       cardName = t.rich('card_feature', {...t_richConfig});
  }
  return (
    <>
 <div className='text-xs text-gray-800 pt-3 pl-3' >{cardName}</div>
    <div className='flex p-3 pt-0 justify-left items-center h-[78%] overflow-clip'>
      <div className="text-2xl size-fit overflow-hidden text-ellipsis whitespace-nowrap" style={{ maxWidth: '100%' }}>
        {outVal ? outVal : 'N/A'}
      </div>
    </div>
    </>
  ); 
}


/**
 * Builds a geography-filtered line-chart card for one monthly climate feature.
 *
 * @param props - Raw feature key such as `tp_4` and localized card name.
 * @returns A configured line-chart card or a loading placeholder.
 *
 * @remarks The active country code comes from the shared map selection.
 * Habitat-probability features use the model relation and a 0–100 Y domain;
 * climate features use the currently selected relation. Month-suffixed
 * features are converted to the backend wildcard form before building the URL.
 *
 * @example
 * ```tsx
 * <DynamicLineChart featureRaw="tp_4" name="Precipitation" />
 * ```
 */
function DynamicLineChart({ featureRaw, name }: { featureRaw: string, name: string }) {
  const c = useInterfaceContext();
  const locale = useLocale();

  let dataSet = new URL("http://blub"+c.curDatasetURL).searchParams.get('relationName');
  if (featureRaw.startsWith("prob_")) {
    dataSet = "t_2024_monthly_mean_4_ocsvm_albopictus_predictions_2023_mod";
  }
  const a3 = c.mapSelectionObj
    ? (c.mapSelectionObj.properties.iso_a3 || c.mapSelectionObj.properties.gu_a3 || c.mapSelectionObj.properties.ISO_A3 || 'COL')
    : 'COL';
  let feature = featureRaw;
  if (!featureRaw.includes("land_use"))
    feature = feature.replace(/_(\d+)/g, "_*");

  const dataURL = dataSet && feature
    ? apiRoutes.fetchDbData({
        relationName: dataSet,
        feature,
        filterBy: 'iso_a3',
        filterValue: a3,
        limit: c.selectedGridcellID === -1 ? 1 : undefined,
      })
    : "";
  const probDomain = useMemo<[number, number] | undefined>(
    () => (featureRaw.startsWith("prob_") ? [0, 100] : undefined),
    [featureRaw],
  );
  const linechartProps = useSpatialFeatureLinechartProps({
    chartName: `${feature}Linechart`,
    dataURL,
    featureRaw,
    locale,
    yDomain: probDomain,
  });

  if (dataSet === null || feature === null) {
    return <LoadingSpinner />;
  }

  return (
    <div
      id={featureRaw + "Linechart"}
      aria-label={name}
      className="size-full min-h-0 min-w-0"
    >
      <LinechartComponent chartProps={linechartProps} />
    </div>
  );
}


/** Renders the local fallback spinner while a summary or line chart lacks data. */
function LoadingSpinner() {
  return (
    <>
      <div className="flex items-center justify-center h-full w-full">
        <div className="w-16 h-16 border-4 border-t-4  border-gray-200 rounded-full border-t-blue-500 animate-spin"></div>
      </div>
    </>
  );
}
