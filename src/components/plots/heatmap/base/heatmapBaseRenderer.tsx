"use client";

import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import * as d3 from "d3";
import { useLocale } from "next-intl";
import {
  ComposedChart,
  ResponsiveContainer,
  XAxis,
  YAxis,
  usePlotArea,
} from "recharts";
import {
  getHeatmapColorInterpolator,
  type HeatmapColorScheme,
} from "../../colorMaps";
import { StandardTooltip } from "../../maps/helpers";
import {
  LoadingSpinnerAnimation,
  useLoadingTask,
} from "../../maps/utils/loadingSpinner";
import { formatChartValue } from "../../shared/formatChartValue";

export {
  getHeatmapColorInterpolator,
  type HeatmapColorScheme,
};

const AXIS_TICK_STYLE = { fontSize: 11 } as const;
const Y_AXIS_LABEL_STYLE = { textAnchor: "middle" as const };

// ============================================================================
// 1. Base Heatmap Contracts
// ============================================================================

/** Single 2D matrix cell consumed by heatmap components. */
export interface HeatmapDatum {
  /** Horizontal category, cluster, or residue key. */
  x: string | number;
  /** Vertical category, ligand, or residue key. */
  y: string | number;
  /** Numeric cell intensity or score. */
  value: number;
  /** Optional stable cell identifier. */
  id?: string;
  /** Optional supplementary attributes attached to the cell. */
  meta?: Record<string, unknown>;
}

/** Cell payload emitted by heatmap click/hover callbacks (`null` when cleared or on pointer leave). */
export type HeatmapInteractionEvent = HeatmapDatum | null;

/** Shared base props extended by both `StandardHeatmapProps` and `GenericHeatmapProps`. */
export interface BaseHeatmapProps {
  /** Stable chart/container identifier. */
  chartName: string;
  /** Optional display label for the X axis. */
  xLabel?: string;
  /** Optional display label for the Y axis. */
  yLabel?: string;
  /** Optional display label for the color-scale legend and tooltip metric. */
  valueLabel?: string;
  /**
   * Controls whether the heatmap participates in cross-view linking
   * (`selectedCell` sync and `onClickEvent`/`onHoverEvent` callbacks).
   * @defaultValue true
   */
  isLinked?: boolean;
  /** Sequential or diverging D3 color scheme. @defaultValue "interpolateMagma" */
  colorScheme?: HeatmapColorScheme;
  /** Optional fixed `[min, max]` domain for the color scale. */
  valueDomain?: [number, number];
  /** Renders the horizontal D3 gradient legend above the matrix. @defaultValue true */
  showColorLegend?: boolean;
  /** Band-scale inner padding between cells (`0..0.4`). @defaultValue 0.08 */
  cellPadding?: number;
  /** Optional controlled selected cell coordinates (`{ x, y }`, active when `isLinked` is `true`). */
  selectedCell?: { x: string | number; y: string | number } | null;
  /** External click handler invoked with the selected cell or `null` when deselected. */
  onClickEvent?: (cell: HeatmapDatum | null) => void;
  /** External hover handler invoked with the hovered cell or `null` on pointer leave. */
  onHoverEvent?: (cell: HeatmapDatum | null) => void;
}

/** Builds a composite key identifying one `(x, y)` heatmap cell. */
export function heatmapCellKey(x: string | number, y: string | number): string {
  return `${String(x)}__${String(y)}`;
}

// ============================================================================
// 2. Fast O(1) DOM Cell Highlight Helpers
// ============================================================================

function syncCellStroke(rect: Element): void {
  if (rect.hasAttribute("data-selected")) {
    rect.setAttribute("stroke", "#0f172a");
    rect.setAttribute("stroke-width", "2");
  } else if (rect.hasAttribute("data-hovered")) {
    rect.setAttribute("stroke", "#334155");
    rect.setAttribute("stroke-width", "1.5");
  } else {
    rect.setAttribute("stroke", "transparent");
    rect.setAttribute("stroke-width", "1");
  }
}

function updateCellHighlight(
  containerEl: Element,
  kind: "selected" | "hovered",
  activeKey: string | null,
): void {
  const attr = `data-${kind}`;
  containerEl.setAttribute(`${attr}-key`, activeKey ?? "");

  for (const prev of containerEl.querySelectorAll(`rect.heatmap-cell[${attr}="true"]`)) {
    if (prev.getAttribute("data-cell-key") !== activeKey) {
      prev.removeAttribute(attr);
      syncCellStroke(prev);
    }
  }

  if (activeKey) {
    const next = containerEl.querySelector(
      `rect.heatmap-cell[data-cell-key="${CSS.escape(activeKey)}"]`,
    );
    if (next) {
      next.setAttribute(attr, "true");
      syncCellStroke(next);
    }
  }
}

/** Updates selection strokes in-place on rendered heatmap cells in O(1) without rebuilding the SVG. */
export function updateHeatmapSelectionStroke(
  containerEl: Element,
  activeSelectedKey: string | null,
): void {
  updateCellHighlight(containerEl, "selected", activeSelectedKey);
}

/** Updates hover strokes in-place on rendered heatmap cells in O(1) without rebuilding the SVG. */
export function updateHeatmapHoverStroke(
  containerEl: Element,
  activeHoveredKey: string | null,
): void {
  updateCellHighlight(containerEl, "hovered", activeHoveredKey);
}

// ============================================================================
// 3. D3 Matrix Cell Layer & Isolated Tooltip Overlay
// ============================================================================

interface HeatmapTooltipApi {
  show: (cell: HeatmapDatum, event: MouseEvent) => void;
  move: (event: MouseEvent) => void;
  hide: () => void;
}

interface HeatmapInteractionState {
  activeSelectedKey: string | null;
  isLinked: boolean;
  onClickEvent?: (cell: HeatmapDatum | null) => void;
  onHoverEvent?: (cell: HeatmapDatum | null) => void;
}

function appendColorLegend(
  root: d3.Selection<SVGGElement, unknown, null, undefined>,
  {
    gradientId,
    interpolator,
    minVal,
    maxVal,
    plotX,
    innerWidth,
    valueLabel,
  }: {
    gradientId: string;
    interpolator: (t: number) => string;
    minVal: number;
    maxVal: number;
    plotX: number;
    innerWidth: number;
    valueLabel: string;
  },
): void {
  const gradient = root
    .append("defs")
    .append("linearGradient")
    .attr("id", gradientId)
    .attr("x1", "0%")
    .attr("x2", "100%")
    .attr("y1", "0%")
    .attr("y2", "0%");

  const stops = 12;
  for (let i = 0; i <= stops; i++) {
    const t = i / stops;
    gradient
      .append("stop")
      .attr("offset", `${t * 100}%`)
      .attr("stop-color", interpolator(t));
  }

  const legendWidth = Math.min(200, Math.max(90, innerWidth * 0.55));
  const legendHeight = 8;
  const legendGroup = root
    .append("g")
    .attr("transform", `translate(${plotX + innerWidth - legendWidth},12)`);

  if (valueLabel) {
    legendGroup
      .append("text")
      .attr("x", 0)
      .attr("y", -3)
      .attr("fill", "currentColor")
      .attr("font-size", 10)
      .attr("font-weight", 600)
      .text(valueLabel);
  }

  legendGroup
    .append("rect")
    .attr("width", legendWidth)
    .attr("height", legendHeight)
    .attr("rx", 2)
    .style("fill", `url(#${gradientId})`);

  const legendScale = d3.scaleLinear().domain([minVal, maxVal]).range([0, legendWidth]);
  legendGroup
    .append("g")
    .attr("transform", `translate(0,${legendHeight})`)
    .call(d3.axisBottom(legendScale).ticks(4).tickSize(3))
    .call((g) => g.select(".domain").remove())
    .selectAll("text")
    .attr("font-size", 9);
}

interface D3HeatmapPlotLayerProps {
  cells: HeatmapDatum[];
  xDomain: string[];
  yDomain: string[];
  valueLabel: string;
  colorScheme: HeatmapColorScheme;
  valueDomain?: [number, number];
  showColorLegend: boolean;
  cellPadding: number;
  gradientId: string;
  hostRef: React.RefObject<HTMLDivElement | null>;
  tooltipApiRef: React.RefObject<HeatmapTooltipApi | null>;
  interactionRef: React.RefObject<HeatmapInteractionState>;
}

function D3HeatmapPlotLayer({
  cells,
  xDomain,
  yDomain,
  valueLabel,
  colorScheme,
  valueDomain,
  showColorLegend,
  cellPadding,
  gradientId,
  hostRef,
  tooltipApiRef,
  interactionRef,
}: D3HeatmapPlotLayerProps) {
  const plotArea = usePlotArea();
  const plotX = plotArea?.x;
  const plotY = plotArea?.y;
  const innerWidth = plotArea?.width;
  const innerHeight = plotArea?.height;
  const groupRef = useRef<SVGGElement>(null);

  useEffect(() => {
    const groupEl = groupRef.current;
    if (
      !groupEl ||
      plotX === undefined ||
      plotY === undefined ||
      innerWidth === undefined ||
      innerHeight === undefined
    ) {
      return;
    }

    const root = d3.select(groupEl);
    root.selectAll("*").remove();

    if (innerWidth < 10 || innerHeight < 10 || cells.length === 0) return;

    const clampedPadding = Math.max(0, Math.min(0.4, cellPadding));
    const xScale = d3
      .scaleBand<string>()
      .domain(xDomain)
      .range([0, innerWidth])
      .paddingInner(clampedPadding);

    const yScale = d3
      .scaleBand<string>()
      .domain(yDomain)
      .range([0, innerHeight])
      .paddingInner(clampedPadding);

    const [extentMin, extentMax] = d3.extent(cells, (d) => d.value);
    const minVal = valueDomain ? valueDomain[0] : (extentMin ?? 0);
    const rawMaxVal = valueDomain ? valueDomain[1] : (extentMax ?? 1);
    const maxVal = rawMaxVal === minVal ? minVal + 1 : rawMaxVal;

    const interpolator = getHeatmapColorInterpolator(colorScheme);
    const colorScale = d3.scaleSequential(interpolator).domain([minVal, maxVal]);

    if (showColorLegend) {
      appendColorLegend(root, {
        gradientId,
        interpolator,
        minVal,
        maxVal,
        plotX,
        innerWidth,
        valueLabel,
      });
    }

    const grid = root.append("g").attr("transform", `translate(${plotX},${plotY})`);
    grid
      .append("rect")
      .attr("width", innerWidth)
      .attr("height", innerHeight)
      .attr("rx", 4)
      .attr("fill", "rgba(148, 163, 184, 0.14)");

    const cellWidth = Math.max(1, xScale.bandwidth());
    const cellHeight = Math.max(1, yScale.bandwidth());
    const hostOrGroup = hostRef.current ?? groupEl;

    grid
      .selectAll<SVGRectElement, HeatmapDatum>("rect.heatmap-cell")
      .data(cells, (d) => d.id ?? heatmapCellKey(d.x, d.y))
      .join("rect")
      .attr("class", "heatmap-cell")
      .attr("data-cell-key", (d) => heatmapCellKey(d.x, d.y))
      .attr("x", (d) => xScale(String(d.x)) ?? 0)
      .attr("y", (d) => yScale(String(d.y)) ?? 0)
      .attr("width", cellWidth)
      .attr("height", cellHeight)
      .attr("rx", Math.min(3, Math.min(cellWidth, cellHeight) * 0.15))
      .attr("fill", (d) => colorScale(d.value))
      .attr("stroke", "transparent")
      .attr("stroke-width", 1)
      .style("cursor", "pointer")
      .on("mouseenter", (event: MouseEvent, d) => {
        updateHeatmapHoverStroke(hostOrGroup, heatmapCellKey(d.x, d.y));
        tooltipApiRef.current?.show(d, event);
        if (interactionRef.current.isLinked) {
          interactionRef.current.onHoverEvent?.(d);
        }
      })
      .on("mousemove", (event: MouseEvent) => {
        tooltipApiRef.current?.move(event);
      })
      .on("mouseleave", () => {
        updateHeatmapHoverStroke(hostOrGroup, null);
        tooltipApiRef.current?.hide();
        if (interactionRef.current.isLinked) {
          interactionRef.current.onHoverEvent?.(null);
        }
      })
      .on("click", (event: MouseEvent, d) => {
        event.stopPropagation();
        const key = heatmapCellKey(d.x, d.y);
        const currentSelected =
          hostRef.current?.getAttribute("data-selected-key") ||
          interactionRef.current.activeSelectedKey;
        const nextCell = currentSelected === key ? null : d;
        const nextKey = nextCell ? key : null;
        interactionRef.current.activeSelectedKey = nextKey;
        updateHeatmapSelectionStroke(hostOrGroup, nextKey);
        if (interactionRef.current.isLinked) {
          interactionRef.current.onClickEvent?.(nextCell);
        }
      });

    updateHeatmapSelectionStroke(
      hostOrGroup,
      hostRef.current?.getAttribute("data-selected-key") ||
        interactionRef.current.activeSelectedKey,
    );
    updateHeatmapHoverStroke(
      hostOrGroup,
      hostRef.current?.getAttribute("data-hovered-key") || null,
    );
  }, [
    plotX,
    plotY,
    innerWidth,
    innerHeight,
    cells,
    xDomain,
    yDomain,
    valueLabel,
    colorScheme,
    valueDomain,
    showColorLegend,
    cellPadding,
    gradientId,
    hostRef,
    tooltipApiRef,
    interactionRef,
  ]);

  return <g ref={groupRef} className="recharts-d3-heatmap-layer" />;
}

function HeatmapTooltipOverlay({
  chartName,
  locale,
  xLabel,
  yLabel,
  valueLabel,
  hostRef,
  tooltipApiRef,
}: {
  chartName: string;
  locale: string;
  xLabel: string;
  yLabel: string;
  valueLabel: string;
  hostRef: React.RefObject<HTMLDivElement | null>;
  tooltipApiRef: React.RefObject<HeatmapTooltipApi | null>;
}) {
  const [hoveredCell, setHoveredCell] = useState<HeatmapDatum | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const move = (event: MouseEvent) => {
      const hostEl = hostRef.current;
      const tipEl = tipRef.current;
      if (!tipEl) return;
      const [rawX, rawY] = hostEl
        ? d3.pointer(event, hostEl)
        : [event.offsetX, event.offsetY];
      const maxW = hostEl ? hostEl.clientWidth - 210 : rawX + 12;
      const maxH = hostEl ? hostEl.clientHeight - 120 : rawY + 12;
      const xPx = Math.min(Math.max(8, rawX + 12), Math.max(8, maxW));
      const yPx = Math.min(Math.max(8, rawY + 12), Math.max(8, maxH));
      tipEl.style.transform = `translate3d(${xPx}px, ${yPx}px, 0)`;
    };

    tooltipApiRef.current = {
      show(cell, event) {
        move(event);
        setHoveredCell(cell);
      },
      move,
      hide() {
        setHoveredCell(null);
      },
    };
  }, [hostRef, tooltipApiRef]);

  return (
    <div
      ref={tipRef}
      className={`pointer-events-none absolute top-0 left-0 z-20 ${
        hoveredCell ? "block" : "hidden"
      }`}
    >
      {hoveredCell && (
        <StandardTooltip
          chartId={`${chartName}-tooltip`}
          compact
          value={formatChartValue(hoveredCell.value, locale)}
          description={valueLabel || "Value"}
          rows={[
            { label: xLabel || "X", value: String(hoveredCell.x) },
            { label: yLabel || "Y", value: String(hoveredCell.y) },
          ]}
        />
      )}
    </div>
  );
}

// ============================================================================
// 4. Shared Base Heatmap Canvas Component (Recharts Dynamic Axes + D3 Cells)
// ============================================================================

/** Props for the shared heatmap canvas used by both standard and generic heatmap components. */
export interface HeatmapBaseCanvasProps extends BaseHeatmapProps {
  cells: HeatmapDatum[];
  xLabel: string;
  yLabel: string;
  valueLabel: string;
  locale?: string;
  isBusy?: boolean;
  emptyMessage?: string | null;
  topSlot?: React.ReactNode;
}

/**
 * Base heatmap canvas combining Recharts' auto-sized `XAxis` / `YAxis` with a D3 SVG cell layer
 * rendered inside Recharts' calculated `usePlotArea()`.
 */
export function HeatmapBaseCanvas({
  chartName,
  cells,
  xLabel,
  yLabel,
  valueLabel,
  locale: propLocale,
  colorScheme = "interpolateMagma",
  valueDomain,
  showColorLegend = true,
  cellPadding = 0.08,
  isLinked = true,
  isBusy = false,
  selectedCell,
  emptyMessage,
  topSlot,
  onClickEvent,
  onHoverEvent,
}: HeatmapBaseCanvasProps) {
  const appLocale = useLocale();
  const locale = propLocale || appLocale || "en";

  const { start: startLoading, stop: stopLoading } = useLoadingTask(
    chartName || "Heatmap Data",
  );
  useEffect(() => {
    if (isBusy) startLoading();
    else stopLoading();
  }, [isBusy, startLoading, stopLoading]);

  const gradientId = useId().replace(/:/g, "");
  const hostRef = useRef<HTMLDivElement>(null);
  const tooltipApiRef = useRef<HeatmapTooltipApi | null>(null);
  const [swapRevision, setSwapRevision] = useState(0);

  // Re-measure Recharts auto-sized axes once Swapy finishes its FLIP scale transform.
  useEffect(() => {
    const swapyItem = hostRef.current?.closest<HTMLElement>("[data-swapy-item]");
    if (!swapyItem) return;

    let wasTransforming =
      Boolean(swapyItem.style.transform) ||
      swapyItem.hasAttribute("data-swapy-dragging");
    let rafId = 0;

    const observer = new MutationObserver(() => {
      const isTransforming =
        Boolean(swapyItem.style.transform) ||
        swapyItem.hasAttribute("data-swapy-dragging");
      if (wasTransforming && !isTransforming) {
        cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          setSwapRevision((rev) => rev + 1);
        });
      }
      wasTransforming = isTransforming;
    });

    observer.observe(swapyItem, {
      attributes: true,
      attributeFilter: ["style", "data-swapy-dragging"],
    });

    return () => {
      observer.disconnect();
      cancelAnimationFrame(rafId);
    };
  }, []);

  const controlledSelectedKey =
    isLinked && selectedCell !== undefined
      ? selectedCell
        ? heatmapCellKey(selectedCell.x, selectedCell.y)
        : null
      : undefined;

  const interactionRef = useRef<HeatmapInteractionState>({
    activeSelectedKey: controlledSelectedKey ?? null,
    isLinked,
    onClickEvent,
    onHoverEvent,
  });

  useEffect(() => {
    interactionRef.current.isLinked = isLinked;
    interactionRef.current.onClickEvent = onClickEvent;
    interactionRef.current.onHoverEvent = onHoverEvent;
    if (controlledSelectedKey !== undefined) {
      interactionRef.current.activeSelectedKey = controlledSelectedKey;
      if (hostRef.current) {
        updateHeatmapSelectionStroke(hostRef.current, controlledSelectedKey);
      }
    }
  }, [controlledSelectedKey, isLinked, onClickEvent, onHoverEvent]);

  const { xDomain, yDomain, xTicks, yTicks, xAxisDomain, yAxisDomain } = useMemo(() => {
    const xDom = Array.from(new Set(cells.map((d) => String(d.x))));
    const yDom = Array.from(new Set(cells.map((d) => String(d.y))));
    return {
      xDomain: xDom,
      yDomain: yDom,
      xTicks: xDom.map((_, i) => i + 0.5),
      yTicks: yDom.map((_, i) => i + 0.5),
      xAxisDomain: [0, Math.max(1, xDom.length)] as [number, number],
      yAxisDomain: [0, Math.max(1, yDom.length)] as [number, number],
    };
  }, [cells]);

  const xTickFormatter = useCallback(
    (v: unknown) => xDomain[Math.floor(Number(v))] ?? "",
    [xDomain],
  );
  const yTickFormatter = useCallback(
    (v: unknown) => yDomain[Math.floor(Number(v))] ?? "",
    [yDomain],
  );

  const chartMargin = useMemo(
    () => ({
      top: showColorLegend ? 38 : 12,
      right: 16,
      left: 4,
      bottom: 4,
    }),
    [showColorLegend],
  );

  const xAxisLabel = useMemo(
    () =>
      xLabel.trim().length > 0
        ? {
            value: xLabel,
            position: "insideBottom" as const,
            offset: 6,
            fontSize: 12,
          }
        : undefined,
    [xLabel],
  );

  const yAxisLabel = useMemo(
    () =>
      yLabel.trim().length > 0
        ? {
            value: yLabel,
            angle: -90,
            position: "insideLeft" as const,
            style: Y_AXIS_LABEL_STYLE,
            fontSize: 12,
          }
        : undefined,
    [yLabel],
  );

  return (
    <div className="relative flex size-full min-h-0 flex-col gap-1 p-1">
      <LoadingSpinnerAnimation />
      {topSlot}
      <div
        ref={hostRef}
        id={chartName}
        onClick={() => {
          interactionRef.current.activeSelectedKey = null;
          if (hostRef.current) {
            updateHeatmapSelectionStroke(hostRef.current, null);
          }
          if (isLinked) {
            onClickEvent?.(null);
          }
        }}
        className="relative min-h-0 flex-1 select-none overflow-hidden text-slate-700 dark:text-slate-200"
      >
        {emptyMessage ? (
          <div className="flex size-full items-center justify-center text-xs text-slate-500">
            {emptyMessage}
          </div>
        ) : (
          <div className="absolute inset-0">
            <ResponsiveContainer
              key={swapRevision}
              width="100%"
              height="100%"
              minWidth={0}
              minHeight={0}
            >
              <ComposedChart margin={chartMargin}>
                <XAxis
                  dataKey="x"
                  type="number"
                  domain={xAxisDomain}
                  ticks={xTicks}
                  allowDataOverflow
                  tick={AXIS_TICK_STYLE}
                  tickFormatter={xTickFormatter}
                  minTickGap={8}
                  height="auto"
                  label={xAxisLabel}
                />
                <YAxis
                  dataKey="y"
                  type="number"
                  domain={yAxisDomain}
                  ticks={yTicks}
                  reversed
                  allowDataOverflow
                  width="auto"
                  tick={AXIS_TICK_STYLE}
                  tickFormatter={yTickFormatter}
                  minTickGap={4}
                  label={yAxisLabel}
                />
                <D3HeatmapPlotLayer
                  cells={cells}
                  xDomain={xDomain}
                  yDomain={yDomain}
                  valueLabel={valueLabel}
                  colorScheme={colorScheme}
                  valueDomain={valueDomain}
                  showColorLegend={showColorLegend}
                  cellPadding={cellPadding}
                  gradientId={gradientId}
                  hostRef={hostRef}
                  tooltipApiRef={tooltipApiRef}
                  interactionRef={interactionRef}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
        <HeatmapTooltipOverlay
          chartName={chartName}
          locale={locale}
          xLabel={xLabel}
          yLabel={yLabel}
          valueLabel={valueLabel}
          hostRef={hostRef}
          tooltipApiRef={tooltipApiRef}
        />
      </div>
    </div>
  );
}
