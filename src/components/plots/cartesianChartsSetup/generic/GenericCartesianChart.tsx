"use client";

import React, { useMemo, useState } from "react";
import { useLocale } from "next-intl";
import type {
  ChartKind,
  ChartPoint,
  LineChartBaseProps,
  StatusMessage,
} from "../base/cartesianChartBaseContracts";
import { CartesianChartFrame } from "../base/CartesianChartFrame";
import {
  createNumericAxisOptions,
  isNumericDatatype,
  toAxisOption,
  toFiniteNumberOrNull,
  type AxisOption,
  type ColumnMetadata,
} from "../../shared/chartMetadata";
import { AxisSelect, ChartTruncationBanner } from "../../shared/ChartToolbarParts";
import { useDatasetMetadata, useDatasetRows } from "../../shared/useGenericDatasetQuery";

// ============================================================================
// 1. Generic Dataset Explorer Contracts
// ============================================================================

/**
 * Props specific to the generic dataset-explorer chart branch (`layoutTemplates` / `SidebarRight`).
 */
export interface GenericDatasetCartesianChartProps {
  /** Toggles the interactive metadata column selector toolbar. @defaultValue true */
  showControls?: boolean;
  /** Maximum number of dataset rows rendered before truncation when fetching via `ChartDatasetProvider`. */
  rowLimit?: number | null;
}

/**
 * Props accepted by {@link GenericCartesianChart}.
 */
export interface GenericCartesianChartProps
  extends LineChartBaseProps,
    GenericDatasetCartesianChartProps {
  /** Selects the Recharts renderer (`"line"`, `"bar"`, or `"pie"`). */
  kind: ChartKind;
}

// ============================================================================
// 2. Metadata, Row Parsing & Status Helpers
// ============================================================================

const AXIS_DATATYPES_BY_KIND: Record<ChartKind, ReadonlySet<string>> = {
  line: new Set(["string", "float", "int", "date"]),
  bar: new Set(["string", "date"]),
  pie: new Set(["string", "date"]),
};

/** Builds X-axis selector options permitted for the requested chart kind. */
export function createXAxisOptions(
  metadata: ColumnMetadata[],
  kind: ChartKind,
): AxisOption[] {
  const allowedTypes = AXIS_DATATYPES_BY_KIND[kind];
  return metadata.filter((col) => allowedTypes.has(col.datatype)).map(toAxisOption);
}

/** Resolves effective X and Y axis selections against currently available metadata options. */
export function resolveAxisSelection({
  xOptions,
  yOptions,
  requestedX,
  requestedY,
}: {
  xOptions: AxisOption[];
  yOptions: AxisOption[];
  requestedX: string;
  requestedY: string;
}): {
  selectedX: string;
  selectedY: string;
  selectedXOption?: AxisOption;
  selectedYOption?: AxisOption;
} {
  const selectedY = yOptions.some((opt) => opt.value === requestedY)
    ? requestedY
    : (yOptions[0]?.value ?? "");
  const fallbackX = xOptions.find((opt) => opt.columnName !== selectedY) ?? xOptions[0];
  const selectedX = xOptions.some((opt) => opt.value === requestedX)
    ? requestedX
    : (fallbackX?.value ?? "");

  return {
    selectedX,
    selectedY,
    selectedXOption: xOptions.find((opt) => opt.value === selectedX),
    selectedYOption: yOptions.find((opt) => opt.value === selectedY),
  };
}

/** Chooses the cleanest tooltip description for a selected generic metadata axis option. */
export function getTooltipDescription(option?: AxisOption, fallback?: string): string {
  const description = option?.description?.trim();
  if (description && description !== "NA" && description !== "N/A") return description;
  return option?.columnName || fallback || "";
}

/** Normalizes ISO timestamps or date strings to `YYYY-MM-DD` category labels. */
export function formatDateCategory(value: unknown): string {
  const raw = String(value ?? "");
  const isoDate = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoDate) return `${isoDate[1]}-${isoDate[2]}-${isoDate[3]}`;

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  const year = parsed.getFullYear().toString().padStart(4, "0");
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const day = String(parsed.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Maps raw backend rows into sorted, Recharts-ready `{ x, y, rowIndex }` points. */
export function buildDatabaseChartPoints({
  rows,
  xColumnName,
  yColumnName,
  xDatatype,
  kind,
}: {
  rows: Record<string, unknown>[] | undefined;
  xColumnName: string;
  yColumnName: string;
  xDatatype: string;
  kind: ChartKind;
}): ChartPoint[] {
  if (!xColumnName || !Array.isArray(rows)) return [];

  const points: ChartPoint[] = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    const rawX = row[xColumnName];
    const y = toFiniteNumberOrNull(row[yColumnName]);
    if (rawX === null || rawX === undefined || rawX === "" || y === null) continue;

    let x: string | number;
    if (xDatatype === "date") {
      x = formatDateCategory(rawX);
    } else if (isNumericDatatype(xDatatype)) {
      const numericX = toFiniteNumberOrNull(rawX);
      if (numericX === null) continue;
      x = numericX;
    } else {
      x = String(rawX);
    }
    points.push({ x, y, rowIndex });
  }

  if (kind === "line") {
    if (isNumericDatatype(xDatatype)) {
      points.sort((left, right) => Number(left.x) - Number(right.x));
    } else if (xDatatype === "date") {
      points.sort((left, right) => String(left.x).localeCompare(String(right.x)));
    }
  }
  return points;
}

/** Resolves an empty, configuration, or error message for generic dataset explorer mode. */
export function resolveGenericChartStatusMessage({
  kind,
  selectedDataset,
  metadataError,
  isMetadataLoading,
  metadataCount,
  xOptionsCount,
  yOptionsCount,
  responseError,
  isDataLoading,
  hasConfiguration,
  pointCount,
}: {
  kind: ChartKind;
  selectedDataset: string;
  metadataError?: string;
  isMetadataLoading: boolean;
  metadataCount: number;
  xOptionsCount: number;
  yOptionsCount: number;
  responseError?: string;
  isDataLoading: boolean;
  hasConfiguration: boolean;
  pointCount: number;
}): StatusMessage | null {
  if (!selectedDataset) return { tone: "muted", text: "Select a dataset." };
  if (metadataError) return { tone: "error", text: metadataError };
  if (!isMetadataLoading && metadataCount === 0) {
    return { tone: "muted", text: "No available chart columns are defined in this dataset's metadata." };
  }
  if (!isMetadataLoading && metadataCount > 0 && (xOptionsCount === 0 || yOptionsCount === 0)) {
    const xAxisDesc = kind === "line" ? "supported" : "categorical";
    const xAxisKind = kind === "pie" ? "category" : "X-axis";
    const yAxisKind = kind === "pie" ? "value" : "Y-axis";
    return {
      tone: "muted",
      text:
        xOptionsCount === 0
          ? `No available ${xAxisDesc} ${xAxisKind} column is defined in the metadata.`
          : `No available numeric ${yAxisKind} column is defined in the metadata.`,
    };
  }
  if (responseError) return { tone: "error", text: responseError };
  if (hasConfiguration && !isDataLoading && pointCount === 0) {
    return { tone: "muted", text: "No valid rows available." };
  }
  return null;
}

// ============================================================================
// 3. Generic Dataset Hook, Controls Toolbar & Chart Components
// ============================================================================

/** Fetches column metadata, resolves axis options, and queries DB rows for the generic dataset-explorer branch. */
export function useGenericDatasetChartData({
  kind,
  rowLimit,
  locale,
  propXLabel,
  propYLabel,
}: {
  kind: ChartKind;
  rowLimit?: number | null;
  locale: string;
  propXLabel?: string;
  propYLabel?: string;
}) {
  const { activeRelation, effectiveRowLimit, isMetadataLoading, metadataError, metadata } =
    useDatasetMetadata({ locale, rowLimit });

  const [requestedX, setRequestedX] = useState("");
  const [requestedY, setRequestedY] = useState("");

  const xOptions = useMemo(() => createXAxisOptions(metadata, kind), [metadata, kind]);
  const yOptions = useMemo(() => createNumericAxisOptions(metadata), [metadata]);

  const { selectedX, selectedY, selectedXOption, selectedYOption } = useMemo(
    () => resolveAxisSelection({ xOptions, yOptions, requestedX, requestedY }),
    [xOptions, yOptions, requestedX, requestedY],
  );

  const selectedXColumnName = selectedXOption?.columnName ?? "";
  const selectedXDatatype = selectedXOption?.datatype ?? "";
  const requestedColumns = useMemo(
    () => (selectedXColumnName && selectedY ? [selectedXColumnName, selectedY] : []),
    [selectedXColumnName, selectedY],
  );

  const { isDataLoading, response } = useDatasetRows({
    activeRelation,
    features: requestedColumns,
    rowLimit: effectiveRowLimit,
  });

  const chartData = useMemo<ChartPoint[]>(
    () =>
      buildDatabaseChartPoints({
        rows: response.response,
        xColumnName: selectedXColumnName,
        yColumnName: selectedY,
        xDatatype: selectedXDatatype,
        kind,
      }),
    [response.response, selectedXColumnName, selectedY, selectedXDatatype, kind],
  );

  const statusMessage = resolveGenericChartStatusMessage({
    kind,
    selectedDataset: activeRelation,
    metadataError,
    isMetadataLoading,
    metadataCount: metadata.length,
    xOptionsCount: xOptions.length,
    yOptionsCount: yOptions.length,
    responseError: response.error,
    isDataLoading,
    hasConfiguration: Boolean(activeRelation && selectedX && selectedY),
    pointCount: chartData.length,
  });

  const xLabel = propXLabel ?? selectedXOption?.label ?? "";
  const yLabel = propYLabel ?? selectedYOption?.label ?? "";

  return {
    chartData,
    xLabel,
    yLabel,
    xDescription: getTooltipDescription(selectedXOption, xLabel || "Category"),
    yDescription: getTooltipDescription(selectedYOption, yLabel || "Value"),
    isNumericX: isNumericDatatype(selectedXDatatype),
    isBusy: isMetadataLoading || isDataLoading,
    statusMessage,
    controlsProps: {
      kind,
      truncationLimit:
        response.isTruncated && !isDataLoading
          ? (response.rowLimit ?? effectiveRowLimit)
          : undefined,
      selectedX,
      selectedY,
      xOptions,
      yOptions,
      onSelectX: setRequestedX,
      onSelectY: setRequestedY,
    },
  };
}

function GenericChartControlsToolbar({
  kind,
  showControls,
  truncationLimit,
  locale,
  selectedX,
  selectedY,
  xOptions,
  yOptions,
  onSelectX,
  onSelectY,
}: {
  kind: ChartKind;
  showControls: boolean;
  truncationLimit?: number | null;
  locale: string;
  selectedX: string;
  selectedY: string;
  xOptions: AxisOption[];
  yOptions: AxisOption[];
  onSelectX: (value: string) => void;
  onSelectY: (value: string) => void;
}) {
  if (!showControls && truncationLimit == null) return null;
  return (
    <>
      {showControls && (
        <div className="flex shrink-0 gap-2 rounded-md bg-slate-100/85 p-1 dark:bg-slate-800/85">
          <AxisSelect
            axis={kind === "pie" ? "Category" : "X"}
            value={selectedX}
            options={xOptions}
            onValueChange={onSelectX}
          />
          <AxisSelect
            axis={kind === "pie" ? "Value" : "Y"}
            value={selectedY}
            options={yOptions}
            onValueChange={onSelectY}
          />
        </div>
      )}

      {truncationLimit != null && (
        <ChartTruncationBanner rowLimit={truncationLimit} locale={locale} />
      )}
    </>
  );
}

/**
 * Generic dataset-explorer chart component that queries `ChartDatasetProvider` and `/api/columnMetadata`,
 * renders interactive column selectors, and delegates SVG rendering directly to the shared base `CartesianChartFrame`.
 *
 * @param props - Unique chart ID, renderer kind, and optional generic explorer configuration.
 * @returns Axis controls and a Recharts canvas or status banner.
 *
 * @example
 * ```tsx
 * import { GenericCartesianChart, ChartDatasetProvider } from "@/framework";
 * import { LoadingSpinnerProvider } from "@/components/plots/maps/utils/loadingSpinner";
 *
 * export function DatasetTrendPanel() {
 *   return (
 *     <LoadingSpinnerProvider>
 *       <ChartDatasetProvider initialDataset="aedes_albopictus_presence" initialRowLimit={100}>
 *         <GenericCartesianChart chartName="albopictus-trend" kind="line" rowLimit={100} />
 *       </ChartDatasetProvider>
 *     </LoadingSpinnerProvider>
 *   );
 * }
 * ```
 */
export function GenericCartesianChart({
  kind,
  showControls = true,
  rowLimit,
  xLabel: propXLabel,
  yLabel: propYLabel,
  ...restProps
}: GenericCartesianChartProps) {
  const locale = useLocale() || "en";
  const {
    chartData,
    xLabel,
    yLabel,
    xDescription,
    yDescription,
    isNumericX,
    isBusy,
    statusMessage,
    controlsProps,
  } = useGenericDatasetChartData({ kind, rowLimit, locale, propXLabel, propYLabel });

  return (
    <CartesianChartFrame
      {...restProps}
      kind={kind}
      locale={locale}
      chartData={chartData}
      xLabel={xLabel}
      yLabel={yLabel}
      xDescription={xDescription}
      yDescription={yDescription}
      isNumericX={isNumericX}
      isBusy={isBusy}
      statusMessage={statusMessage}
      toolbarSlot={
        <GenericChartControlsToolbar
          showControls={showControls}
          locale={locale}
          {...controlsProps}
        />
      }
    />
  );
}

export default GenericCartesianChart;
