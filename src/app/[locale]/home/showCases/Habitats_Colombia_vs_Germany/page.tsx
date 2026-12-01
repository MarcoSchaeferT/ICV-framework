
"use client";

import React from 'react'
import { apiRoutes } from "@/app/api_routes";
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import LeafD3MapLayerComponent, { LeafD3MapLayerProps } from '@/components/plots/maps/LeafD3Map';
import { MDXContentProvider } from '@messages/markdown/MDXContentProvider';
import { Locale, useLocale, useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";

const isSWAPY = true;

/**
 * Renders the linked Colombia-versus-Germany habitat comparison.
 *
 * @returns A localized introduction and two Leaflet maps in Swapy cards.
 *
 * @remarks The Colombia map seeds the shared dataset and selected feature in
 * `InterfaceContext`. The Germany map applies shared context data while
 * `isDoNotApplyCountryFromContext` keeps its geographic focus independent.
 * Both maps begin on the same probability relation and can show mosquito
 * presence observations for cross-country comparison.
 *
 * @see {@link useInterfaceContext} for the linked-view state contract.
 */
export default function Home() {

  const t = useTranslations("page_home.ShowCases.page_Habitats_Colombia_vs_Germany");
  const locale = useLocale() as Locale;
  let md = MDXContentProvider[locale];

  // set up the map props
  let worldMapProsp = LeafD3MapLayerProps();
  let p1 = worldMapProsp;
  p1.chartName = 'map_World';
  p1.dataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
  //p1.center = [15.3,-17 ];
  //p1.zoom = 7.6;
  p1.center = [5.5, -72.5];
  p1.zoom = 6.0;
  p1.isSetIntialContextDataFromComponent = true;
  p1.mapUIsettings.isLongitudeSlider = false;
  p1.mapUIsettings.isLatitudeSlider = false;
  p1.mapUIsettings.isZoomSlider = false;
  p1.mapUIsettings.isLatLngZoomOverlay = true;
  p1.mapUIsettings.isColorMapSelectionDropdown = false;
  p1.mapUIsettings.isFeatureSelectionDropdown = false;
  p1.mapUIsettings.isDatasetSelectionDropdown = true;
  p1.mapUIsettings.isCountrySelectionDropdownMapBased = true;
  p1.mapUIsettings.isCountrySelectionDropdown = false;
  p1.mapUIsettings.isDistanceLegend = true;
  p1.mapUIsettings.isColorMapLegend = true;
  p1.mapUIsettings.isDatePicker = false;
  p1.mapUIsettings.isAutoHideSettingsToggle = false;
  p1.mapUIsettings.isSettingsBlendAnimation = false;
  p1.isStaticAutoFitFullSize = false;
  p1.isApplyContextData = false;
  p1.isApplyTransitions = false;
  p1.isProjection_equirectangular = false;
  p1.mapUIsettings.filterStringForAvailableDatasetInclude = "t_2019_ocsvm_albopictus_probability_predictions_named";
  p1.mapUIsettings.defaultDatasetName = "t_2019_ocsvm_albopictus_probability_predictions_named";
  p1.mapUIsettings.defaultFeatureName = "prob_1";
  p1.mapUIsettings.isPresenceData = true;
  p1.mapUIsettings.isPresenceDataChecked = true;
  p1.mapUIsettings.presenceDataColor = "rgb(2, 246, 250)";
  p1.mapUIsettings.isSequenceMetaData = false;
  p1.mapUIsettings.isSequenceMetaDataChecked = false;
  p1.mapInteractions = {
    disableMouse: true,
    disableScroll: true,
    disableClick: true
  };
  p1.mapDataSets = {
    isGridData: true,
    isPresenceData: true,
    isSequenceMetaData: true,
  };
  p1.mapStyles.strokeWidth = 3;


  let mapPropsWorld2 = LeafD3MapLayerProps();
  let p2 = mapPropsWorld2
  p2.chartName = 'map_World2';
  p2.dataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
  p2.center = [52.0, 10.1];
  p2.zoom = 6.0;
  p2.mapUIsettings.areSettingsOpen = true;
  p2.mapUIsettings.isLongitudeSlider = false;
  p2.mapUIsettings.isLatitudeSlider = false;
  p2.mapUIsettings.isZoomSlider = false;
  p2.mapUIsettings.isColorMapSelectionDropdown = false;
  p2.mapUIsettings.isFeatureSelectionDropdown = false;
  p2.mapUIsettings.isDatasetSelectionDropdown = false;
  p2.mapUIsettings.isDistanceLegend = true;
  p2.mapUIsettings.isColorMapLegend = true;
  p2.mapUIsettings.isCountrySelectionDropdownMapBased = true;
  p2.mapUIsettings.isCountrySelectionDropdown = false;
  p2.mapUIsettings.isDatePicker = false;
  p2.mapUIsettings.isDoNotApplyCountryFromContext = true;
  p2.isStaticAutoFitFullSize = false;
  p2.isProjection_equirectangular = false;
  p2.mapUIsettings.isPresenceDataChecked = true;
  p2.mapUIsettings.presenceDataColor = "rgb(2, 246, 250)";
  p2.mapUIsettings.isPresenceData = false;
  p2.mapUIsettings.isSequenceMetaData = false;
  p2.mapUIsettings.isSequenceMetaDataChecked = false;
  p2.mapUIsettings.filterStringForAvailableDatasetInclude = "probability";
  p2.mapUIsettings.defaultDatasetName = "";
  p2.mapUIsettings.defaultFeatureName = "prob_1";
  p2.isApplyContextData = true;
  p2.mapUIsettings.defaultDatasetName = p1.mapUIsettings.defaultDatasetName;
  p2.mapInteractions = {
    disableMouse: true,
    disableScroll: true,
    disableClick: true
  };
  p2.mapDataSets = {
    isGridData: true,
    isPresenceData: true,
    isSequenceMetaData: false,
  };
  p2.mapStyles.strokeWidth = 3;

  let mainInfoHeading = t('mainInfo.heading');
  const overviewHeading = t.rich('headingOverview', { ...t_richConfig })?.toString() || '';
  const detailHeading = t.rich('headingDetailView', { ...t_richConfig })?.toString() || '';

  return (
    <ViewPageShell
      heading={mainInfoHeading}
      infoMdx={md.pages.ShowCases.HabitatsComparison}
      viewportHeightVh={110}
      swapyEnabled={isSWAPY}
    >
      <ViewCard id={overviewHeading} span={[9, 12]} title={overviewHeading}>
        <LeafD3MapLayerComponent props={worldMapProsp} />
      </ViewCard>
      <ViewCard id={detailHeading} span={[9, 12]} title={detailHeading}>
        <LeafD3MapLayerComponent props={mapPropsWorld2} />
      </ViewCard>
    </ViewPageShell>
  );
}

