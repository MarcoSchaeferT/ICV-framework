import React from 'react';
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import GenericCartesianChart from '@/components/plots/cartesianChartsSetup/generic/GenericCartesianChart';
import GenericHeatmap from '@/components/plots/heatmap/generic/GenericHeatmap';

const isSWAPY = true;

/**
 * 1-2-1 Columns Vis. Interface Grid Layout Template Page.
 *
 * @returns 1-2-1 vertical grid layout with interactive Swapy cards and a right sidebar chart registry.
 *
 * @remarks
 * Renders a full-width header card (`colSpan: 24`, `rowSpan: 3`), two split middle cards (`colSpan: 12` each, `rowSpan: 4`),
 * and a full-width footer card (`colSpan: 24`, `rowSpan: 3`).
 * A collapsible right sidebar provides a registry of chart preview cards that can be dragged into
 * the main grid via Swapy.
 *
 * @example
 * ```tsx
 * // Route: /[locale]/home/layoutTemplates/1_2_1_Columns
 * export default function Page121Columns() { ... }
 * ```
 */
export default function Page121Columns() {
  return (
    <ViewPageShell sidebarPageId="121" swapyEnabled={isSWAPY}>
      {/*** Top Row (1 card, 24 cols, 3 rows span) ***/}
      <ViewCard id="Card-121-Top" span={[3, 24]} title="Line Chart">
        <GenericCartesianChart chartName="121-top-linechart" kind="line" />
      </ViewCard>

      {/*** Middle Row Left (12 cols, 4 rows span) ***/}
      <ViewCard id="Card-121-Mid1" span={[4, 12]} title="Bar Chart">
        <GenericCartesianChart chartName="121-mid-barchart" kind="bar" />
      </ViewCard>

      {/*** Middle Row Right (12 cols, 4 rows span) ***/}
      <ViewCard id="Card-121-Mid2" span={[4, 12]} title="Pie Chart">
        <GenericCartesianChart chartName="121-mid-piechart" kind="pie" />
      </ViewCard>

      {/*** Bottom Row (1 card, 24 cols, 3 rows span) ***/}
      <ViewCard id="Card-121-Bot" span={[3, 24]} title="Heatmap">
        <GenericHeatmap chartName="121-bot-heatmap" />
      </ViewCard>
    </ViewPageShell>
  );
}
