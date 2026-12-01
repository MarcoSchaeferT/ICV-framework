"use client";

import { useMemo } from "react";
import { apiRoutes } from "@/app/api_routes";
import { useGetJSONData } from "@/app/hooks/useFetchAndCache";
import { useOptionalChartDataset } from "@/components/contexts/ChartDatasetContext";
import {
  DEFAULT_GENERIC_CHART_ROW_LIMIT,
  normalizeColumnMetadata,
  type MultiColumnResponse,
} from "./chartMetadata";

function extractRelationFromDataUrl(url: string): string {
  if (!url || !url.includes("?")) return "";
  try {
    const query = url.split("?")[1] ?? "";
    return new URLSearchParams(query).get("relationName") ?? "";
  } catch {
    return "";
  }
}

/**
 * Resolves the active dataset relation, row limit, and localized `/api/columnMetadata` options
 * for generic dataset-explorer widgets (`GenericCartesianChart`, `GenericHeatmap`).
 */
export function useDatasetMetadata({
  locale,
  propRelationName = "",
  dataURL = "",
  rowLimit,
  isLinked = true,
  excludedColumns,
}: {
  locale: string;
  propRelationName?: string;
  dataURL?: string;
  rowLimit?: number | null;
  isLinked?: boolean;
  excludedColumns?: readonly string[];
}) {
  const metadataLocale = locale === "de" ? "de" : "en";
  const datasetContext = useOptionalChartDataset();

  const hasExplicitSource = Boolean(dataURL || propRelationName);
  const sharedDataset =
    isLinked && !hasExplicitSource ? (datasetContext?.selectedDataset ?? "") : "";
  const activeRelation =
    propRelationName || sharedDataset || extractRelationFromDataUrl(dataURL);
  const effectiveRowLimit =
    rowLimit === undefined
      ? (datasetContext ? datasetContext.rowLimit : DEFAULT_GENERIC_CHART_ROW_LIMIT)
      : rowLimit;

  const metadataURL = activeRelation
    ? apiRoutes.columnMetadata({ relationName: activeRelation, lang: metadataLocale })
    : "";
  const [isMetadataLoading, rawMetadata] = useGetJSONData(metadataURL);
  const metadataError =
    !Array.isArray(rawMetadata) && typeof rawMetadata?.error === "string"
      ? rawMetadata.error || undefined
      : undefined;
  const metadata = useMemo(
    () => normalizeColumnMetadata(rawMetadata, excludedColumns),
    [rawMetadata, excludedColumns],
  );

  return {
    datasetContext,
    hasExplicitSource,
    activeRelation,
    effectiveRowLimit,
    isMetadataLoading,
    metadataError,
    metadata,
  };
}

/**
 * Executes `/api/fetchDbData` (or an explicit `dataURL`) for the requested column list.
 */
export function useDatasetRows({
  activeRelation,
  features,
  rowLimit,
  dataURL = "",
  canFetch = true,
}: {
  activeRelation: string;
  features: readonly string[];
  rowLimit: number | null;
  dataURL?: string;
  canFetch?: boolean;
}) {
  const uniqueFeatures = useMemo(
    () => Array.from(new Set(features.filter(Boolean))),
    [features],
  );

  const fetchURL = useMemo(() => {
    if (dataURL) return dataURL;
    if (canFetch && activeRelation && uniqueFeatures.length > 0) {
      return apiRoutes.fetchDbData({
        relationName: activeRelation,
        features: uniqueFeatures,
        limit: rowLimit ?? -1,
      });
    }
    return "";
  }, [dataURL, canFetch, activeRelation, uniqueFeatures, rowLimit]);

  const [isDataLoading, rawData] = useGetJSONData(fetchURL);
  const response = (rawData || {}) as unknown as MultiColumnResponse;

  return {
    shouldFetchData: Boolean(fetchURL),
    isDataLoading,
    rawData,
    response,
  };
}
