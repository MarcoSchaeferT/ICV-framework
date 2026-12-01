"use client";

import React from "react";
import { Legend, Pie, PieChart, Sector, Tooltip, type PieSectorShapeProps } from "recharts";
import {
  PIE_CHART_MARGIN,
  PIE_COLORS,
  SELECTED_SERIES_COLOR,
  isChartPointSelected,
  type ChartPoint,
  type ChartViewRenderArgs,
} from "./cartesianChartBaseContracts";

interface StyledPieDatum extends ChartPoint {
  fill: string;
  stroke?: string;
  strokeWidth?: number;
}

function renderPieSector(
  { isActive, ...sectorProps }: PieSectorShapeProps,
  isLinked: boolean,
): React.ReactElement {
  return (
    <g style={{ cursor: isLinked ? "pointer" : "default" }}>
      <Sector {...sectorProps} />
      {isActive ? (
        <Sector
          {...sectorProps}
          fill="rgba(255, 255, 255, 0.22)"
          stroke="#ffffff"
          strokeWidth={2}
          pointerEvents="none"
          style={{ filter: "drop-shadow(0 0 4px rgba(255, 255, 255, 0.75))" }}
        />
      ) : null}
    </g>
  );
}

/** Builds the Recharts `<PieChart>` tree for `kind="pie"`. */
export function renderPieChart({
  chartData,
  tooltipContent,
  isLinked,
  selectedXval,
  onClickEvent,
  onHoverEvent,
}: ChartViewRenderArgs): React.ReactElement {
  const styledData: StyledPieDatum[] = chartData.map((entry, index) => {
    const isSelected = isChartPointSelected(entry.x, isLinked, selectedXval);
    return {
      ...entry,
      fill: isSelected ? SELECTED_SERIES_COLOR : PIE_COLORS[index % PIE_COLORS.length],
      stroke: isSelected ? "#0f172a" : undefined,
      strokeWidth: isSelected ? 2 : undefined,
    };
  });
  const emitPiePoint =
    (handler?: (point: ChartPoint) => void) => (_data: unknown, index: number) => {
      if (!isLinked || !handler) return;
      const point = chartData[index];
      if (point) handler(point);
    };

  return (
    <PieChart margin={PIE_CHART_MARGIN}>
      <Pie
        data={styledData}
        dataKey="y"
        nameKey="x"
        cx="50%"
        cy="48%"
        innerRadius="42%"
        outerRadius="78%"
        paddingAngle={styledData.length <= 25 ? 2 : 0}
        shape={(sectorProps: PieSectorShapeProps) => renderPieSector(sectorProps, isLinked)}
        onClick={emitPiePoint(onClickEvent)}
        onMouseEnter={emitPiePoint(onHoverEvent)}
        onMouseLeave={() => {
          if (isLinked) onHoverEvent?.(null);
        }}
      />
      <Tooltip content={tooltipContent} cursor={{ fill: "rgba(255, 255, 255, 0.08)" }} />
      {styledData.length <= 20 && <Legend verticalAlign="bottom" height={28} iconType="circle" />}
    </PieChart>
  );
}
