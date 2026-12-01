"use client";

import React, { useMemo } from "react";
import type {
  BaseCartesianChartProps,
  ChartPoint,
} from "../cartesianChartsSetup/base/cartesianChartBaseContracts";
import StandardCartesianChart, {
  type StandardOnlyChartProps,
} from "../cartesianChartsSetup/standard/StandardCartesianChart";

/** Categorical input item accepted by {@link PieChartProps.data}. */
export type PieChartDatum = { name: string; value: number } | ChartPoint;

/**
 * Configuration contract for {@link PieChartComponent} (standard branch).
 *
 * @example
 * ```tsx
 * import { PieChart, PieChartProps } from "@/framework";
 *
 * const pieConfig = PieChartProps("serotype-piechart", [
 *   { name: "DENV-1", value: 120 },
 *   { name: "DENV-2", value: 85 },
 * ]);
 *
 * <PieChart chartProps={pieConfig} />;
 * ```
 */
export interface PieChartProps
  extends BaseCartesianChartProps,
    Omit<StandardOnlyChartProps, "data"> {
  /** Discrete category/value records or `ChartPoint[]`. @defaultValue [] */
  data?: PieChartDatum[];
}

/**
 * Creates a standard categorical pie-chart configuration object.
 *
 * @param chartName - Stable chart/container identifier.
 * @param data - Discrete category/value records or `ChartPoint[]`.
 * @param isDummyMode - Renders built-in demonstration records when `true`.
 * @param isLinked - Enables cross-view selection highlights and interaction callbacks.
 * @returns Standard pie-chart props object ready for {@link PieChartComponent}.
 */
export function PieChartProps(
  chartName: string,
  data: PieChartDatum[] = [],
  isDummyMode = false,
  isLinked = true,
): PieChartProps {
  return {
    chartName,
    data,
    isDummyMode,
    isLinked,
  };
}

function normalizePieData(items: PieChartDatum[] | undefined): ChartPoint[] | undefined {
  if (!items || items.length === 0) return undefined;
  return items.map((item, rowIndex) =>
    "x" in item
      ? item
      : {
          x: item.name,
          y: Number(item.value ?? 0),
          rowIndex,
        },
  );
}

/**
 * Standard categorical pie chart backed by {@link StandardCartesianChart}.
 */
const PieChartComponent = ({ chartProps }: { chartProps: PieChartProps }) => {
  const { data, ...forwardedProps } = chartProps;
  const normalizedData = useMemo(() => normalizePieData(data), [data]);

  return <StandardCartesianChart kind="pie" {...forwardedProps} data={normalizedData} />;
};

/** Default export for the standard pie-chart component. */
export default PieChartComponent;
