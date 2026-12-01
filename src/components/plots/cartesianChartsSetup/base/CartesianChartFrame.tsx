"use client";

import React, { useEffect, useMemo } from "react";
import { ResponsiveContainer } from "recharts";
import {
  LoadingSpinnerAnimation,
  useLoadingTask,
} from "../../maps/utils/loadingSpinner";
import {
  normalizeSelectedXval,
  type ChartKind,
  type ChartPoint,
  type ChartViewRenderArgs,
  type LineChartBaseProps,
  type StatusMessage,
} from "./cartesianChartBaseContracts";
import { BaseCartesianTooltip, ChartStatusBanner } from "./CartesianChartShared";
import { renderBarChart } from "./BarChartRenderer";
import { renderLineChart } from "./LineChartRenderer";
import { renderPieChart } from "./PieChartRenderer";

const CHART_RENDERERS: Record<
  ChartKind,
  (args: ChartViewRenderArgs) => React.ReactElement
> = {
  pie: renderPieChart,
  line: renderLineChart,
  bar: renderBarChart,
};

/** Props accepted by {@link CartesianChartFrame}. */
export interface CartesianChartFrameProps extends LineChartBaseProps {
  kind: ChartKind;
  locale: string;
  chartData: ChartPoint[];
  xDescription: string;
  yDescription: string;
  isNumericX: boolean;
  isBusy: boolean;
  statusMessage: StatusMessage | null;
  toolbarSlot?: React.ReactNode;
}

/**
 * Shared responsive frame handling spinner synchronization, tooltip creation, status banners,
 * and Recharts renderer dispatch for both `StandardCartesianChart` and `GenericCartesianChart`.
 */
export function CartesianChartFrame({
  kind,
  chartName,
  locale,
  chartData,
  xLabel = "",
  yLabel = "",
  xDescription,
  yDescription,
  isNumericX,
  yDomain,
  xTickFormatter,
  isBusy,
  statusMessage,
  toolbarSlot,
  isLinked = true,
  selectedXval,
  onClickEvent,
  onHoverEvent,
}: CartesianChartFrameProps) {
  const { start: startLoading, stop: stopLoading } = useLoadingTask(
    `${chartName} data`,
  );
  useEffect(() => {
    if (isBusy) startLoading();
    else stopLoading();
  }, [isBusy, startLoading, stopLoading]);

  const normalizedSelectedXval = normalizeSelectedXval(selectedXval);

  const tooltipContent = useMemo(
    () => (
      <BaseCartesianTooltip
        chartName={chartName}
        locale={locale}
        xDescription={xDescription}
        yDescription={yDescription}
      />
    ),
    [chartName, locale, xDescription, yDescription],
  );

  return (
    <div className="relative flex size-full min-h-0 flex-col gap-0.5">
      <LoadingSpinnerAnimation />
      {toolbarSlot}

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {statusMessage ? (
          <ChartStatusBanner message={statusMessage} />
        ) : (
          <div className="absolute inset-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} debounce={50}>
              {CHART_RENDERERS[kind]({
                chartData,
                tooltipContent,
                locale,
                xLabel,
                yLabel,
                isNumericX,
                yDomain,
                xTickFormatter,
                isLinked,
                selectedXval: normalizedSelectedXval,
                onClickEvent,
                onHoverEvent,
              })}
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
