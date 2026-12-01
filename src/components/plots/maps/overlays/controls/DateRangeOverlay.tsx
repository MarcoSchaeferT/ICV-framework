"use client";

import React from "react";
import { addMonths, format, isAfter } from "date-fns";
import { Calendar as CalendarIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { MapOverlayCard } from "../MapOverlayCard";

/**
 * Date range value tracked by {@link DateRangeOverlay}.
 */
export interface MapDateRange {
  from: Date | undefined;
  to?: Date | undefined;
}

/**
 * Props for {@link DateRangeOverlay}.
 */
export interface DateRangeOverlayProps {
  /** Selected `[from, to]` date range. */
  dateRange: MapDateRange | undefined;
  /** Minimum selectable date bound. */
  minDate: Date;
  /** Maximum selectable date bound. */
  maxDate: Date;
  /** Matcher passed to `Calendar` `disabled` prop. */
  disabledMatcher: Array<{ before: Date } | { after: Date }>;
  /** Optional localized MDX help component. */
  infoMdx?: React.FC;
  /** Callback invoked whenever either calendar boundary changes. */
  onDateRangeChange: (nextRange: MapDateRange) => void;
  /** Callback invoked when the user clicks "Show Time Range". */
  onApplyTimeRange: () => void;
  /** Callback invoked when the user clicks "Show Complete Data". */
  onShowCompleteData: () => void;
}

function DateBoundaryCalendar({
  heading,
  selected,
  defaultMonth,
  minDate,
  maxDate,
  disabledMatcher,
  modifiers,
  onSelectDate,
  bordered,
}: {
  heading: string;
  selected: Date | undefined;
  defaultMonth: Date;
  minDate: Date;
  maxDate: Date;
  disabledMatcher: Array<{ before: Date } | { after: Date }>;
  modifiers: {
    range_start: Date | undefined;
    range_end: Date | undefined;
    range_middle: { from: Date; to: Date } | undefined;
  };
  onSelectDate: (date: Date | undefined) => void;
  bordered?: boolean;
}) {
  return (
    <div
      className={`flex flex-col p-3 w-full${
        bordered
          ? " border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800"
          : ""
      }`}
    >
      <div className="px-3 pb-2 text-[10px] font-bold text-purple-800 dark:text-purple-400 uppercase tracking-widest flex items-center opacity-70">
        {heading}
      </div>
      <Calendar
        mode="single"
        selected={selected}
        onSelect={onSelectDate}
        disabled={disabledMatcher}
        modifiers={modifiers}
        defaultMonth={defaultMonth}
        captionLayout="dropdown"
        numberOfMonths={1}
        startMonth={minDate}
        endMonth={maxDate}
      />
    </div>
  );
}

/**
 * Collapsible two-column map overlay card for selecting a bounded date range and fetching filtered or complete data.
 */
export function DateRangeOverlay({
  dateRange,
  minDate,
  maxDate,
  disabledMatcher,
  infoMdx,
  onDateRangeChange,
  onApplyTimeRange,
  onShowCompleteData,
}: DateRangeOverlayProps) {
  const t = useTranslations("component_D3MapLayerComponent");

  const rangeModifiers = {
    range_start: dateRange?.from,
    range_end: dateRange?.to,
    range_middle:
      dateRange?.from && dateRange?.to
        ? { from: dateRange.from, to: dateRange.to }
        : undefined,
  };

  const updateBoundary = (boundary: "from" | "to", date: Date | undefined) => {
    let nextRange: MapDateRange =
      boundary === "from"
        ? { from: date, to: dateRange?.to }
        : { from: dateRange?.from, to: date };
    if (
      nextRange.from &&
      nextRange.to &&
      isAfter(nextRange.from, nextRange.to)
    ) {
      nextRange = { from: nextRange.to, to: nextRange.from };
    }
    onDateRangeChange(nextRange);
  };

  const rangeLabel = t.rich("covid19_world_data.time_range", { ...t_richConfig });

  return (
    <MapOverlayCard
      colSpan={2}
      label={<>{t.rich("time_range", { ...t_richConfig })}:</>}
      infoMdx={infoMdx}
    >
      <div className="flex w-full flex-row items-start space-y-2 lg:space-y-0 lg:space-x-2 mt-2 min-w-0">
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              data-empty={!dateRange}
              className="data-[empty=true]:text-muted-foreground w-[60%] justify-start text-left font-normal border-3 border-purple-800 focus-visible:ring-3 focus-visible:ring-purple-800 truncate min-w-0 px-4 rounded text-sm whitespace-nowrap overflow-hidden text-ellipsis"
            >
              <CalendarIcon className="mr-0.5 w-4 h-4 shrink-0" />
              {dateRange?.from ? (
                dateRange.to ? (
                  `${format(dateRange.from, "PP")} - ${format(dateRange.to, "PP")}`
                ) : (
                  `${format(dateRange.from, "PP")} - ...`
                )
              ) : (
                <span>{t.rich("select_time_span", { ...t_richConfig })}</span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <div className="flex flex-col md:flex-row bg-white dark:bg-slate-950 rounded-md overflow-hidden">
              <DateBoundaryCalendar
                heading={`${rangeLabel} (From)`}
                selected={dateRange?.from}
                defaultMonth={dateRange?.from || minDate}
                minDate={minDate}
                maxDate={maxDate}
                disabledMatcher={disabledMatcher}
                modifiers={rangeModifiers}
                onSelectDate={(date) => updateBoundary("from", date)}
                bordered
              />
              <DateBoundaryCalendar
                heading={`${rangeLabel} (To)`}
                selected={dateRange?.to}
                defaultMonth={
                  dateRange?.to ||
                  (dateRange?.from ? addMonths(dateRange.from, 1) : minDate)
                }
                minDate={minDate}
                maxDate={maxDate}
                disabledMatcher={disabledMatcher}
                modifiers={rangeModifiers}
                onSelectDate={(date) => updateBoundary("to", date)}
              />
            </div>
          </PopoverContent>
        </Popover>

        <Button
          className="mt-0 bg-purple-800 w-[40%] truncate min-w-0 px-4 py-2 text-white p-1 rounded text-sm whitespace-nowrap overflow-hidden text-ellipsis"
          onClick={onApplyTimeRange}
        >
          <span className="block lg:hidden">
            {t.rich("covid19_world_data.time_range_data_short", { ...t_richConfig })}
          </span>
          <span className="hidden lg:block">
            {t.rich("covid19_world_data.time_range_data", { ...t_richConfig })}
          </span>
        </Button>
      </div>

      <div className="flex flex-row items-center space-y-2 pr-2 mt-2">
        <Button
          className="truncate w-[60%] px-4 py-2 text-white rounded text-sm"
          onClick={onShowCompleteData}
        >
          <span className="block lg:hidden">
            {t.rich("covid19_world_data.complete_data_short", { ...t_richConfig })}
          </span>
          <span className="hidden lg:block">
            {t.rich("covid19_world_data.complete_data", { ...t_richConfig })}
          </span>
        </Button>
      </div>
    </MapOverlayCard>
  );
}
