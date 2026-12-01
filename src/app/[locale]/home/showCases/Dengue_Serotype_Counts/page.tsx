
"use client";

import React from 'react'
import {apiRoutes } from "@/app/api_routes";
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import LeafD3MapLayerComponent, {LeafD3MapLayerProps}  from '@/components/plots/maps/LeafD3Map';
import { MDXContentProvider } from '@messages/markdown/MDXContentProvider';
import { Locale } from "@/i18n/routing";
import { useLocale, useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";

const isSWAPY = true;

/**
 * Renders the Central American dengue-serotype distribution showcase.
 *
 * @returns A localized introduction and a Leaflet map with spatial overlays.
 *
 * @remarks The map combines an `albopictus` probability grid with enabled
 * sequence-metadata donut charts. The Vis. Interface begins over Central America
 * and uses `InterfaceContextProvider` for linked selections. A Swapy card owns
 * loading feedback independently of other views.
 *
 * @see {@link LeafD3MapLayerProps} for grid and sequence-layer settings.
 */
export default function Home() {

const t = useTranslations("page_home.ShowCases.page_Dengue_Serotype_Counts");
const locale = useLocale() as Locale;
let md = MDXContentProvider[locale];

  // set up the map props
  let worldMapProsp = LeafD3MapLayerProps();
  let p1 = worldMapProsp;
  p1.chartName = 'map_World';
  p1.dataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
  p1.center = [14.9, -76.91];
  p1.zoom = 4.1;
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
  p1.mapUIsettings.isAutoHideSettingsToggle = false;
  p1.mapUIsettings.isSettingsBlendAnimation = false;
  p1.mapUIsettings.defaultLayerOpacity = 0.42;
  p1.isStaticAutoFitFullSize = false;
  p1.isApplyContextData = false;  
  p1.isProjection_equirectangular = true;
  p1.mapUIsettings.filterStringForAvailableDatasetInclude = "t_2019_ocsvm";
  p1.mapUIsettings.defaultDatasetName = "t_2019_ocsvm_albopictus_probability_predictions_named";
  p1.mapUIsettings.defaultFeatureName = "prob_1";
  p1.mapUIsettings.filterStringForAvailableFeature = "prob_1";
  p1.mapUIsettings.isPresenceData = false;
  p1.mapUIsettings.isPresenceDataChecked = false;
  p1.mapUIsettings.isSequenceMetaData = true;
  p1.mapUIsettings.isSequenceMetaDataChecked = true;
  p1.mapUIsettings.defaultDonutSize = 50;
  p1.mapInteractions = {
    disableMouse: true,
    disableScroll: true,
    disableClick: true
  };
  


  let mainInfoHeading = t('mainInfo.heading');
  const overviewHeading = t.rich('headingOverview', {...t_richConfig})?.toString() || '';

  return (
    <ViewPageShell
      heading={mainInfoHeading}
      infoMdx={md.pages.ShowCases.DengueSerotypeCounts}
      viewportHeightVh={110}
      swapyEnabled={isSWAPY}
    >
      <ViewCard
        id={overviewHeading}
        span={[9, 24]}
        title={overviewHeading}
        infoMdx={md.pages.ShowCases.DengueSerotypeCountsMap}
      >
        <LeafD3MapLayerComponent props={p1} />
      </ViewCard>
    </ViewPageShell>
  );
}



