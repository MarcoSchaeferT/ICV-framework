"use client";

import React from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, Tooltip, XAxis } from "recharts";
import {
  DEFAULT_LINE_COLOR,
  createCartesianMouseHandlers,
  type ChartViewRenderArgs,
} from "./cartesianChartBaseContracts";
import { formatChartValue } from "../../shared/formatChartValue";
import { SharedYAxis } from "./CartesianChartShared";

/** Builds the Recharts `<LineChart>` tree for `kind="line"`. */
export function renderLineChart({
  chartData,
  tooltipContent,
  locale,
  xLabel,
  yLabel,
  isNumericX,
  yDomain,
  xTickFormatter,
  selectedXval,
  isLinked,
  onClickEvent,
  onHoverEvent,
}: ChartViewRenderArgs): React.ReactElement {
  const isAngledTicks = !isNumericX && !xTickFormatter && chartData.length > 0 && chartData.length <= 24;
  const hasXLabel = xLabel.trim().length > 0;

  const chartMargins = {
    top: 24,
    right: 14,
    left: 0,
    bottom: 4,
  };

  const labelFontSize = 12;
  const tickFontSize = 12;

  return (
    <LineChart
      data={chartData}
      margin={chartMargins}
      {...createCartesianMouseHandlers({
        chartData,
        isLinked,
        onClickEvent,
        onHoverEvent,
      })}
    >
      <CartesianGrid strokeDasharray="3 3" />
      <XAxis
        dataKey="x"
        type={isNumericX ? "number" : "category"}
        domain={isNumericX ? ["dataMin", "dataMax"] : undefined}
        tick={{ fontSize: tickFontSize }}
        tickMargin={4}
        tickFormatter={xTickFormatter}
        interval={isNumericX ? "preserveStartEnd" : "equidistantPreserveStart"}
        angle={isAngledTicks ? -45 : 0}
        textAnchor={isAngledTicks ? "end" : undefined}
        minTickGap={isAngledTicks ? 6 : 16}
        height="auto"
        label={
          hasXLabel
            ? { value: xLabel, position: "insideBottom", offset: 4, fontSize: labelFontSize }
            : undefined
        }
      />
      <SharedYAxis
        yLabel={yLabel}
        yDomain={yDomain}
        width="auto"
        tickFontSize={tickFontSize}
        labelFontSize={labelFontSize}
        labelOffset={15}
        tickFormatter={(value) => formatChartValue(value, locale)}
      />
      <Tooltip
        content={tooltipContent}
        cursor={{ stroke: "rgba(99, 102, 241, 0.45)", strokeWidth: 1 }}
      />
      <Line
        type="monotone"
        dataKey="y"
        name={yLabel}
        stroke={DEFAULT_LINE_COLOR}
        strokeWidth={2.5}
        dot={chartData.length < 250 ? { r: 2.5 } : false}
        activeDot={{ r: 5 }}
      />
      {selectedXval && (
        <ReferenceLine
          x={selectedXval.x}
          stroke="#f97316"
          strokeWidth={2}
          strokeDasharray="4 4"
          label={
            selectedXval.label
              ? { value: selectedXval.label, position: "top", fill: "#f97316", fontSize: 13 }
              : undefined
          }
        />
      )}
    </LineChart>
  );
}
