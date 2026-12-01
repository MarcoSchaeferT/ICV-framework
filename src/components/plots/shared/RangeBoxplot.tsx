"use client";

import React, { useId, useRef, useState } from "react";
import * as d3 from "d3";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import { getColormapGradientStops } from "../colorMaps";

/**
 * Five-number summary plus `p99` and `mean` computed from finite numeric values.
 */
export interface BoxplotSummary {
  min: number;
  q1: number;
  median: number;
  mean: number;
  q3: number;
  p99: number;
  max: number;
}

/**
 * Sorts finite numeric values once and returns their boxplot quantiles (`min`, `q1`, `median`, `mean`, `q3`, `p99`, `max`).
 */
export function computeBoxplotSummary(values: number[]): BoxplotSummary | null {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  const median = d3.quantileSorted(sorted, 0.5) ?? min;
  return {
    min,
    q1: d3.quantileSorted(sorted, 0.25) ?? min,
    median,
    mean: d3.mean(sorted) ?? median,
    q3: d3.quantileSorted(sorted, 0.75) ?? max,
    p99: d3.quantileSorted(sorted, 0.99) ?? max,
    max,
  };
}

/**
 * Props for {@link RangeBoxplot}.
 */
export interface RangeBoxplotProps {
  /** Precomputed summary of the active matrix's values. */
  summary: BoxplotSummary | null;
  /** Active color-scale `[min, max]` domain highlighted on the boxplot axis. */
  usedRange?: [number, number];
  /** Optional full `[min, max]` axis basis (e.g., global DB min/max across all matrices). */
  axisRange?: [number, number];
  /** Optional D3 color map key used to fill the active `usedRange` highlight band. */
  colorMapType?: string;
  /** Enables draggable min/max range slider handles in `Custom` mode. @defaultValue false */
  editable?: boolean;
  /** Callback invoked while dragging a handle in `editable` mode. */
  onRangeChange?: (range: [number, number]) => void;
  /** SVG width in pixels. @defaultValue 248 */
  width?: number;
  /** SVG height in pixels. @defaultValue 34 */
  height?: number;
}

const d3Compact = d3.format(".3~g");
const formatCompact = (value: number) =>
  Number.isFinite(value) ? d3Compact(value) : "–";

/**
 * Compact horizontal SVG boxplot with `min` / `max` labels, colormap-filled active range,
 * styled `HoverCard` tooltip, and optional draggable custom range handles.
 */
export function RangeBoxplot({
  summary,
  usedRange,
  axisRange,
  colorMapType,
  editable = false,
  onRangeChange,
  width = 248,
  height = 34,
}: RangeBoxplotProps) {
  const gradientId = useId();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingHandle, setDraggingHandle] = useState<"min" | "max" | null>(null);

  if (!summary) return null;

  const stops = colorMapType ? getColormapGradientStops(colorMapType) : [];
  const hasGradient = stops.length > 0 && Boolean(usedRange);

  const stats = summary;
  const padX = 24;
  const domainMin = axisRange
    ? Math.min(axisRange[0], stats.min, usedRange?.[0] ?? Infinity)
    : usedRange
      ? Math.min(stats.min, usedRange[0])
      : stats.min;
  const domainMax = axisRange
    ? Math.max(axisRange[1], stats.max, usedRange?.[1] ?? -Infinity)
    : usedRange
      ? Math.max(stats.max, usedRange[1])
      : stats.max;
  const safeMax = domainMax > domainMin ? domainMax : domainMin + 1;

  const scale = d3
    .scaleLinear()
    .domain([domainMin, safeMax])
    .range([padX, width - padX])
    .clamp(true);

  const xMin = scale(stats.min);
  const xQ1 = scale(stats.q1);
  const xMed = scale(stats.median);
  const xQ3 = scale(stats.q3);
  const xMax = scale(stats.max);

  const usedStart = usedRange ? scale(usedRange[0]) : xMin;
  const usedEnd = usedRange ? scale(usedRange[1]) : xMax;
  const showMinCapMarker = editable || Boolean(usedRange && usedRange[0] > domainMin);
  const showMaxCapMarker = editable || Boolean(usedRange && usedRange[1] < domainMax);

  const midY = 10;
  const boxH = 8;

  const updateHandleFromClientX = (handle: "min" | "max", clientX: number) => {
    if (!editable || !usedRange || !onRangeChange || !svgRef.current) return;
    const rawValue = scale.invert(clientX - svgRef.current.getBoundingClientRect().left);
    const eps = Math.max((safeMax - domainMin) * 0.005, 1e-6);

    onRangeChange(
      handle === "min"
        ? [Math.min(rawValue, usedRange[1] - eps), usedRange[1]]
        : [usedRange[0], Math.max(rawValue, usedRange[0] + eps)],
    );
  };

  const renderHandle = (handle: "min" | "max", xPos: number, value: number) => {
    const isActive = draggingHandle === handle;
    const labelText = formatCompact(value);
    const pillWidth = Math.max(26, labelText.length * 6 + 8);

    return (
      <g key={handle}>
        <line
          x1={xPos}
          y1={midY - boxH / 2 - 3}
          x2={xPos}
          y2={midY + boxH / 2 + 3}
          className={isActive ? "stroke-blue-700 dark:stroke-blue-300" : "stroke-blue-600 dark:stroke-blue-400"}
          strokeWidth={editable ? 2 : 1.5}
        />
        {editable && (
          <>
            <circle
              cx={xPos}
              cy={midY}
              r={3}
              className="fill-blue-600 stroke-white dark:fill-blue-400 dark:stroke-slate-900"
              strokeWidth={1}
            />
            <line
              x1={xPos}
              y1={midY - boxH / 2 - 5}
              x2={xPos}
              y2={midY + boxH / 2 + 5}
              stroke="transparent"
              strokeWidth={12}
              className="cursor-ew-resize touch-none"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDraggingHandle(handle);
                updateHandleFromClientX(handle, e.clientX);
              }}
              onPointerMove={(e) => draggingHandle === handle && updateHandleFromClientX(handle, e.clientX)}
              onPointerUp={(e) => {
                if (draggingHandle === handle) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                  setDraggingHandle(null);
                }
              }}
              onPointerCancel={() => setDraggingHandle(null)}
            />
          </>
        )}
        {isActive && (
          <g transform={`translate(${xPos}, ${midY - boxH / 2 - 14})`} className="pointer-events-none">
            <rect x={-pillWidth / 2} y={-7} width={pillWidth} height={13} rx={3} className="fill-slate-900 dark:fill-slate-100" />
            <text x={0} y={2.5} fontSize={8.5} fontWeight={600} textAnchor="middle" className="fill-white dark:fill-slate-900">
              {labelText}
            </text>
          </g>
        )}
      </g>
    );
  };

  const summaryRows = [
    { label: "Min", value: stats.min },
    { label: "Max", value: stats.max },
    { label: "Q1", value: stats.q1 },
    { label: "Q3", value: stats.q3 },
    { label: "Median", value: stats.median, highlight: true },
    { label: "Mean", value: stats.mean },
  ];

  return (
    <HoverCard open={draggingHandle ? false : undefined} openDelay={120} closeDelay={80}>
      <HoverCardTrigger asChild>
        <div
          role="group"
          tabIndex={0}
          className={`inline-flex shrink-0 items-center rounded px-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
            editable ? "cursor-default" : "cursor-help"
          }`}
          aria-label={`Value distribution: min ${formatCompact(stats.min)}, median ${formatCompact(stats.median)}, max ${formatCompact(stats.max)}`}
        >
          <svg
            ref={svgRef}
            width={width}
            height={height}
            className="shrink-0 overflow-visible text-slate-600 dark:text-slate-300"
            aria-hidden="true"
          >
            {hasGradient && (
              <defs>
                <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="0%">
                  {stops.map((stop) => (
                    <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
                  ))}
                </linearGradient>
              </defs>
            )}

            <line x1={padX} y1={midY} x2={width - padX} y2={midY} stroke="currentColor" strokeWidth={1} opacity={0.25} />
            <line x1={padX} y1={midY - 4} x2={padX} y2={midY + 4} stroke="currentColor" strokeWidth={1} opacity={0.45} />
            <line x1={width - padX} y1={midY - 4} x2={width - padX} y2={midY + 4} stroke="currentColor" strokeWidth={1} opacity={0.45} />

            {usedRange && (
              <rect
                x={Math.min(usedStart, usedEnd)}
                y={midY - boxH / 2 - 2}
                width={Math.max(2, Math.abs(usedEnd - usedStart))}
                height={boxH + 4}
                rx={2}
                fill={hasGradient ? `url(#${gradientId})` : undefined}
                fillOpacity={hasGradient ? 0.55 : undefined}
                className={
                  hasGradient
                    ? "stroke-slate-500/70 dark:stroke-slate-300/70"
                    : "fill-blue-500/25 stroke-blue-600/70 dark:fill-blue-400/25 dark:stroke-blue-400/70"
                }
                strokeWidth={1}
              />
            )}

            <line x1={xMin} y1={midY} x2={xMax} y2={midY} stroke="currentColor" strokeWidth={1} opacity={0.6} />
            <line x1={xMin} y1={midY - 3} x2={xMin} y2={midY + 3} stroke="currentColor" strokeWidth={1} />
            <line x1={xMax} y1={midY - 3} x2={xMax} y2={midY + 3} stroke="currentColor" strokeWidth={1} />

            <rect
              x={xQ1}
              y={midY - boxH / 2}
              width={Math.max(1.5, xQ3 - xQ1)}
              height={boxH}
              rx={1.5}
              className="fill-slate-400/40 stroke-current dark:fill-slate-500/50"
              strokeWidth={1}
            />

            <line x1={xMed} y1={midY - boxH / 2} x2={xMed} y2={midY + boxH / 2} className="stroke-amber-600 dark:stroke-amber-400" strokeWidth={1.5} />

            {usedRange && showMinCapMarker && renderHandle("min", usedStart, usedRange[0])}
            {usedRange && showMaxCapMarker && renderHandle("max", usedEnd, usedRange[1])}

            <text x={padX} y={height - 10} fontSize={8} fill="currentColor" textAnchor="middle" opacity={0.65}>
              {axisRange ? "Global min" : "Min"}
            </text>
            <text x={padX} y={height - 1} fontSize={9} fill="currentColor" textAnchor="middle">
              {formatCompact(domainMin)}
            </text>
            <text x={width - padX} y={height - 10} fontSize={8} fill="currentColor" textAnchor="middle" opacity={0.65}>
              {axisRange ? "Global max" : "Max"}
            </text>
            <text x={width - padX} y={height - 1} fontSize={9} fill="currentColor" textAnchor="middle">
              {formatCompact(domainMax)}
            </text>
          </svg>
        </div>
      </HoverCardTrigger>
      <HoverCardContent
        align="end"
        sideOffset={6}
        className="w-60 rounded-lg border border-slate-200 bg-white/95 p-3 text-xs shadow-lg backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95"
      >
        <div className="space-y-2">
          {usedRange && (
            <div className="flex items-center justify-between border-b border-slate-200/80 pb-1.5 dark:border-slate-700/80">
              <span className="font-semibold text-slate-700 dark:text-slate-200">Color Scale (Used)</span>
              <span className="font-mono text-[11px] tabular-nums text-blue-700 dark:text-blue-300">
                {formatCompact(usedRange[0])} – {formatCompact(usedRange[1])}
              </span>
            </div>
          )}
          {axisRange && (
            <div className="flex items-center justify-between border-b border-slate-200/80 pb-1.5 dark:border-slate-700/80">
              <span className="font-semibold text-slate-700 dark:text-slate-200">Global Range</span>
              <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                {formatCompact(axisRange[0])} – {formatCompact(axisRange[1])}
              </span>
            </div>
          )}
          <div>
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Current Matrix
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] tabular-nums">
              {summaryRows.map(({ label, value, highlight }) => (
                <div key={label} className="flex justify-between">
                  <span className={highlight ? "text-amber-600 dark:text-amber-400" : "text-slate-500 dark:text-slate-400"}>
                    {label}
                  </span>
                  <span className="font-mono font-medium">{formatCompact(value)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}
