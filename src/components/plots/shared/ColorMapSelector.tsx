"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import * as d3 from "d3";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  availableColorMaps,
  getColormapGradientStops,
  type HeatmapColorScheme,
} from "../colorMaps";
import { computeBoxplotSummary, RangeBoxplot } from "./RangeBoxplot";

const COLORMAP_GRADIENTS = Object.keys(availableColorMaps).map((key) => ({
  key,
  shortName: key.replace(/^interpolate/, ""),
  stops: getColormapGradientStops(key),
}));

/** Supported color-scale range modes when {@link ColorMapSelector} manages scale bounds. */
export type ColorMapRangeMode =
  | "local_min_max"
  | "local_min_p99"
  | "global_min_max"
  | "global_min_p99"
  | "global_min_p95"
  | "custom";

/** Global min/max bounds across all matrices used to derive percentile-trimmed color scales. */
export interface ColorMapGlobalRangeData {
  min?: number | null;
  max?: number | null;
}

/**
 * Props for the shared {@link ColorMapSelector} component.
 */
export interface ColorMapSelectorProps {
  /** Active D3 color map key (e.g. `"interpolateInferno"`). */
  value: string;
  /** Callback invoked when the user picks a new color map scheme. */
  onValueChange: (value: HeatmapColorScheme) => void;
  /** Renders a tighter label and narrower gradient swatch suitable for compact toolbars. @defaultValue false */
  compact?: boolean;
  /** Optional class names merged onto the `SelectTrigger` button. @defaultValue "w-full" */
  triggerClassName?: string;
  /** Accessible label for the select trigger when no external `<label>` is associated. */
  ariaLabel?: string;
  /** Local numeric values for computing min, max, median, mean, and percentiles (`p01`, `q1`, `q3`, `p99`). */
  localData?: number[];
  /** Global bounds across all datasets/matrices used for global range modes. */
  globalData?: ColorMapGlobalRangeData | null;
  /** Enables the range-mode controls & boxplot and emits the resolved color domain (`undefined` in `local_min_max` mode). */
  onDomainChange?: (domain: [number, number] | undefined) => void;
}

/**
 * Reusable D3 color map selector displaying each palette's short name alongside a live SVG gradient swatch.
 *
 * When `onDomainChange` is provided, also computes local statistics (`min`, `max`, `median`, `mean`, `p01`, `q1`, `q3`, `p99`)
 * from `localData`, combines them with `globalData`, renders the mode selector (`Local (min, max)`, `Local (min, p99)`,
 * `Global (min, max)`, `Global (min, p99)`, `Global (min, p95)`, `Custom`) plus {@link RangeBoxplot}, and emits the active color-scale domain.
 */
export function ColorMapSelector({
  value,
  onValueChange,
  compact = false,
  triggerClassName = "w-full",
  ariaLabel,
  localData,
  globalData,
  onDomainChange,
}: ColorMapSelectorProps) {
  const idPrefix = useId();
  const barWidth = compact ? 56 : 100;
  const barHeight = compact ? 8 : 10;

  const [rangeMode, setRangeMode] = useState<ColorMapRangeMode>("local_min_max");
  const [customRange, setCustomRange] = useState<[number, number] | undefined>();
  const lastEmittedRef = useRef<string>("undefined");

  const summary = useMemo(
    () => (onDomainChange ? computeBoxplotSummary(localData ?? []) : null),
    [localData, onDomainChange],
  );

  const globalMinMax = useMemo<[number, number] | undefined>(
    () =>
      typeof globalData?.min === "number" &&
      typeof globalData?.max === "number" &&
      globalData.max > globalData.min
        ? [globalData.min, globalData.max]
        : undefined,
    [globalData],
  );

  const activeDomain = useMemo<[number, number] | undefined>(() => {
    if (!onDomainChange) return undefined;
    const interp = globalMinMax ? d3.interpolateNumber(globalMinMax[0], globalMinMax[1]) : null;
    const localRange: [number, number] | undefined = summary
      ? [summary.min, summary.max]
      : undefined;

    switch (rangeMode) {
      case "local_min_p99":
        return summary
          ? [summary.min, summary.p99 > summary.min ? summary.p99 : summary.max]
          : undefined;
      case "global_min_max":
        return globalMinMax ?? localRange;
      case "global_min_p99":
        return (
          (interp && globalMinMax ? [globalMinMax[0], interp(0.99)] : undefined) ??
          (summary
            ? [summary.min, summary.p99 > summary.min ? summary.p99 : summary.max]
            : undefined)
        );
      case "global_min_p95":
        return (
          (interp && globalMinMax ? [globalMinMax[0], interp(0.95)] : undefined) ??
          (summary
            ? [summary.min, d3.interpolateNumber(summary.min, summary.max)(0.95)]
            : undefined)
        );
      case "custom":
        return customRange ?? globalMinMax ?? localRange;
      default:
        return localRange;
    }
  }, [onDomainChange, summary, rangeMode, globalMinMax, customRange]);

  useEffect(() => {
    if (!onDomainChange) return;
    const nextDomain = rangeMode === "local_min_max" ? undefined : activeDomain;
    const signature = nextDomain ? `${nextDomain[0]}:${nextDomain[1]}` : "undefined";
    if (signature !== lastEmittedRef.current) {
      lastEmittedRef.current = signature;
      onDomainChange(nextDomain);
    }
  }, [onDomainChange, rangeMode, activeDomain]);

  const selectElement = (
    <Select
      value={value}
      onValueChange={(nextValue) => onValueChange(nextValue as HeatmapColorScheme)}
    >
      <SelectTrigger className={triggerClassName} aria-label={ariaLabel}>
        <SelectValue placeholder="" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel />
          {COLORMAP_GRADIENTS.map(({ key, shortName, stops }) => {
            const gradientId = `${idPrefix}-${key}`;

            return (
              <SelectItem key={key} value={key}>
                <div className="flex items-center">
                  <span className={compact ? "w-12 text-xs" : "w-12"}>
                    {shortName}
                  </span>
                  <svg
                    width={barWidth}
                    height={barHeight}
                    className={compact ? "ml-2 shrink-0" : "ml-2.5 shrink-0"}
                    aria-hidden="true"
                  >
                    <defs>
                      <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="0%">
                        {stops.map((stop) => (
                          <stop
                            key={stop.offset}
                            offset={stop.offset}
                            stopColor={stop.color}
                          />
                        ))}
                      </linearGradient>
                    </defs>
                    <rect
                      width={barWidth}
                      height={barHeight}
                      fill={`url(#${gradientId})`}
                    />
                  </svg>
                </div>
              </SelectItem>
            );
          })}
        </SelectGroup>
      </SelectContent>
    </Select>
  );

  if (!onDomainChange) return selectElement;

  return (
    <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {selectElement}
        <Select
          value={rangeMode}
          onValueChange={(val) => {
            const next = val as ColorMapRangeMode;
            if (next === "custom" && !customRange) {
              const seed =
                activeDomain ??
                globalMinMax ??
                (summary ? [summary.min, summary.max] : undefined);
              if (seed) setCustomRange(seed);
            }
            setRangeMode(next);
          }}
        >
          <SelectTrigger
            className="h-7 w-36 bg-white/85 px-2 text-[11px] dark:bg-slate-900/85"
            aria-label="Color scale range mode"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="local_min_max">Local (min, max)</SelectItem>
            <SelectItem value="local_min_p99">Local (min, p99)</SelectItem>
            <SelectItem value="global_min_max">Global (min, max)</SelectItem>
            <SelectItem value="global_min_p99">Global (min, p99)</SelectItem>
            <SelectItem value="global_min_p95">Global (min, p95)</SelectItem>
            <SelectItem value="custom">Custom</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <RangeBoxplot
        summary={summary}
        usedRange={activeDomain}
        axisRange={globalMinMax}
        colorMapType={value}
        editable={rangeMode === "custom"}
        onRangeChange={setCustomRange}
      />
    </div>
  );
}
