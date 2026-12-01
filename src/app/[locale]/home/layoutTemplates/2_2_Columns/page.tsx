import React from 'react';
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import GenericCartesianChart from '@/components/plots/cartesianChartsSetup/generic/GenericCartesianChart';
import GenericHeatmap from '@/components/plots/heatmap/generic/GenericHeatmap';

const isSWAPY = true;

/**
 * 2-2 Columns Vis. Interface Grid Layout Template Page.
 *
 * @returns 2x2 grid layout with interactive Swapy cards and a right sidebar chart registry.
 *
 * @remarks
 * Renders a balanced 2x2 grid layout (four quarter slots, `colSpan: 12` each, `rowSpan: 5` each).
 * A collapsible right sidebar provides a registry of chart preview cards that can be dragged into
 * the main grid via Swapy.
 *
 * @example
 * ```tsx
 * // Route: /[locale]/home/layoutTemplates/2_2_Columns
 * export default function Page22Columns() { ... }
 * ```
 */
export default function Page22Columns() {
  return (
    <ViewPageShell sidebarPageId="22" swapyEnabled={isSWAPY}>
      {/*** Top Left Card (12 cols, 5 rows span) ***/}
      <ViewCard id="Card-22-TL" span={[5, 12]} title="Line Chart">
        <GenericCartesianChart chartName="22-linechart1" kind="line" />
      </ViewCard>

      {/*** Top Right Card (12 cols, 5 rows span) ***/}
      <ViewCard id="Card-22-TR" span={[5, 12]} title="Bar Chart">
        <GenericCartesianChart chartName="22-barchart" kind="bar" />
      </ViewCard>

      {/*** Bottom Left Card (12 cols, 5 rows span) ***/}
      <ViewCard id="Card-22-BL" span={[5, 12]} title="Pie Chart">
        <GenericCartesianChart chartName="22-piechart" kind="pie" />
      </ViewCard>

      {/*** Bottom Right Card (12 cols, 5 rows span) ***/}
      <ViewCard id="Card-22-BR" span={[5, 12]} title="Heatmap">
        <GenericHeatmap chartName="22-heatmap" />
      </ViewCard>
    </ViewPageShell>
  );
}
