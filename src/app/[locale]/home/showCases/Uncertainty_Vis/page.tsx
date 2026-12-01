
"use client";

import React from 'react'
import {apiRoutes } from "@/app/api_routes";
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import LeafD3MapLayerComponent, {LeafD3MapLayerProps}  from '@/components/plots/maps/LeafD3Map';
import { MDXContentProvider } from '@messages/markdown/MDXContentProvider';
import { Locale, useLocale, useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import { availableColorMapsNames } from '@/components/plots/colorMaps';
import { UncertaintyChart, UncertaintyDataProvider } from './UncertaintyCharts';

const isSWAPY = true;

/**
 * Renders the cell-linked uncertainty-quantification showcase.
 *
 * @returns A coefficient-of-variation map and two interactive chart cards.
 *
 * @remarks
 * The map initially selects the `cv` feature of an `aegypti` prediction
 * relation. Selecting a grid cell updates its database row ID in
 * `InterfaceContext`, which drives the shared seasonal uncertainty and calibration
 * JSON request. Each chart registers its own loading task within a Swapy card.
 *
 * @see {@link UncertaintyChart} for the cell-linked Recharts views.
 */
export default function Home() {

const t = useTranslations("page_home.ShowCases.page_Uncertainty_Vis");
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
  p1.isApplyTransitions = true;
  p1.isProjection_equirectangular = true;
  p1.mapUIsettings.filterStringForAvailableDatasetInclude = "_sim";
  p1.mapUIsettings.defaultDatasetName = "t_2024_monthly_mean_4_ocsvm_aegypti_predictions_2023_mod_sim";
    p1.mapUIsettings.defaultFeatureName = "cv";
    p1.mapUIsettings.isSequenceMetaDataChecked = false;
  p1.mapUIsettings.isPresenceData = true;
  p1.mapUIsettings.defaultFeatureColorMap = availableColorMapsNames.interpolateRdBu;
  p1.mapUIsettings.areSettingsOpen = true;
  p1.mapDataSets.isCityNames = false;
  p1.mapUIsettings.defaultLayerOpacity = 1.0;
  p1.mapUIsettings.isSequenceMetaData = false;
  p1.mapUIsettings.isPresenceData = false;
    p1.mapUIsettings.presenceDataColor = "#40e9ff";
  p1.mapInteractions = {
    disableMouse: false,
    disableScroll: false
  };

  const getTranslation = (key: string, fallback: string) => {
    try {
      if (t.has(key as any)) {
        return t.rich(key as any, { ...t_richConfig })?.toString() || fallback;
      }
    } catch {
      // Fallback if key is not yet loaded in next-intl dev cache
    }
    return fallback;
  };

  let mainInfoHeading = getTranslation('mainInfo.heading', 'Uncertainty Visualization');
  const overviewMapTitle = getTranslation('coefficientMap', 'Global Coefficient of Variation Map');

  return (
    <ViewPageShell
      heading={mainInfoHeading}
      infoMdx={MDX.pages.ShowCases.Uncertainty_Vis}
      providers={[UncertaintyDataProvider]}
      viewportHeightVh={120}
      swapyEnabled={isSWAPY}
    >
      <ViewCard
        id="xai_1"
        span={[4, 12]}
        title={getTranslation('temporalUncertaintyPlot', 'Temporal Uncertainty')}
      >
        <UncertaintyChart kind="temporal" />
      </ViewCard>
      <ViewCard
        id="xai_2"
        span={[4, 12]}
        title={getTranslation('calibrationPlot', 'Probabilistic Calibration Plot')}
      >
        <UncertaintyChart kind="calibration" />
      </ViewCard>
      <ViewCard
        id={overviewMapTitle}
        span={[5, 24]}
        title={overviewMapTitle}
        infoMdx={MDX.pages.ShowCases.UncertaintyMap}
      >
        <LeafD3MapLayerComponent props={worldMapProsp} />
      </ViewCard>
    </ViewPageShell>
  );
}
