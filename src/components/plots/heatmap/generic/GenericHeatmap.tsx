"use client";

import { useMemo, useState } from "react";
import { useLocale } from "next-intl";
import { dbDATA } from "@/app/const_store";
import { handleLoadDataError, PrintDataLoadingErrors } from "@/app/helpers";
import {
  createNumericAxisOptions,
  toAxisOption,
  type AxisOption,
  type MultiColumnResponse,
} from "../../shared/chartMetadata";
import {
  AxisSelect,
  ChartTruncationBanner,
} from "../../shared/ChartToolbarParts";
import { ColorMapSelector } from "../../shared/ColorMapSelector";
import {
  useDatasetMetadata,
  useDatasetRows,
} from "../../shared/useGenericDatasetQuery";
import {
  HeatmapBaseCanvas,
  type BaseHeatmapProps,
  type HeatmapColorScheme,
  type HeatmapDatum,
} from "../base/heatmapBaseRenderer";
import {
  parseDatabaseHeatmapRows,
  resolveGenericHeatmapAxisSelection,
} from "./genericHeatmapHelpers";

const HEATMAP_EXCLUDED_COLUMNS = [
  "id",
  "geometry",
  "pdb_content",
  "score_matrix",
] as const;

/**
 * Props specific to the generic dataset/database heatmap branch (`layoutTemplates` / `SidebarRight`).
 */
export interface GenericDatasetHeatmapProps {
  /** Encoded database API URL produced by `apiRoutes.fetchDbData`. @defaultValue "" */
  dataURL?: string;
  /** Optional database relation name (used directly or combined with column selectors). */
  relationName?: string;
  /** Column name mapped to the X axis when parsing database records. @defaultValue "x" */
  xKey?: string;
  /** Column name mapped to the Y axis when parsing database records. @defaultValue "y" */
  yKey?: string;
  /** Column name mapped to the numeric cell value when parsing database records. @defaultValue "value" */
  valueKey?: string;
  /** Toggles the X / Y / Value / Color toolbar (defaults to `true` in `ChartDatasetProvider` explorer mode). */
  showControls?: boolean;
  /** Maximum number of rows requested when querying via `relationName` or `ChartDatasetProvider`. */
  rowLimit?: number | null;
}

/**
 * Combined props accepted by {@link GenericHeatmap}.
 * Extends {@link BaseHeatmapProps} and {@link GenericDatasetHeatmapProps}.
 */
export interface GenericHeatmapProps
  extends BaseHeatmapProps,
    GenericDatasetHeatmapProps {}

/** Renders the generic dataset X/Y/Value selectors, color scheme dropdown, and truncation banner. */
function GenericHeatmapControlsToolbar({
  showControls,
  isDataLoading,
  response,
  effectiveRowLimit,
  locale,
  selectedX,
  selectedY,
  selectedVal,
  categoryOptions,
  numericOptions,
  onSelectX,
  onSelectY,
  onSelectValue,
  scheme,
  onSelectScheme,
}: {
  showControls: boolean;
  isDataLoading: boolean;
  response?: MultiColumnResponse;
  effectiveRowLimit: number | null;
  locale: string;
  selectedX: string;
  selectedY: string;
  selectedVal: string;
  categoryOptions: AxisOption[];
  numericOptions: AxisOption[];
  onSelectX: (value: string) => void;
  onSelectY: (value: string) => void;
  onSelectValue: (value: string) => void;
  scheme: HeatmapColorScheme;
  onSelectScheme: (scheme: HeatmapColorScheme) => void;
}) {
  return (
    <>
      {showControls && (
        <div className="flex shrink-0 flex-wrap gap-2 rounded-md bg-slate-100/85 p-1 dark:bg-slate-800/85">
          <AxisSelect axis="X" value={selectedX} options={categoryOptions} onValueChange={onSelectX} />
          <AxisSelect axis="Y" value={selectedY} options={categoryOptions} onValueChange={onSelectY} />
          <AxisSelect axis="Value" value={selectedVal} options={numericOptions} onValueChange={onSelectValue} />
          <div className="flex items-center gap-1">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Color:
            </span>
            <ColorMapSelector
              value={scheme}
              onValueChange={onSelectScheme}
              compact
              triggerClassName="h-7 w-36 bg-white/85 px-2 text-[11px] dark:bg-slate-900/85"
              ariaLabel="Color"
            />
          </div>
        </div>
      )}

      {!isDataLoading && response?.isTruncated && (
        <ChartTruncationBanner
          rowLimit={response.rowLimit ?? effectiveRowLimit}
          locale={locale}
        />
      )}
    </>
  );
}

/**
 * Generic dataset-explorer heatmap that queries `ChartDatasetProvider` and `/api/columnMetadata`,
 * renders X/Y/Value/Color controls, and delegates rendering to `HeatmapBaseCanvas`.
 */
export function GenericHeatmap({
  dataURL = "",
  relationName: propRelationName = "",
  xKey = "x",
  yKey = "y",
  valueKey = "value",
  xLabel,
  yLabel,
  valueLabel,
  isLinked = true,
  showControls,
  rowLimit,
  colorScheme = "interpolateMagma",
  ...canvasProps
}: GenericHeatmapProps) {
  const locale = useLocale() || "en";

  const {
    datasetContext,
    hasExplicitSource,
    activeRelation,
    effectiveRowLimit,
    isMetadataLoading,
    metadata,
  } = useDatasetMetadata({
    locale,
    propRelationName,
    dataURL,
    rowLimit,
    isLinked,
    excludedColumns: HEATMAP_EXCLUDED_COLUMNS,
  });

  const resolvedShowControls = showControls ?? (isLinked && !hasExplicitSource);

  const [requestedX, setRequestedX] = useState(xKey);
  const [requestedY, setRequestedY] = useState(yKey);
  const [requestedValue, setRequestedValue] = useState(valueKey);
  const [schemeOverride, setSchemeOverride] = useState<{
    base: HeatmapColorScheme;
    selected: HeatmapColorScheme;
  } | null>(null);

  const scheme =
    schemeOverride?.base === colorScheme ? schemeOverride.selected : colorScheme;

  const categoryOptions = useMemo<AxisOption[]>(
    () => metadata.map(toAxisOption),
    [metadata],
  );
  const numericOptions = useMemo<AxisOption[]>(
    () => createNumericAxisOptions(metadata),
    [metadata],
  );

  const { selectedX, selectedY, selectedVal, xOption, yOption, valOption } =
    useMemo(
      () =>
        resolveGenericHeatmapAxisSelection({
          categoryOptions,
          numericOptions,
          requestedX,
          requestedY,
          requestedValue,
          fallbackXKey: xKey,
          fallbackYKey: yKey,
          fallbackValueKey: valueKey,
        }),
      [
        categoryOptions,
        numericOptions,
        requestedX,
        requestedY,
        requestedValue,
        xKey,
        yKey,
        valueKey,
      ],
    );

  const canFetchFromMetadata =
    !isMetadataLoading &&
    categoryOptions.length > 0 &&
    numericOptions.length > 0;
  const requestedFeatures = useMemo(
    () => [selectedX, selectedY, selectedVal],
    [selectedX, selectedY, selectedVal],
  );

  const { shouldFetchData, isDataLoading, rawData, response } = useDatasetRows({
    activeRelation,
    features: requestedFeatures,
    rowLimit: effectiveRowLimit,
    dataURL,
    canFetch: canFetchFromMetadata,
  });

  const cells = useMemo<HeatmapDatum[]>(
    () =>
      shouldFetchData
        ? parseDatabaseHeatmapRows(rawData, selectedX, selectedY, selectedVal)
        : [],
    [shouldFetchData, rawData, selectedX, selectedY, selectedVal],
  );

  const errors = shouldFetchData
    ? [handleLoadDataError(isDataLoading, rawData as unknown as dbDATA)]
    : [];
  const isBusy =
    (Boolean(activeRelation) && isMetadataLoading) ||
    (shouldFetchData && isDataLoading);
  const awaitingSharedDataset =
    Boolean(datasetContext) && resolvedShowControls && !activeRelation;

  const emptyMessage = awaitingSharedDataset
    ? "Select a dataset in the sidebar to configure the heatmap."
    : cells.length === 0 && !isBusy
      ? "No valid 2D heatmap data available."
      : null;

  const resolvedValueLabel =
    valueLabel ??
    (valOption?.description && valOption.description !== "NA"
      ? valOption.description
      : (valOption?.label ?? selectedVal));

  return (
    <HeatmapBaseCanvas
      {...canvasProps}
      cells={cells}
      xLabel={xLabel ?? xOption?.label ?? selectedX}
      yLabel={yLabel ?? yOption?.label ?? selectedY}
      valueLabel={resolvedValueLabel}
      locale={locale}
      colorScheme={scheme}
      isLinked={isLinked}
      isBusy={isBusy}
      emptyMessage={emptyMessage}
      topSlot={
        <>
          {shouldFetchData && <PrintDataLoadingErrors listOfErrors={errors} />}
          <GenericHeatmapControlsToolbar
            showControls={resolvedShowControls}
            isDataLoading={isDataLoading}
            response={response}
            effectiveRowLimit={effectiveRowLimit}
            locale={locale}
            selectedX={selectedX}
            selectedY={selectedY}
            selectedVal={selectedVal}
            categoryOptions={categoryOptions}
            numericOptions={numericOptions}
            onSelectX={setRequestedX}
            onSelectY={setRequestedY}
            onSelectValue={setRequestedValue}
            scheme={scheme}
            onSelectScheme={(selected) =>
              setSchemeOverride({ base: colorScheme, selected })
            }
          />
        </>
      }
    />
  );
}

export default GenericHeatmap;
