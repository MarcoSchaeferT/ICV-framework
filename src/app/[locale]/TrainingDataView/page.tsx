
"use client";

import React, { useEffect, useMemo } from 'react'
import {apiRoutes } from "@/app/api_routes";
import { useInterfaceContext } from '@/components/contexts/InterfaceContext';
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import LeafD3MapLayerComponent, {LeafD3MapLayerProps}  from '@/components/plots/maps/LeafD3Map';
import LinechartComponent from '@/components/plots/linechart/linechart';
import { useSpatialFeatureLinechartProps } from './interaction';
import { useLocale ,useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import { useGetJSONData } from "@/app/hooks/useFetchAndCache";
import { metaDataT } from '@/components/plots/MetaDataHandler';
import { MDXContentProvider } from '@messages/markdown/MDXContentProvider';
import { Locale } from "@/i18n/routing";
import * as d3 from 'd3';
import { useLoadingTask, LoadingSpinnerAnimation } from '@/components/plots/maps/utils/loadingSpinner';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs"

const isSWAPY = true;

/**
 * Renders the raw-data exploration Vis. Interface with linked map and temporal chart views.
 *
 * @returns Localized, resizable Leaflet/D3 and data-analysis cards.
 */
export default function Home() {

  const locale = useLocale() as Locale;
  let md = MDXContentProvider[locale];
  const t = useTranslations("page_trainingDataView.pageContent");

  let mainInfoHeading = t('mainInfo.heading');

  let mapPropsWorld1 = LeafD3MapLayerProps();
  mapPropsWorld1.chartName = 'map_World';
  mapPropsWorld1.dataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
  mapPropsWorld1.center = [20, 14];
  mapPropsWorld1.zoom = 2;
  mapPropsWorld1.center = [-0.8, -76.6];
  mapPropsWorld1.zoom = 8.2;
  mapPropsWorld1.mapUIsettings.isColorMapLegend = true;
  mapPropsWorld1.mapUIsettings.isCountrySelectionDropdown = false;
  mapPropsWorld1.mapUIsettings.isDatePicker = false;
  mapPropsWorld1.mapUIsettings.filterStringForAvailableDatasetInclude = "climate_data";
  mapPropsWorld1.mapUIsettings.filterStringForAvailableDatasetExclude = "proba";
  mapPropsWorld1.mapUIsettings.isPresenceData = true;
  mapPropsWorld1.mapUIsettings.isSequenceMetaData = true;
  mapPropsWorld1.mapUIsettings.isLongitudeSlider = false;
  mapPropsWorld1.mapUIsettings.isLatitudeSlider = false;
  mapPropsWorld1.mapUIsettings.isZoomSlider = false;
  mapPropsWorld1.isApplyContextData = false;
  mapPropsWorld1.isProjection_equirectangular = true;
  mapPropsWorld1.isSetIntialContextDataFromComponent = true;

  let mapPropsWorld2 = LeafD3MapLayerProps();
    let p2 = mapPropsWorld2
    p2.chartName = 'map_World2';
    p2.dataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
    p2.center = [11.53, 44.45];
    p2.zoom = 4.4;
    p2.mapUIsettings.areSettingsOpen = false;
    p2.mapUIsettings.isLongitudeSlider = true;
    p2.mapUIsettings.isLatitudeSlider = true;
    p2.mapUIsettings.isZoomSlider = true;
    p2.mapUIsettings.isColorMapSelectionDropdown = false;
    p2.mapUIsettings.isFeatureSelectionDropdown = false;
    p2.mapUIsettings.isDatasetSelectionDropdown = false;
    p2.mapUIsettings.isDistanceLegend = true;
    p2.mapUIsettings.isColorMapLegend = true;
    p2.mapUIsettings.isCountrySelectionDropdown = false;
    p2.mapUIsettings.isDatePicker = false;
    p2.isStaticAutoFitFullSize = false;
    p2.isProjection_equirectangular = true;
    p2.isApplyContextData = true;
    p2.isApplyTransitions = true;
   // p2.mapUIsettings.defaultDatasetName =   p1.mapUIsettings.defaultDatasetName ;
    p2.mapInteractions = {
      disableMouse: true,
      disableScroll: true,
    };

  const detailTabTitle = t.rich('tab_detailView', {...t_richConfig})?.toString() || '';

  return (
    <ViewPageShell
      heading={mainInfoHeading}
      infoMdx={md.pages.TrainingDataView.mainInfo}
      swapyEnabled={isSWAPY}
    >
      {/*** Grid Cells ***/}
      <ViewCard id="Stat1" span={[1, 6]} minWidth={220}>
        <ShowDataSet query="country" locale={locale} t={t} />
      </ViewCard>
      <ViewCard id="Stat2" span={[1, 6]} minWidth={220}>
        <ShowDataSet query="feature" locale={locale} t={t} />
      </ViewCard>
      <ViewCard id="Stat3" span={[1, 6]} minWidth={220}>
        <ShowDataSet query="colorMap" locale={locale} t={t} />
      </ViewCard>
      <ViewCard id="Stat4" span={[1, 6]} minWidth={220}>
        <ShowDataSet query="dataSet" locale={locale} t={t} />
      </ViewCard>

      <ViewCard
        id="Map1"
        span={[8, 12]}
        title={t('card_mapView')}
        infoMdx={md.pages.TrainingDataView.map}
      >
        <LeafD3MapLayerComponent props={mapPropsWorld1} />
      </ViewCard>

      <ViewCard id="Map14" span={[8, 12]}>
        <Tabs className="size-full flex flex-col h-full" defaultValue="account">
          <TabsList className='justify-start flex bg-gray-400 text-white rounded-t-md rounded-b-none border-b border-gray-200 h-10'>
            <TabsTrigger className='bg-gray-300 text-gray-500' value="account"> {t.rich('tab_linecharts', {...t_richConfig})?.toString()} </TabsTrigger>
            <TabsTrigger className='bg-gray-300 text-gray-500 ml-2' value="password">{detailTabTitle}</TabsTrigger>
          </TabsList>
          <TabsContent className=" size-full" value="account">
            <div
              className="grid grid-cols-6 grid-rows-8 gap-4 h-full w-full"
              style={{
                height: "100%",
                width: "100%",
              }}
            >
              <DynamicLineChart
                featureRaw="t2m_1"
                name={t.rich('card_temperature', {...t_richConfig})?.toString() || 'Temperature'}
              />
              <DynamicLineChart
                featureRaw="d2m_1"
                name={t.rich('card_dewpoint', {...t_richConfig})?.toString() || "Dew point"}
              />
              <DynamicLineChart
                featureRaw="tp_1"
                name={t.rich('card_precipitation', {...t_richConfig})?.toString() || "Precipitation"}
              />
              <DynamicLineChart
                featureRaw="si10_1"
                name={t.rich('card_windSpeed', {...t_richConfig})?.toString() || "Wind speed"}
              />
            </div>
          </TabsContent>
          <TabsContent className=" size-full" value="password">
            <div
              className="grid grid-cols-3 grid-rows-9 gap-2 h-full w-full"
              style={{
                height: "100%",
                width: "100%",
              }}
            >
              <ViewCard id={detailTabTitle} span={[9, 3]}>
                <LeafD3MapLayerComponent props={mapPropsWorld2} />
              </ViewCard>
            </div>
          </TabsContent>
        </Tabs>
      </ViewCard>
    </ViewPageShell>
  );
}

/**
 * Displays the current dataset, feature, selected country, or color palette.
 *
 * @param query - Summary field to render: `dataSet`, `feature`, `country`, or `colorMap`.
 * @param locale - Locale used to request and display feature metadata.
 * @param t - Localized labels supplied by the parent page.
 * @returns A compact Vis. Interface summary or a loading state for feature metadata.
 * @remarks The feature description is loaded through `useGetJSONData`; the other
 * values follow changes in `InterfaceContext` without their own requests.
 */
function ShowDataSet({ query, locale, t }: { query: string ; locale: string; t: any }) {
  let c = useInterfaceContext();
  let queryV = query; 

  const [isLoading_Metadata, rawMetaData] = useGetJSONData(apiRoutes.getDatasetsMetadata({ LANGID: locale }));

  const L_metadataLoader = useLoadingTask('Metadata');
  useEffect(() => {
    if (isLoading_Metadata) {
      L_metadataLoader.start();
    } else {
      L_metadataLoader.stop();
    }
  }, [isLoading_Metadata, L_metadataLoader]);

  let metaData = useMemo(() => {
    if (rawMetaData) {
      return rawMetaData as unknown as metaDataT;
    }
    return null;
  }, [rawMetaData]);

  let dataSet = new URL("http://blub"+c.curDatasetURL).searchParams.get('relationName');
  let feature = c.curFeature 
  let country = c.mapSelectionObj ? c.mapSelectionObj.properties["name_"+locale]  : null;
  let colorMap = c.curColorMap;
  let outVal = null;
  let cardName = "";

  if (queryV === 'dataSet') {
    outVal = dataSet;
    cardName = t.rich('card_dataSet', {...t_richConfig});
  }
  else if (queryV === 'feature') {
    if(metaData === null) return <LoadingSpinnerAnimation/>;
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
  else if (queryV === 'country'){
    outVal = country;
    cardName = t.rich('card_country', {...t_richConfig});
  }
  else if (queryV === 'colorMap'){
    outVal = colorMap.replace(/interpolate/g, ' ');
    cardName = t.rich('card_colorMap', {...t_richConfig});
    if (colorMap && (d3 as any)[colorMap]) {
      const scale = (d3 as any)[colorMap];
      const colors = Array.from({ length: 0 }, (_, i) => scale(i / 50));
      outVal = (
        <div className="flex items-center gap-1">
          <span>{colorMap.replace(/interpolate/g, ' ')}</span>
          <div className="flex ml-2 pt-1">
            {colors.map((c, idx) => (
              <div key={idx} style={{ background: c, width: 2, height: 10, borderRadius: 0,  }} />
            ))}
          </div>
        </div>
      );
    }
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
 * Builds a time-series card for the country currently selected on the world map.
 *
 * @param featureRaw - Source feature, such as `t2m_1` for temperature.
 * @param name - Localized card heading.
 * @returns A linked line-chart card or an error card when its dataset is absent.
 * @remarks The data request uses the selected country's `gu_a3` code, falling
 * back to `COL`. Numbered feature suffixes become wildcard queries such as
 * `t2m_*`; land-use and probability features keep their exact names.
 */
function DynamicLineChart({ featureRaw, name }: { featureRaw: string, name: string }) {
  const c = useInterfaceContext();
  const locale = useLocale();

  const dataSet = new URL("http://blub"+c.curDatasetURL).searchParams.get('relationName');
  const a3 = c.mapSelectionObj ? c.mapSelectionObj.properties.gu_a3 : 'COL';
  let feature = featureRaw;

  if (!featureRaw.includes("land_use") && !featureRaw.includes("prob_"))
    feature = feature.replace(/_(\d+)/g, "_*");

  const dataURL = dataSet && feature
    ? apiRoutes.fetchDbData({
        relationName: dataSet,
        feature,
        filterBy: "iso_a3",
        filterValue: a3,
        limit: c.selectedGridcellID === -1 ? 1 : undefined,
      })
    : "";
  const linechartProps = useSpatialFeatureLinechartProps({
    chartName: `${feature}Linechart`,
    dataURL,
    featureRaw,
    locale,
  });

  if (dataSet === null || feature === null) return (
    <ViewCard id={featureRaw + "Linechart"} span={[4, 3]} title={name}>
      ERROR
    </ViewCard>
  );

  return (
    <ViewCard id={featureRaw + "Linechart"} span={[4, 3]} title={name}>
      <LinechartComponent chartProps={linechartProps} />
    </ViewCard>
  );
}

