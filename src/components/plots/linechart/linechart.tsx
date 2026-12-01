"use client";

import type {
  ChartPoint,
  LineChartBaseProps,
} from "../cartesianChartsSetup/base/cartesianChartBaseContracts";
import StandardCartesianChart, {
  type StandardOnlyChartProps,
} from "../cartesianChartsSetup/standard/StandardCartesianChart";

/**
 * Configuration contract for {@link LinechartComponent} (standard branch).
 *
 * @example
 * ```tsx
 * import { LineChart, LinechartProps } from "@/framework";
 *
 * const lineConfig = LinechartProps("monthly-climate-trend");
 * lineConfig.yDomain = [0, 100];
 *
 * <LineChart chartProps={lineConfig} />;
 * ```
 */
export interface LinechartProps
  extends LineChartBaseProps,
    StandardOnlyChartProps {}

/**
 * Creates a standard temporal/continuous line-chart configuration object.
 *
 * @param chartName - Stable chart/container identifier.
 * @param isDummyMode - Renders built-in demonstration records when `true`.
 * @param yDomain - Optional fixed numeric `[min, max]` extent for the Y axis.
 * @param isLinked - Enables cross-view selection highlights and interaction callbacks.
 * @param data - Optional externally prepared chart points.
 * @returns Standard line-chart props object ready for {@link LinechartComponent}.
 */
export function LinechartProps(
  chartName: string,
  isDummyMode = false,
  yDomain?: [number, number],
  isLinked = true,
  data?: ChartPoint[],
): LinechartProps {
  return {
    chartName,
    isDummyMode,
    yDomain,
    isLinked,
    data,
  };
}

/**
 * Standard temporal/continuous line chart backed by {@link StandardCartesianChart}.
 */
const LinechartComponent = ({ chartProps }: { chartProps: LinechartProps }) => (
  <StandardCartesianChart kind="line" {...chartProps} />
);

/** Default export for the standard line-chart component. */
export default LinechartComponent;
