"use client";

import {
  HeatmapBaseCanvas,
  type BaseHeatmapProps,
  type HeatmapColorScheme,
  type HeatmapDatum,
} from "../base/heatmapBaseRenderer";
import { DUMMY_HEATMAP_DATA } from "./standardHeatmapHelpers";

/**
 * Props accepted by {@link StandardHeatmapComponent} when rendering prepared `data` or `isDummyMode`.
 * Extends {@link BaseHeatmapProps} without any generic dataset-explorer dependencies.
 */
export interface StandardHeatmapProps extends BaseHeatmapProps {
  /** Direct 2D cell array. */
  data?: HeatmapDatum[];
  /** Uses bundled demonstration data. @defaultValue false */
  isDummyMode?: boolean;
}

/**
 * Creates a standard D3 heatmap configuration object.
 *
 * @param chartName - Stable chart/container identifier.
 * @param isDummyMode - Renders built-in demonstration matrix cells when `true`.
 * @param isLinked - Enables cross-view selection highlights and cell click/hover callbacks.
 * @param data - Optional externally prepared 2D matrix cells (`HeatmapDatum[]`).
 * @param colorScheme - D3 sequential or diverging color scale key.
 * @returns Standard heatmap props object ready for {@link Heatmap}.
 */
export function StandardHeatmapProps(
  chartName: string,
  isDummyMode = false,
  isLinked = true,
  data?: HeatmapDatum[],
  colorScheme: HeatmapColorScheme = "interpolateMagma",
): StandardHeatmapProps {
  return {
    chartName,
    isDummyMode,
    isLinked,
    data,
    colorScheme,
  };
}

/**
 * Standard D3.js heatmap driven directly by `data` or `isDummyMode`.
 * Uses the shared base canvas (`HeatmapBaseCanvas`) without importing any generic dataset-explorer logic.
 */
export const StandardHeatmapComponent = ({
  chartProps,
}: {
  chartProps: StandardHeatmapProps;
}) => {
  const {
    data: propData,
    isDummyMode = false,
    xLabel,
    yLabel,
    valueLabel,
    ...canvasProps
  } = chartProps;

  const cells = propData ?? (isDummyMode ? DUMMY_HEATMAP_DATA : []);

  return (
    <HeatmapBaseCanvas
      {...canvasProps}
      cells={cells}
      xLabel={xLabel ?? (isDummyMode ? "Cluster ID" : "x")}
      yLabel={yLabel ?? (isDummyMode ? "Ligand ID" : "y")}
      valueLabel={valueLabel ?? (isDummyMode ? "Score / Energy" : "value")}
      emptyMessage={cells.length === 0 ? "No valid 2D heatmap data available." : null}
    />
  );
};

export default StandardHeatmapComponent;
