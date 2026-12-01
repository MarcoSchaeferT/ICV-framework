
"use client";

import React from 'react'
import {apiRoutes } from "@/app/api_routes";
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import LeafD3MapLayerComponent, {LeafD3MapLayerProps}  from '@/components/plots/maps/LeafD3Map';
import { MDXContentProvider } from '@messages/markdown/MDXContentProvider';
import { Locale, useLocale, useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import { availableColorMapsNames } from '@/components/plots/colorMaps';

const isSWAPY = true;

/** Returns the development Vis. Interface used to exercise linked supported visualization components. */
export default function Home() {

const t = useTranslations("page_predictionView");
const locale = useLocale() as Locale;
let MDX = MDXContentProvider[locale];

  // set up the map props
  let worldMapProsp = LeafD3MapLayerProps();
  let p1 = worldMapProsp;
  p1.chartName = 'map_World';
  p1.mapDataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
  p1.center = [14, 15.6];
  p1.zoom = 2.2;
  p1.isSetIntialContextDataFromComponent = true;
  p1.mapUIsettings.isLongitudeSlider = false;
  p1.mapUIsettings.isLatitudeSlider = false;
  p1.mapUIsettings.isZoomSlider = false;
  p1.mapUIsettings.isLatLngZoomOverlay = true;
  p1.mapUIsettings.isColorMapSelectionDropdown = true;
  p1.mapUIsettings.isFeatureSelectionDropdown = true;
  p1.mapUIsettings.isDatasetSelectionDropdown = true;
  p1.mapUIsettings.isDistanceLegend = true;
  p1.mapUIsettings.isColorMapLegend = true;
  p1.mapUIsettings.isCountrySelectionDropdown = false;
  p1.mapUIsettings.isDatePicker = false;
  p1.mapUIsettings.isAutoHideSettingsToggle = true;
  p1.mapUIsettings.isSettingsBlendAnimation = true;
  p1.mapUIsettings.isAutoHideSettingsToggle = false;
  p1.mapUIsettings.defaultDonutSize = 25;
  p1.isStaticAutoFitFullSize = false;
  p1.isApplyContextData = false;
  p1.isApplyTransitions = false;
  p1.isProjection_equirectangular = true;
  p1.mapUIsettings.filterStringForAvailableDatasetInclude = "";
  p1.mapUIsettings.defaultDatasetName = "t_2024_monthly_mean_4_ocsvm_aegypti_predictions_2023_mod_sim";
    p1.mapUIsettings.defaultFeatureName = "cv";
    p1.mapUIsettings.isSequenceMetaDataChecked = false;
  p1.mapUIsettings.isPresenceData = true;
  p1.mapUIsettings.defaultFeatureColorMap = availableColorMapsNames.interpolateRdBu;
  p1.mapUIsettings.areSettingsOpen = false;
  p1.mapDataSets.isCityNames = false;
  p1.mapUIsettings.defaultLayerOpacity = 1.0;
  p1.mapUIsettings.isSequenceMetaData = true;
    p1.mapUIsettings.presenceDataColor = "#40e9ff";
  p1.mapInteractions = {
    disableMouse: false,
    disableScroll: false
  };

  let worldMapProsp2 = LeafD3MapLayerProps();
  let p2 = worldMapProsp2;
  p2.chartName = 'map_World_2';
  p2.mapDataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
  p2.center = [17.3, -80.3];
  p2.zoom = 4.3;
  p2.mapUIsettings.isLongitudeSlider = false;
  p2.mapUIsettings.isLatitudeSlider = false;
  p2.mapUIsettings.isZoomSlider = false;
  p2.mapUIsettings.isLatLngZoomOverlay = true;
  p2.mapUIsettings.isColorMapSelectionDropdown = true;
  p2.mapUIsettings.isFeatureSelectionDropdown = true;
  p2.mapUIsettings.isDatasetSelectionDropdown = true;
  p2.mapUIsettings.isDistanceLegend = true;
  p2.mapUIsettings.isColorMapLegend = true;
  p2.mapUIsettings.isCountrySelectionDropdown = false;
  p2.mapUIsettings.isDatePicker = false;
  p2.mapUIsettings.isAutoHideSettingsToggle = true;
  p2.mapUIsettings.isSettingsBlendAnimation = true;
  p2.mapUIsettings.isAutoHideSettingsToggle = false;
  p2.isStaticAutoFitFullSize = false;
  p2.isApplyContextData = true;
  p2.isApplyTransitions = false;
  p2.isProjection_equirectangular = true;
  p2.mapUIsettings.filterStringForAvailableDatasetInclude = "";
  p2.mapUIsettings.defaultDatasetName = "t_2024_monthly_mean_2_ocsvm_aegypti_predictions_2023_mod";
  p2.mapUIsettings.defaultFeatureName = "prob_1";
  p2.mapUIsettings.isSequenceMetaDataChecked = true;
  p2.mapUIsettings.isPresenceData = true;
  p2.mapUIsettings.isSequenceMetaData = true;
  p2.mapUIsettings.presenceDataColor = p1.mapUIsettings.presenceDataColor
  p2.mapInteractions = {
    disableMouse: false,
    disableScroll: false
  };


  const overviewHeading = t.rich('headingOverview', {...t_richConfig})?.toString() || '';
  const detailHeading = t.rich('headingDetailView', {...t_richConfig})?.toString() || '';

  return (
    <ViewPageShell
      viewportHeightVh={110}
      swapyEnabled={isSWAPY}
    >
      <ViewCard
        id={overviewHeading}
        span={[9, 24]}
        title={overviewHeading}
        infoMdx={MDX.pages.PredictionView.overview}
      >
        <LeafD3MapLayerComponent props={worldMapProsp} />
      </ViewCard>
      <ViewCard
        id={detailHeading}
        span={[9, 4]}
        title={detailHeading}
        infoMdx={MDX.pages.PredictionView.detailView}
      >
        <LeafD3MapLayerComponent props={worldMapProsp2} />
      </ViewCard>
    </ViewPageShell>
  );
}



