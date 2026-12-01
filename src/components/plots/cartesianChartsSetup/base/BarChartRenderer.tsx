"use client";

import React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Rectangle,
  Tooltip,
  XAxis,
  type BarShapeProps,
} from "recharts";
import {
  DEFAULT_BAR_COLOR,
  SELECTED_SERIES_COLOR,
  createCartesianMouseHandlers,
  isChartPointSelected,
  type ChartPoint,
  type xValSelection,
  type ChartViewRenderArgs,
} from "./cartesianChartBaseContracts";
import { formatChartValue } from "../../shared/formatChartValue";
import { SharedYAxis } from "./CartesianChartShared";

function renderBarShape(
  barProps: BarShapeProps,
  isLinked: boolean,
  selectedXval?: xValSelection,
): React.ReactElement {
  const entry = barProps.payload as ChartPoint | undefined;
  const isSelected =
    entry !== undefined &&
    isChartPointSelected(entry.x, isLinked, selectedXval);

  return (
    <Rectangle
      {...barProps}
      fill={isSelected ? SELECTED_SERIES_COLOR : DEFAULT_BAR_COLOR}
      style={{ cursor: isLinked ? "pointer" : "default" }}
    />
  );
}

/** Builds the Recharts `<BarChart>` tree for `kind="bar"`. */
export function renderBarChart({
  chartData,
  tooltipContent,
  locale,
  xLabel,
  yLabel,
  yDomain,
  xTickFormatter,
  isLinked,
  selectedXval,
  onClickEvent,
  onHoverEvent,
}: ChartViewRenderArgs): React.ReactElement {
  const hasXLabel = xLabel.trim().length > 0;
  const mouseHandlers = createCartesianMouseHandlers({
    chartData,
    isLinked,
    onClickEvent,
    onHoverEvent,
  });

  const margin = {
    top: 16,
    right: 18,
    left: 4,
    bottom:  4,
  };
  const labelFontSize = 14;
  const tickFontSize = 12;

  return (
    <BarChart
      data={chartData}
      margin={margin}
      {...mouseHandlers}
    >
      <CartesianGrid strokeDasharray="3 3" />
      <XAxis
        dataKey="x"
        type="category"
        tick={{ fontSize: tickFontSize }}
        tickFormatter={xTickFormatter}
        interval={xTickFormatter ? 0 : undefined}
        minTickGap={xTickFormatter ? 2 : 12}
        height="auto"
        label={
          hasXLabel
            ? { value: xLabel, position: "insideBottom", offset: 8, fontSize: labelFontSize }
            : undefined
        }
      />
      <SharedYAxis
        yLabel={yLabel}
        yDomain={yDomain}
        width="auto"
        tickFontSize={tickFontSize}
        labelFontSize={labelFontSize}
        labelOffset={18}
        tickFormatter={(value) => formatChartValue(value, locale)}
       />
      <Tooltip content={tooltipContent} cursor={{ fill: "rgba(255, 255, 255, 0.08)" }} />
      <Bar
        dataKey="y"
        name={yLabel}
        fill={DEFAULT_BAR_COLOR}
        shape={(barProps: BarShapeProps) =>
          renderBarShape(barProps, isLinked, selectedXval)
        }
      />
    </BarChart>
  );
}
