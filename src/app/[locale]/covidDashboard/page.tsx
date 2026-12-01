"use client";

import { useEffect, useMemo } from 'react';
import { COVID_STATES_RELATION } from '@/app/covidStates';
import {apiRoutes } from "@/app/api_routes";
import { PrintDataLoadingErrors, handleLoadDataError } from '@/app/helpers';
import { useRkiPreparation } from '@/app/hooks/useRkiPreparation';
import { useInterfaceContext } from '@/components/contexts/InterfaceContext';
import LeafD3MapGermanyComponent, {LeafD3MapGermanyProps}  from '@/components/plots/maps/LeafD3MapGermanyCovid';
import CovidStateTable from '@/components/CovidStateTable';
import { ViewPageShell, SwapyGrid, ViewCard } from '@/components/layout/ViewComposition';
import { CardPropsClass } from '@/components/layout/CardWrapper';
import BarchartComponent,{ BarchartProps } from '@/components/plots/barchart/barchart';
import { useLocale, useTranslations } from 'next-intl';
import { useGetJSONData } from '@/app/hooks/useFetchAndCache';
import { metaDataT } from '@/components/plots/MetaDataHandler';
import { dbDATA, t_richConfig } from '@/app/const_store';
import { MDXContentProvider } from '@messages/markdown/MDXContentProvider';
import { Locale } from '@/i18n/routing';
import {
  formatCovidStateTick,
  getSelectedCovidStateName,
  handleCovidBarClick,
  prepareCovidBarChartData,
} from './interaction';


/**
 * Renders the supported Germany COVID-19 Vis. Interface using linked Leaflet, table, and bar-chart views.
 *
 * @returns Localized epidemiological Vis. Interface content.
 * @remarks Prepares the current RKI aggregate with a POST command before mounting
 * the linked views. A failed command leaves a retry action visible.
 */
export default function Home() {
  const t = useTranslations("page_covidDashboard");
  const locale = useLocale() as Locale;
  let md = MDXContentProvider[locale];
  let dataURL = apiRoutes.fetchDbData({ relationName: COVID_STATES_RELATION, feature: "" });
  const { status: aggregationStatus, error: aggregationError, retry: retryAggregation } = useRkiPreparation(true);

  // set up the map props
  let mapPropsGermany = LeafD3MapGermanyProps();
  mapPropsGermany.chartName = 'map_germany';
  mapPropsGermany.mapDataURL = apiRoutes.FETCH_MAP_DATA.GERMANY_MAP_STATES;
  mapPropsGermany.dataURL = dataURL;
  mapPropsGermany.center = [51.5, 10.5];
  mapPropsGermany.zoom =6.4;
  mapPropsGermany.isApplySelectionsTransition = false;
  mapPropsGermany.mapUIsettings.isLongitudeSlider = false;
  mapPropsGermany.mapUIsettings.isLatitudeSlider = false;
  mapPropsGermany.mapUIsettings.isZoomSlider = false;
  mapPropsGermany.mapUIsettings.isColorMapSelectionDropdown = true;
  mapPropsGermany.mapUIsettings.isFeatureSelectionDropdown = true;
  mapPropsGermany.mapUIsettings.isDatasetSelectionDropdown = false;
  mapPropsGermany.mapUIsettings.isDistanceLegend = true;
  mapPropsGermany.mapUIsettings.isColorMapLegend = true;
  mapPropsGermany.mapUIsettings.isDatePicker = true;
  mapPropsGermany.mapUIsettings.defaultFeatureName = "accudeaths";
  mapPropsGermany.isProjection_equirectangular = false;
  mapPropsGermany.isStaticAutoFitFullSize = true;
  mapPropsGermany.isSetIntialContextDataFromComponent = true;

 

  let covidDataStatesPpros = CardPropsClass(
    "Table1",
    t.rich('tableCard.title', { ...t_richConfig })?.toString() || 'Federal States Data Table',
    t.rich('tableCard.description', { ...t_richConfig })?.toString() || '',
    ""
  );

  // build the page
  return (
    <ViewPageShell
      heading={t('mainInfo.heading')}
      infoMdx={md.pages.ShowCases.HistoricalDataCOVID}
      disableGrid
    >
      {aggregationStatus === 'loading' && <p role="status" className="p-6">{t('preparing')}</p>}
      {aggregationStatus === 'error' && (
        <div role="alert" className="p-6">
          <p>{t('preparationError')}: {aggregationError}</p>
          <button type="button" className="mt-2 underline" onClick={retryAggregation}>{t('retry')}</button>
        </div>
      )}
      {aggregationStatus === 'ready' && (
        <SwapyGrid viewportHeightVh={140}>
          {/*** Grid Cells ***/}
          <ViewCard
            id="Map1"
            span={[9, 8]}
            title={t.rich('mapCard.title', { ...t_richConfig })?.toString() || 'Germany Map View'}
            description={t.rich('mapCard.description', { ...t_richConfig })?.toString() || ''}
          >
            <LeafD3MapGermanyComponent props={mapPropsGermany} />
          </ViewCard>
          <ViewCard
            id="Table1"
            span={[5, 16]}
            title={covidDataStatesPpros.headline}
            description={covidDataStatesPpros.description}
          >
            <CovidStateTable cardProps={covidDataStatesPpros} />
          </ViewCard>
          <DynamicBarChart featureRaw="accucasesperweek" />
        </SwapyGrid>
      )}
    </ViewPageShell>
  );
}

/**
 * Renders the COVID-19 state distribution for the active feature and date.
 *
 * @param featureRaw - Stable feature identifier used for the card and chart IDs.
 * @returns A bar-chart card linked to the map's current context selection.
 * @remarks Metadata labels are fetched through `useGetJSONData`. Changes to
 * `curFeature` or `targetDate` rebuild the aggregated database request.
 */
function DynamicBarChart({ featureRaw }: { featureRaw: string }) {
  const c = useInterfaceContext();
  const locale = useLocale();
  const t = useTranslations("covid_view_barchart");
  const tPage = useTranslations("page_covidDashboard");

  const dataURL = apiRoutes.fetchDbData({
    relationName: COVID_STATES_RELATION,
    feature: c.curFeature,
    targetDate: c.targetDate,
  });
  const [isDataLoading, rawData] = useGetJSONData(dataURL);
  const [isMetaLoading, rawMetaData] = useGetJSONData(
    apiRoutes.getDatasetsMetadata({ LANGID: locale }),
  );

  const metaData = rawMetaData as unknown as metaDataT;
  const curFeatureMeta = metaData && c.curFeature ? metaData[c.curFeature] : undefined;

  const loadingErrors = useMemo(
    () => [
      handleLoadDataError(isDataLoading, rawData as unknown as dbDATA),
      handleLoadDataError(isMetaLoading, rawMetaData as unknown as dbDATA),
    ],
    [isDataLoading, rawData, isMetaLoading, rawMetaData],
  );

  const barData = useMemo(
    () => prepareCovidBarChartData(rawData, c.curFeature),
    [rawData, c.curFeature],
  );
  const selectedStateName = useMemo(
    () => getSelectedCovidStateName(c.selectedStateID),
    [c.selectedStateID],
  );

  const bchartProps = useMemo(() => {
    const props = BarchartProps(featureRaw + "Barchart", false, true);
    props.isLoading = isDataLoading || isMetaLoading;
    props.data = barData;
    props.xLabel = t.rich("federal_state", { ...t_richConfig })?.toString() || "Federal State";
    props.yLabel = c.curFeature;
    props.featureDescription = curFeatureMeta?.description || "";
    props.selectedXval = selectedStateName;
    props.xTickFormatter = formatCovidStateTick;
    props.onClickEvent = (point) => handleCovidBarClick(point, c.setSelectedStateID);
    return props;
  }, [
    featureRaw,
    t,
    isDataLoading,
    isMetaLoading,
    barData,
    c.curFeature,
    c.setSelectedStateID,
    curFeatureMeta?.description,
    selectedStateName,
  ]);

  const headline = c.curFeature 
    ? (curFeatureMeta?.description ? `${c.curFeature} - ${curFeatureMeta.description}` : c.curFeature)
    : (tPage.rich('barCard.title', { ...t_richConfig })?.toString() || 'Feature Distribution');

  const description = curFeatureMeta?.dimension 
    ? `${tPage.rich('barCard.description', { ...t_richConfig })?.toString() || ''} [${curFeatureMeta.dimension}]`.trim()
    : (tPage.rich('barCard.description', { ...t_richConfig })?.toString() || '');

  return (
    <ViewCard
      id={(featureRaw + "Barchart") || "Barchart"}
      span={[4, 16]}
      title={headline}
      description={description}
    >
      <div className="relative size-full">
        <PrintDataLoadingErrors listOfErrors={loadingErrors} />
        <BarchartComponent chartProps={bchartProps} />
      </div>
    </ViewCard>
  );
}
