
"use client";

import React from 'react'
import { apiRoutes } from "@/app/api_routes";
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import LeafD3MapLayerComponent, { LeafD3MapLayerProps } from '@/components/plots/maps/LeafD3Map';
import { MDXContentProvider } from '@messages/markdown/MDXContentProvider';
import { Locale, useLocale, useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import { availableColorMapsNames } from '@/components/plots/colorMaps';

const isSWAPY = true;

/**
 * Renders the United States habitat-suitability and mosquito-sighting showcase.
 *
 * @returns A localized introduction and a Leaflet map inside a Swapy card.
 *
 * @remarks The map starts with the 2019 `albopictus` probability relation and
 * overlays presence observations as points. The map's dataset selector remains
 * available while the color and feature controls are fixed for this view.
 * `InterfaceContextProvider` owns linked selection state; the card provides
 * independent loading feedback and localized MDX information.
 *
 * @see {@link LeafD3MapLayerProps} for the configured layer flags.
 */
export default function Home() {

  const t = useTranslations("page_home.ShowCases.page_USA_Habitats_Sightings");
  const locale = useLocale() as Locale;
  let md = MDXContentProvider[locale];

  // set up the map props
  let worldMapProsp = LeafD3MapLayerProps();
  let p1 = worldMapProsp;
  p1.chartName = 'map_World';
  p1.mapDataURL = apiRoutes.FETCH_MAP_DATA.USA_MAP;
  //p1.center = [15.3,-17 ];
  //p1.zoom = 7.6;
  p1.center = [38.8, -95.2];
  p1.zoom = 5.1;
  p1.isSetIntialContextDataFromComponent = true;
  p1.mapUIsettings.isLongitudeSlider = false;
  p1.mapUIsettings.isLatitudeSlider = false;
  p1.mapUIsettings.isZoomSlider = false;
  p1.mapUIsettings.isLatLngZoomOverlay = true;
  p1.mapUIsettings.isColorMapSelectionDropdown = false;
  p1.mapUIsettings.isFeatureSelectionDropdown = false;
  p1.mapUIsettings.isDatasetSelectionDropdown = true;
  p1.mapUIsettings.isDistanceLegend = true;
  p1.mapUIsettings.isColorMapLegend = true;
  p1.mapUIsettings.isCountrySelectionDropdown = false;
  p1.mapUIsettings.isDatePicker = false;
  p1.mapUIsettings.isAutoHideSettingsToggle = false;
  p1.mapUIsettings.isSettingsBlendAnimation = false;
  p1.isStaticAutoFitFullSize = false;
  p1.isApplyContextData = false;
  p1.isProjection_equirectangular = false;
  p1.mapUIsettings.filterStringForAvailableDatasetInclude = "t_2019_ocsvm_albopictus_probability_predictions_named";
  p1.mapUIsettings.defaultDatasetName = "t_2019_ocsvm_albopictus_probability_predictions_named";
  p1.mapUIsettings.defaultFeatureName = "prob_1";
  p1.mapUIsettings.defaultFeatureColorMap = availableColorMapsNames.interpolateViridis;
  p1.mapUIsettings.isPresenceData = true;
  p1.mapUIsettings.isPresenceDataChecked = true;
  p1.mapUIsettings.presenceDataColor = "rgb(255, 128, 0)";
  p1.mapUIsettings.isSequenceMetaData = false;
  p1.mapInteractions = {
    disableMouse: true,
    disableScroll: true
  };
  p1.mapDataSets = {
    isGridData: true,
    isPresenceData: true,
    isSequenceMetaData: false
  };


  let mainInfoHeading = t('mainInfo.heading');
  const overviewHeading = t.rich('headingOverview', { ...t_richConfig })?.toString() || '';

  return (
    <ViewPageShell
      heading={mainInfoHeading}
      infoMdx={md.pages.ShowCases.USAHabitatsSightings}
      viewportHeightVh={110}
      swapyEnabled={isSWAPY}
    >
      <ViewCard
        id={overviewHeading}
        span={[9, 24]}
        title={overviewHeading}
        infoMdx={md.pages.ShowCases.USAHabitatsSightingsMap}
      >
        <LeafD3MapLayerComponent props={worldMapProsp} />
      </ViewCard>
    </ViewPageShell>
  );
}



