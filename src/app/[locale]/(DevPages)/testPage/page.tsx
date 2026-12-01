"use client";

import {apiRoutes } from "@/app/api_routes";
import LeafD3MapLayerComponent, {LeafD3MapLayerProps}  from '@/components/plots/maps/LeafD3Map';
import LeafD3MapGermanyComponent, {LeafD3MapGermanyProps}  from '@/components/plots/maps/LeafD3MapGermanyCovid';
import CovidStateTable from '@/components/CovidStateTable';
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import { CardPropsClass } from '@/components/layout/CardWrapper';

// chart imports
import D3ExampleChartComponent, { ExampleChartProps } from '@/components/plots/templates/plotTemplate';
import BarchartComponent, {BarchartProps} from '@/components/plots/barchart/barchart';
import LinechartComponent, {LinechartProps} from '@/components/plots/linechart/linechart';
import PieChartComponent, {PieChartProps} from '@/components/plots/piechart/piechart';


const isSWAPY = true;

/** Returns the general development sandbox for supported frontend components. */
export default function Home() {

  // set up the map props
  let dataSet = "covid_states_dat";
  let dataURL = apiRoutes.fetchDbData({ relationName: dataSet, feature: "" });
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
  mapPropsGermany.mapUIsettings.isFeatureSelectionDropdown = false;
  mapPropsGermany.mapUIsettings.isDatasetSelectionDropdown = false;
  mapPropsGermany.mapUIsettings.isDistanceLegend = true;
  mapPropsGermany.mapUIsettings.isColorMapLegend = true;
  mapPropsGermany.isProjection_equirectangular = false;
  mapPropsGermany.isStaticAutoFitFullSize = true;


  let mapPropsGermany2 = LeafD3MapGermanyProps();
  mapPropsGermany2.chartName = 'map_germany2';
  mapPropsGermany2.mapDataURL = apiRoutes.FETCH_MAP_DATA.GERMANY_MAP_STATES;
  mapPropsGermany2.dataURL = dataURL;
  mapPropsGermany2.center = [51.5, 10.5];
  mapPropsGermany2.zoom =6.4;
  mapPropsGermany2.isApplySelectionsTransition = false;
  mapPropsGermany2.mapUIsettings.isLongitudeSlider = false;
  mapPropsGermany2.mapUIsettings.isLatitudeSlider = false;
  mapPropsGermany2.mapUIsettings.isZoomSlider = false;
  mapPropsGermany2.mapUIsettings.isColorMapSelectionDropdown = false;
  mapPropsGermany2.mapUIsettings.isFeatureSelectionDropdown = false;
  mapPropsGermany2.mapUIsettings.isDatasetSelectionDropdown = false;
  mapPropsGermany2.mapUIsettings.isDistanceLegend = false;
  mapPropsGermany2.mapUIsettings.isColorMapLegend = false;
  mapPropsGermany2.isProjection_equirectangular = true;
  mapPropsGermany2.isStaticAutoFitFullSize = true;
  
  
  let mapPropsWorld = LeafD3MapLayerProps();
  mapPropsWorld.chartName = 'map_World';
  mapPropsWorld.dataURL = apiRoutes.FETCH_MAP_DATA.WORLD_MAP;
  mapPropsWorld.center = [11, 52.3];
  mapPropsWorld.zoom = 0.4;
  mapPropsWorld.isApplyContextData = false;
  mapPropsWorld.isProjection_equirectangular = true;
  let covidDataStatesPpros =  CardPropsClass("Table1","","","");

  let d3ExampleProps1 = ExampleChartProps("Example1", apiRoutes.getDatasetsMetadata({ LANGID: "en" }), "exampleVar1");
  let d3ExampleProps2 = ExampleChartProps("Example2", apiRoutes.getDatasetsMetadata({ LANGID: "en" }), "exampleVar2");
  let d3ExampleProps3 = ExampleChartProps("Example3", apiRoutes.getDatasetsMetadata({ LANGID: "en" }), "exampleVar3");
  let d3ExampleProps4 = ExampleChartProps("Example4", apiRoutes.getDatasetsMetadata({ LANGID: "en" }), "exampleVar4");
  let d3ExampleProps5 = ExampleChartProps("Example5", apiRoutes.getDatasetsMetadata({ LANGID: "en" }), "exampleVar5");
  let BarchartProps6 = BarchartProps("Example6", true);
  let LinechartProps1 = LinechartProps("Linechart1", true);

  let PieChartProps1 = PieChartProps("Piechart1", []);
  PieChartProps1.data = [
    { name: "Group A", value: 400 },
    { name: "Group B", value: 300 },
    { name: "Group C", value: 300 },
    { name: "Group D", value: 200 },
  ];
  PieChartProps1.isDummyMode = false;

  // build the page
  return (
    <ViewPageShell
      viewportHeightVh={200}
      swapyEnabled={isSWAPY}
    >
      {/*** Grid Cells ***/}
      <ViewCard id="piechart1" span={[6, 12]} title="Heading" description="Sub Heading" footer="Footer">
        <PieChartComponent chartProps={PieChartProps1} />
      </ViewCard>
      <ViewCard id="Plot1" span={[2, 4]}>
        <D3ExampleChartComponent chartProps={d3ExampleProps4} />
      </ViewCard>
      <ViewCard id="Plot1.1" span={[2, 6]}>
        <D3ExampleChartComponent chartProps={d3ExampleProps1} />
      </ViewCard>
      <ViewCard id="Map2" span={[4, 10]} title="Map2">
        <LeafD3MapLayerComponent props={mapPropsWorld} />
      </ViewCard>
      <ViewCard id="Map1" span={[4, 4]}>
        <LeafD3MapGermanyComponent props={mapPropsGermany2} />
      </ViewCard>
      <ViewCard id="Plot2" span={[2, 6]}>
        <D3ExampleChartComponent chartProps={d3ExampleProps2} />
      </ViewCard>
      <ViewCard id="Plot3" span={[2, 4]}>
        <D3ExampleChartComponent chartProps={d3ExampleProps3} />
      </ViewCard>
      <ViewCard id="Map3" span={[4, 8]}>
        <LeafD3MapGermanyComponent props={mapPropsGermany} />
      </ViewCard>
      <ViewCard id="Table1" span={[4, 16]}>
        <CovidStateTable cardProps={covidDataStatesPpros} />
      </ViewCard>
      <ViewCard id="Plot4" span={[2, 24]} title="Heading" description="Sub Heading" footer="Footer">
        <D3ExampleChartComponent chartProps={d3ExampleProps5} />
      </ViewCard>
      <ViewCard id="Plot5" span={[4, 12]} title="Heading" description="Sub Heading" footer="Footer">
        <BarchartComponent chartProps={BarchartProps6} />
      </ViewCard>
      <ViewCard id="linechart1" span={[4, 12]} title="Heading" description="Sub Heading" footer="Footer">
        <LinechartComponent chartProps={LinechartProps1} />
      </ViewCard>
    </ViewPageShell>
  );
}
