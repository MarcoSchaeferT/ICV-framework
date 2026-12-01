"use client";

import React from "react";
import { AlertTriangle } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AxisOption } from "./chartMetadata";

/** Renders a metadata-backed axis or value selector for generic visualizations. */
export function AxisSelect({
  axis,
  value,
  options,
  onValueChange,
  placeholder,
}: {
  axis: string;
  value: string;
  options: AxisOption[];
  onValueChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
        {axis}:
      </span>
      <Select value={value} onValueChange={onValueChange} disabled={options.length === 0}>
        <SelectTrigger className="h-7 min-w-0 flex-1 bg-white/85 px-2 text-[11px] dark:bg-slate-900/85">
          <SelectValue placeholder={placeholder ?? `Select ${axis}`} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectLabel>{axis}</SelectLabel>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                <div className="flex max-w-[26rem] flex-col">
                  <span>{option.label}</span>
                  {option.description && option.description !== "NA" && (
                    <span className="text-[10px] italic text-slate-500">
                      {option.description}
                    </span>
                  )}
                </div>
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

/** Displays a compact warning banner when a generic query response was truncated. */
export function ChartTruncationBanner({
  rowLimit,
  locale,
}: {
  rowLimit?: number | null;
  locale: string;
}) {
  const formattedLimit =
    typeof rowLimit === "number" ? rowLimit.toLocaleString(locale || "en") : String(rowLimit ?? "");
  return (
    <div className="flex shrink-0 items-center gap-1 rounded bg-amber-100 px-2 py-1 text-[11px] text-amber-900">
      <AlertTriangle className="size-3 shrink-0" />
      <span>Showing the first {formattedLimit} rows.</span>
    </div>
  );
}
