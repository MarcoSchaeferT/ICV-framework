"use client";

import React, { useMemo } from "react";
import { useLocale } from "next-intl";
import dummyData from "../../dummyData";
import type {
  ChartKind,
  ChartPoint,
  LineChartBaseProps,
  StatusMessage,
} from "../base/cartesianChartBaseContracts";
import { CartesianChartFrame } from "../base/CartesianChartFrame";

/**
 * Mode-specific props for standard (direct `data` or `isDummyMode`) cartesian/categorical charts.
 */
export interface StandardOnlyChartProps {
  /** Externally prepared chart points. */
  data?: ChartPoint[];
  /** Renders built-in demonstration records. @defaultValue false */
  isDummyMode?: boolean;
  /** Direct data-loading state forwarded from external fetch wrappers inside `interaction.tsx`. */
  isLoading?: boolean;
  /** Error from an external data or metadata request. */
  errorMessage?: string;
  /** Optional metric description displayed in tooltips when using external `data`. */
  featureDescription?: string;
}

/**
 * Props accepted by {@link StandardCartesianChart}.
 */
export interface StandardCartesianChartProps
  extends LineChartBaseProps,
    StandardOnlyChartProps {
  /** Selects the Recharts renderer (`"line"`, `"bar"`, or `"pie"`). */
  kind: ChartKind;
}

function mapDummyChartPoints(
  items: ReadonlyArray<{ name?: string; pv?: number; uv?: number }>,
): ChartPoint[] {
  return items.map((item, rowIndex) => ({
    x: item.name || `Item ${rowIndex + 1}`,
    y: Number(item.pv ?? item.uv ?? 0),
    rowIndex,
  }));
}

/**
 * Standard (normal) cartesian/categorical chart component driven directly by `data` or `isDummyMode`.
 * Uses the shared base Recharts frame (`CartesianChartFrame`) without importing any generic dataset-explorer logic.
 */
export default function StandardCartesianChart({
  kind,
  data: propData,
  isDummyMode = false,
  isLoading = false,
  errorMessage,
  xLabel = "",
  yLabel = "",
  featureDescription,
  ...restProps
}: StandardCartesianChartProps) {
  const locale = useLocale() || "en";
  const chartData = useMemo<ChartPoint[]>(
    () => (isDummyMode ? mapDummyChartPoints(dummyData) : (propData ?? [])),
    [isDummyMode, propData],
  );
  let statusMessage: StatusMessage | null = null;
  if (errorMessage) {
    statusMessage = { tone: "error", text: errorMessage };
  } else if (!isLoading && chartData.length === 0) {
    statusMessage = { tone: "muted", text: "No data available." };
  }

  return (
    <CartesianChartFrame
      {...restProps}
      kind={kind}
      locale={locale}
      chartData={chartData}
      xLabel={xLabel}
      yLabel={yLabel}
      xDescription={xLabel || "Category"}
      yDescription={featureDescription || yLabel || "Value"}
      isNumericX={false}
      isBusy={isLoading}
      statusMessage={statusMessage}
    />
  );
}
