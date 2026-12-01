"use client";

import React from "react";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/**
 * Props for {@link OverlayFilterSelect}.
 */
export interface OverlayFilterSelectProps {
  /** DOM `id` shared between the `<label>` and `<SelectTrigger>`. */
  id: string;
  /** Label rendered directly above the select trigger. */
  label: React.ReactNode;
  /** Controlled active filter value (`"ALL"` or an option string). */
  value: string;
  /** Unique-entry rows returned by `getUniqueEntries` queries. */
  options?: Array<{ feature?: string }>;
  /** Callback invoked when the user chooses a new value. */
  onValueChange: (value: string) => void;
  /** Optional wrapper class name (e.g. `"col-span-3"`). */
  className?: string;
  /** Optional custom renderer for each non-`"ALL"` option label. */
  renderOption?: (feature: string) => React.ReactNode;
}

/**
 * Shared `"all"` + database unique-entry `<Select>` used across map filter overlays.
 */
export function OverlayFilterSelect({
  id,
  label,
  value,
  options,
  onValueChange,
  className,
  renderOption,
}: OverlayFilterSelectProps) {
  return (
    <div className={className}>
      <label htmlFor={id}>{label}:</label>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger className="w-full" id={id}>
          <SelectValue placeholder="loading..." />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectLabel />
            <SelectItem key="ALL" value="ALL">
              <b>all</b>
            </SelectItem>
            {Array.isArray(options) &&
              options.map((entry, index) =>
                entry && entry.feature ? (
                  <SelectItem key={index} value={entry.feature}>
                    <b>{renderOption ? renderOption(entry.feature) : entry.feature}</b>
                  </SelectItem>
                ) : null
              )}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}
