"use client";

import React from "react";
import type {
  CartesianAxisProps,
  ChartPoint,
} from "../cartesianChartsSetup/base/cartesianChartBaseContracts";
import StandardCartesianChart, {
  type StandardOnlyChartProps,
} from "../cartesianChartsSetup/standard/StandardCartesianChart";

/**
 * Configuration contract for {@link BarchartComponent} (standard branch).
 *
 * @example
 * ```tsx
 * import { BarChart, BarchartProps } from "@/framework";
 *
 * const barConfig = BarchartProps("regional-incidence-barchart");
 * barConfig.onClickEvent = (point) => console.log(point.x, point.y);
 *
 * <BarChart chartProps={barConfig} />;
 * ```
 */
export interface BarchartProps
  extends CartesianAxisProps,
    StandardOnlyChartProps {}

/**
 * Creates a standard bar-chart configuration object matching the framework's props-builder pattern.
 *
 * @param chartName - Stable chart/container identifier.
 * @param isDummyMode - Renders built-in demonstration records when `true`.
 * @param isLinked - Enables cross-view selection highlights and interaction callbacks.
 * @param data - Optional externally prepared chart points.
 * @returns Standard bar-chart props object ready for {@link BarchartComponent}.
 */
export function BarchartProps(
  chartName: string,
  isDummyMode = false,
  isLinked = true,
  data?: ChartPoint[],
): BarchartProps {
  return {
    chartName,
    isDummyMode,
    isLinked,
    data,
  };
}

/**
 * Standard categorical/numeric bar chart backed by {@link StandardCartesianChart}.
 */
const BarchartComponent = ({ chartProps }: { chartProps: BarchartProps }) => (
  <StandardCartesianChart kind="bar" {...chartProps} />
);

/** Default export for the standard bar-chart component. */
export default BarchartComponent;
