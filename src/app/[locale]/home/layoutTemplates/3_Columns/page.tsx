import React from 'react';
import { ViewPageShell, ViewCard } from '@/components/layout/ViewComposition';
import GenericCartesianChart from '@/components/plots/cartesianChartsSetup/generic/GenericCartesianChart';

const isSWAPY = true;

/**
 * 3 Columns Vis. Interface Grid Layout Template Page.
 *
 * @returns 3-column vertical grid layout with interactive Swapy cards and a right sidebar chart registry.
 *
 * @remarks
 * Renders 3 equal-width vertical column slots in the 24-column grid system (`colSpan: 8` per card, `rowSpan: 9`).
 * A collapsible right sidebar provides a registry of chart preview cards that can be dragged into
 * the main grid via Swapy. The sidebar and main grid share a common Swapy container so that
 * cross-container drag-and-drop works seamlessly.
 *
 * @example
 * ```tsx
 * // Route: /[locale]/home/layoutTemplates/3_Columns
 * export default function Page3Columns() { ... }
 * ```
 */
export default function Page3Columns() {
  return (
    <ViewPageShell sidebarPageId="3col" swapyEnabled={isSWAPY}>
      {/*** Grid Column 1 (8 cols, 9 rows span) ***/}
      <ViewCard id="Card-Col1" span={[9, 8]} title="Line Chart">
        <GenericCartesianChart chartName="3col-linechart" kind="line" />
      </ViewCard>

      {/*** Grid Column 2 (8 cols, 9 rows span) ***/}
      <ViewCard id="Card-Col2" span={[9, 8]} title="Bar Chart">
        <GenericCartesianChart chartName="3col-barchart" kind="bar" />
      </ViewCard>

      {/*** Grid Column 3 (8 cols, 9 rows span) ***/}
      <ViewCard id="Card-Col3" span={[9, 8]} title="Pie Chart">
        <GenericCartesianChart chartName="3col-piechart" kind="pie" />
      </ViewCard>
    </ViewPageShell>
  );
}
