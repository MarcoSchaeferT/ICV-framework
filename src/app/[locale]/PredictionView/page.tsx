
"use client";

import React from 'react'
import { apiRoutes } from "@/app/api_routes";
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import LeafD3MapLayerComponent, { LeafD3MapLayerProps } from '@/components/plots/maps/LeafD3Map';
import MiniMapOverlay from '@/components/plots/maps/overlays/MiniMapOverlay';
import { MDXContentProvider } from '@messages/markdown/MDXContentProvider';
import { Locale, useLocale, useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";

const isSWAPY = true;

/**
 * Renders the supported world prediction Vis. Interface with linked Leaflet/D3 views.
 *
 * @returns Localized cards wrapped by the shared linked-view context and Swapy grid.
 */
export default function Home() {

  const t = useTranslations("page_predictionView");
  const locale = useLocale() as Locale;
  let MDX = MDXContentProvider[locale];

  // set up the map props
  let worldMapProsp = LeafD3MapLayerProps();
  let p1 = worldMapProsp;
  p1.chartName = 'map_World';
  p1.mapDataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
  p1.center = [20, 14];
  p1.zoom = 2.8;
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
  p1.mapUIsettings.isSettingsBlendAnimation = true;
  p1.isStaticAutoFitFullSize = false;
  p1.isApplyContextData = false;
  p1.isApplyTransitions = true;
  p1.isProjection_equirectangular = true;
  p1.mapUIsettings.filterStringForAvailableDatasetInclude = ["month", "probability", "dummy_data_suitability"];
  p1.mapUIsettings.defaultDatasetName = [
    "t_2024_monthly_mean_4_ocsvm_aegypti_predictions_2023_mod_sim",
    "dummy_data_suitability",
  ];
  p1.mapUIsettings.defaultFeatureName = "prob_1";
  p1.mapUIsettings.filterStringForAvailableFeature = ["prob"];
  p1.mapUIsettings.isPresenceData = true;
  p1.mapUIsettings.isSequenceMetaData = true;
  p1.mapUIsettings.presenceDataColor = "rgb(255, 128, 0)";
  p1.mapInteractions = {
    disableMouse: false,
    disableScroll: false
  };
  p1.mapStyles.backgroundColor = "rgb(215, 234, 245)";


  let mapPropsWorld2 = LeafD3MapLayerProps();
  let p2 = mapPropsWorld2
  p2.chartName = 'map_World2';
  p2.dataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
  p2.center = [8.7, 10.3];
  p2.zoom = 0.1;
  p2.mapUIsettings.areSettingsOpen = false;
  p2.mapUIsettings.isLongitudeSlider = false;
  p2.mapUIsettings.isLatitudeSlider = false;
  p2.mapUIsettings.isZoomSlider = false;
  p2.mapUIsettings.isLatLngZoomOverlay = false;
  p2.mapUIsettings.isColorMapSelectionDropdown = false;
  p2.mapUIsettings.isFeatureSelectionDropdown = false;
  p2.mapUIsettings.isDatasetSelectionDropdown = false;
  p2.mapUIsettings.defaultFeatureName = "prob_1";
  p2.mapUIsettings.isDistanceLegend = false;
  p2.mapUIsettings.isColorMapLegend = false;
  p2.mapUIsettings.isCountrySelectionDropdown = false;
  p2.mapUIsettings.isDatePicker = false;
  p2.mapUIsettings.isAutoHideSettingsToggle = true;
  p2.isStaticAutoFitFullSize = false;
  p2.isProjection_equirectangular = true;
  p2.mapUIsettings.presenceDataColor = "rgb(255, 128, 0)";
  p2.isApplyContextData = true;
  p2.isApplyTransitions = false;
  p2.mapUIsettings.defaultDatasetName = p1.mapUIsettings.defaultDatasetName;
  p2.mapInteractions = {
    disableMouse: true,
    disableScroll: true,
  };
  p2.mapDataSets = {
    isGridData: true,
    isPresenceData: false,
    isSequenceMetaData: false,
    isCityNames: false,
  }
  p2.isStaticAutoFitFullSize = false;
  p2.isProjection_equirectangular = true;
  p2.mapStyles.backgroundColor = "rgb(215, 234, 245)";
  p2.mapStyles.isTooltopVisible = false;
  p2.mapStyles.isMapMarkerTooltipVisible = true;

  let mainInfoHeading = t('mainInfo.heading');
  const overviewLabel = t.rich('headingOverview', { ...t_richConfig })?.toString() || '';
  const detailHeading = t.rich('headingDetailView', { ...t_richConfig })?.toString() || '';

  return (
    <ViewPageShell
      heading={mainInfoHeading}
      infoMdx={MDX.pages.PredictionView.mainInfo}
      viewportHeightVh={110}
      swapyEnabled={isSWAPY}
    >
      <ViewCard
        id={detailHeading}
        span={[9, 24]}
        title={detailHeading}
        infoMdx={MDX.pages.PredictionView.overview}
      >
        {/* Main world map */}
        <LeafD3MapLayerComponent props={worldMapProsp} />
        {/* Google-Maps-style overview minimap overlay */}
        <MiniMapOverlay
          mapProps={mapPropsWorld2}
          height={225}
          bottom={50}
          zoom={0.1}
          left={4}
          label={overviewLabel || 'Overview'}
        />
      </ViewCard>
    </ViewPageShell>
  );
}



