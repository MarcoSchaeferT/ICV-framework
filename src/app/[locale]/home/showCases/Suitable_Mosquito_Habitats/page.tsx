
"use client";

import React from 'react'
import {apiRoutes } from "@/app/api_routes";
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import LeafD3MapLayerComponent, {LeafD3MapLayerProps}  from '@/components/plots/maps/LeafD3Map';
import { MDXContentProvider } from '@messages/markdown/MDXContentProvider';
import { Locale, useLocale, useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";

const isSWAPY = true;

/**
 * Renders the global mosquito-habitat suitability showcase.
 *
 * @returns A localized introduction and one Leaflet probability-grid card.
 *
 * @remarks The map initially selects a 2019 `albopictus` probability layer.
 * Dataset switching remains available, while observation and sequence-metadata
 * overlays are disabled for this model-focused view. The card sits below
 * `InterfaceContextProvider` and supplies Swapy layout and loading state.
 *
 * @see {@link LeafD3MapLayerProps} for map-layer configuration.
 */
export default function Home() {

const t = useTranslations("page_home.ShowCases.page_Suitable_Mosquito_Habitats");
const locale = useLocale() as Locale;
let md = MDXContentProvider[locale];

  // set up the map props
  let worldMapProsp = LeafD3MapLayerProps();
  let p1 = worldMapProsp;
  p1.chartName = 'map_World';
  p1.dataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
  //p1.center = [15.3,-17 ];
  //p1.zoom = 7.6;
  p1.center = [27.8, 15.8];
  p1.zoom = 2.8;
  p1.mapUIsettings.isLongitudeSlider = false;
  p1.mapUIsettings.isLatitudeSlider = false;
  p1.mapUIsettings.isZoomSlider = false;
  p1.mapUIsettings.isLatLngZoomOverlay = true;
  p1.mapUIsettings.isColorMapSelectionDropdown = false;
  p1.mapUIsettings.isFeatureSelectionDropdown = false;
  p1.mapUIsettings.isDatasetSelectionDropdown = true;
  p1.mapUIsettings.isCountrySelectionDropdownMapBased = false;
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
  p1.mapUIsettings.filterStringForAvailableDatasetInclude = "probability";
  p1.mapUIsettings.defaultDatasetName = "t_2019_ocsvm_albopictus_probability_predictions_named";
  p1.mapUIsettings.defaultFeatureName = "prob_1";
  p1.mapUIsettings.isPresenceData = false;
  p1.mapUIsettings.isPresenceDataChecked = false;
  p1.mapUIsettings.presenceDataColor = "rgb(2, 246, 250)";
  p1.mapUIsettings.isSequenceMetaData = false;
  p1.mapUIsettings.isSequenceMetaDataChecked = false;
  p1.mapInteractions = {
    disableMouse: false,
    disableScroll: false,
    disableClick: true
  };
  p1.mapDataSets = {
    isGridData: true,
    isPresenceData: false,
    isSequenceMetaData: false,
  };
  p1.mapStyles.strokeWidth = 2; 
  


  let mainInfoHeading = t('mainInfo.heading');
  const overviewHeading = t.rich('headingOverview', {...t_richConfig})?.toString() || '';

  return (
    <ViewPageShell
      heading={mainInfoHeading}
      infoMdx={md.pages.ShowCases.SuitableMosquitoHabitats}
      viewportHeightVh={110}
      swapyEnabled={isSWAPY}
    >
      <ViewCard
        id={overviewHeading}
        span={[9, 24]}
        title={overviewHeading}
        infoMdx={md.pages.ShowCases.SuitableMosquitoHabitatsMap}
      >
        <LeafD3MapLayerComponent props={worldMapProsp} />
      </ViewCard>
    </ViewPageShell>
  );
}

