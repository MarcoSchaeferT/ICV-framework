import type React from "react";
import { categoricalColors2 } from "@/components/plots/colorMaps";

// ============================================================================
// 1. Base Cartesian Chart Contracts & Types
// ============================================================================

/**
 * Supported chart renderers in the cartesian/categorical chart system.
 *
 * @example
 * ```ts
 * import type { ChartKind } from "@/framework";
 *
 * const mosquitoTrendKind: ChartKind = "line";
 * ```
 */
export type ChartKind = "line" | "bar" | "pie";

/**
 * Recharts-ready point derived from one database row or external series item.
 *
 * @remarks `rowIndex` retains the source-row position for linked tooltip and
 * selection behavior after invalid values are omitted or points are sorted.
 *
 * @example
 * ```ts
 * const berlinObservation: ChartPoint = {
 *   x: "Berlin",
 *   y: 18,
 *   rowIndex: 0,
 * };
 * ```
 */
export interface ChartPoint {
  /** Horizontal category, date, or numeric value. */
  x: string | number;
  /** Vertical numeric measure. */
  y: number;
  /** Original database-row index retained for linked interaction. */
  rowIndex: number;
  /** Optional raw source record attached for domain click handlers. */
  raw?: Record<string, unknown>;
}

/** Selected X-axis value with an optional annotation label (rendered as a vertical reference marker on line charts and matched by X key on bar and pie charts). */
export interface xValSelection {
  /** X-axis category or numeric value to highlight. */
  x: string | number;
  /** Optional annotation text rendered above a line-chart reference marker. */
  label?: string;
}

/** Empty, configuration, or error state shown instead of the chart canvas. */
export interface StatusMessage {
  tone: "muted" | "error";
  text: string;
}

/**
 * Common base props shared across all cartesian and categorical charts (`line`, `bar`, `pie`).
 */
export interface BaseCartesianChartProps {
  /** Stable chart/container identifier. */
  chartName: string;
  /** Optional custom X-axis label. */
  xLabel?: string;
  /** Optional custom Y-axis label. */
  yLabel?: string;
  /** Enables cross-view selection highlights and click/hover callbacks. @defaultValue true */
  isLinked?: boolean;
  /** Externally controlled X value (or `{ x, label }` marker) to highlight. */
  selectedXval?: string | number | xValSelection;
  /** External click handler invoked with the clicked point. */
  onClickEvent?: (point: ChartPoint) => void;
  /** External hover handler invoked with the hovered point or `null` on pointer leave. */
  onHoverEvent?: (point: ChartPoint | null) => void;
}

/**
 * Axis options supported by XY cartesian charts (`line`, `bar`), extending {@link BaseCartesianChartProps}.
 */
export interface CartesianAxisProps extends BaseCartesianChartProps {
  /** Optional fixed numeric `[min, max]` extent for the Y axis. */
  yDomain?: [number, number];
  /** Optional X-axis tick label formatter (e.g. abbreviated state names). */
  xTickFormatter?: (value: string | number) => string;
}

/**
 * Line-chart props extending {@link CartesianAxisProps}.
 */
export interface LineChartBaseProps extends CartesianAxisProps { }

/** Common render arguments passed into each chart-type Recharts renderer. */
export interface ChartViewRenderArgs {
  chartData: ChartPoint[];
  tooltipContent: React.ReactElement;
  locale: string;
  xLabel: string;
  yLabel: string;
  isNumericX: boolean;
  yDomain?: [number, number];
  xTickFormatter?: (value: string | number) => string;
  isLinked: boolean;
  selectedXval?: xValSelection;
  onClickEvent?: (point: ChartPoint) => void;
  onHoverEvent?: (point: ChartPoint | null) => void;
}

// ============================================================================
// 2. Base Visual Palette, Margins & Event Helpers
// ============================================================================

/** Shared palette for pie slices when rendering categorical distributions. */
export const PIE_COLORS =
  categoricalColors2.length > 0
    ? categoricalColors2
    : ["#279BBA", "#8884d8", "#82ca9d", "#ffc658"];

/** Highlight color applied to externally selected bars or pie slices. */
export const SELECTED_SERIES_COLOR = "#ffc46c";

/** Default bar fill color when unselected. */
export const DEFAULT_BAR_COLOR = "#AFAFAF";

/** Default line stroke color. */
export const DEFAULT_LINE_COLOR = "#8884d8";

/** Shared margin geometry for pie Recharts canvases. */
export const PIE_CHART_MARGIN = { top: 8, right: 8, left: 8, bottom: 8 };


/** Normalizes an external `selectedXval` input into a `{ x, label? }` object. */
export function normalizeSelectedXval(
  selectedXval?: string | number | xValSelection,
): xValSelection | undefined {
  if (selectedXval === undefined) return undefined;
  return typeof selectedXval === "object" ? selectedXval : { x: selectedXval };
}

/** Determines whether a point matches the externally selected X key. */
export function isChartPointSelected(
  pointX: string | number,
  isLinked: boolean,
  selectedXval?: string | number | xValSelection,
): boolean {
  if (!isLinked || selectedXval === undefined) return false;
  const targetX = typeof selectedXval === "object" ? selectedXval.x : selectedXval;
  return String(pointX) === String(targetX);
}

/** Extracts the active `ChartPoint` from Recharts v3 chart-level mouse/click state. */
export function extractPointFromChartState(
  state: unknown,
  chartData: ChartPoint[],
): ChartPoint | undefined {
  const { activeTooltipIndex, activeIndex, activeLabel } =
    (state as {
      activeTooltipIndex?: number | string | null;
      activeIndex?: number | string | null;
      activeLabel?: string | number;
    } | null | undefined) ?? {};
  const rawIndex = activeTooltipIndex ?? activeIndex;
  if (rawIndex !== null && rawIndex !== undefined && rawIndex !== "") {
    const idx = Number(rawIndex);
    if (Number.isInteger(idx) && idx >= 0 && idx < chartData.length) {
      return chartData[idx];
    }
  }
  return activeLabel !== undefined
    ? chartData.find((point) => String(point.x) === String(activeLabel))
    : undefined;
}

/** Builds shared Recharts chart-level mouse handlers and cursor styling for linked cartesian charts. */
export function createCartesianMouseHandlers({
  chartData,
  isLinked,
  onClickEvent,
  onHoverEvent,
}: {
  chartData: ChartPoint[];
  isLinked: boolean;
  onClickEvent?: (point: ChartPoint) => void;
  onHoverEvent?: (point: ChartPoint | null) => void;
}) {
  return {
    style: { cursor: isLinked ? "pointer" : "default" },
    onClick: (state: unknown) => {
      const point = extractPointFromChartState(state, chartData);
      if (isLinked && point) onClickEvent?.(point);
    },
    onMouseMove: (state: unknown) => {
      if (!isLinked) return;
      onHoverEvent?.(extractPointFromChartState(state, chartData) ?? null);
    },
    onMouseLeave: () => {
      if (isLinked) onHoverEvent?.(null);
    },
  };
}
