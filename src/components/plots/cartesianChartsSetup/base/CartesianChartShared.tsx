"use client";

import React from "react";
import { YAxis } from "recharts";
import { StandardTooltip } from "../../maps/helpers";
import { formatChartValue } from "../../shared/formatChartValue";
import {
  type ChartPoint,
  type StatusMessage,
} from "./cartesianChartBaseContracts";

/** Renders empty, loading-fallback, or error feedback centered inside the chart frame. */
export function ChartStatusBanner({ message }: { message: StatusMessage }) {
  const toneClass =
    message.tone === "error"
      ? "px-4 text-center text-red-600"
      : "px-4 text-center text-slate-500";
  return (
    <div className={`flex size-full items-center justify-center text-sm ${toneClass}`}>
      {message.text}
    </div>
  );
}

/** Shared Recharts vertical axis element for cartesian charts. */
export function SharedYAxis({
  yLabel,
  yDomain,
  width = 70,
  tickFontSize = 11,
  labelFontSize = 14,
  labelOffset,
  tickFormatter,
}: {
  yLabel: string;
  yDomain?: [number, number];
  width?: number | "auto";
  tickFontSize?: number;
  labelFontSize?: number;
  labelOffset?: number;
  tickFormatter?: (value: number | string) => string;
}) {
  const label =
    yLabel.trim().length > 0
      ? {
          value: yLabel,
          angle: -90,
          position: "insideLeft" as const,
          offset: labelOffset,
          style: { textAnchor: "middle" as const },
          fontSize: labelFontSize,
        }
      : undefined;

  return (
    <YAxis
      tick={{ fontSize: tickFontSize }}
      width={width}
      domain={yDomain}
      tickFormatter={tickFormatter}
      label={label}
    />
  );
}

interface BaseCartesianTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ChartPoint }>;
  chartName: string;
  locale: string;
  xDescription: string;
  yDescription: string;
}

/** Shared base tooltip component rendered by both standard and generic cartesian charts. */
export function BaseCartesianTooltip({
  active,
  payload,
  chartName,
  locale,
  xDescription,
  yDescription,
}: BaseCartesianTooltipProps) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;

  return (
    <StandardTooltip
      chartId={`${chartName}-tooltip`}
      compact
      value={formatChartValue(point.y, locale)}
      description={yDescription || "Value"}
      secondarySection={{
        value: formatChartValue(point.x, locale),
        description: xDescription || "Category",
      }}
      rows={[]}
    />
  );
}
