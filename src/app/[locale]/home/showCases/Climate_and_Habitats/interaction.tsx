"use client";

import { useEffect, useMemo } from "react";
import { apiRoutes } from "@/app/api_routes";
import { monthNames, type dbDATA } from "@/app/const_store";
import { handleLoadDataError } from "@/app/helpers";
import { useGetJSONData } from "@/app/hooks/useFetchAndCache";
import { useInterfaceContext } from "@/components/contexts/InterfaceContext";
import {
  alignFeature_to_Metadata,
  metaDataT,
} from "@/components/plots/MetaDataHandler";
import type { ChartPoint } from "@/components/plots/cartesianChartsSetup/base/cartesianChartBaseContracts";
import { LinechartProps } from "@/components/plots/linechart/linechart";
import { toFiniteNumberOrNull } from "@/components/plots/shared/chartMetadata";
import {
  getGeometryCenter,
  getGridCellDims,
  getGridCellIndex,
  polygonParser,
} from "@/components/plots/maps/helpers";

interface SpatialLinePayload {
  geometry?: string[];
  features?: number[][];
}

/**
 * Converts a 12-month spatial gridcell response into monthly `ChartPoint[]`
 * for the matched grid cell (falling back to the first returned cell when no
 * grid cell is selected).
 */
export function prepareSpatialMonthlyLineData(
  rawData: unknown,
  selectedGridcellID: number,
  featureName: string,
  metaData: metaDataT,
): ChartPoint[] {
  const payload = (rawData as { response?: SpatialLinePayload } | null | undefined)
    ?.response;
  if (
    !payload ||
    !Array.isArray(payload.features) ||
    !Array.isArray(payload.geometry) ||
    payload.geometry.length === 0
  ) {
    return [];
  }

  let gridCellDims = { gridDimLat: 1, gridDimLng: 1 };
  let targetCellId = selectedGridcellID;

  if (targetCellId === -1) {
    const firstPoly = polygonParser(payload.geometry[0]);
    gridCellDims = getGridCellDims(firstPoly);
    const center = getGeometryCenter(firstPoly);
    targetCellId = getGridCellIndex(
      { lat: center[0], lng: center[1] },
      { lat: gridCellDims.gridDimLat, lng: gridCellDims.gridDimLng },
    );
  }

  let matchedIdx = -1;
  for (let i = 0; i < payload.geometry.length; i++) {
    const polygon = polygonParser(payload.geometry[i]);
    if (gridCellDims.gridDimLat === 1 && gridCellDims.gridDimLng === 1) {
      gridCellDims = getGridCellDims(polygon);
    }
    const center = getGeometryCenter(polygon);
    const cellIndex = getGridCellIndex(
      { lat: center[0], lng: center[1] },
      { lat: gridCellDims.gridDimLat, lng: gridCellDims.gridDimLng },
    );
    if (cellIndex === targetCellId) {
      matchedIdx = i;
      break;
    }
  }

  if (matchedIdx === -1) return [];

  const points: ChartPoint[] = [];
  payload.features.forEach((featureValues, monthIndex) => {
    const rawValue = toFiniteNumberOrNull(featureValues?.[matchedIdx]);
    if (rawValue === null) return;
    const { value } = alignFeature_to_Metadata(
      rawValue,
      featureName,
      metaData,
      true,
    );
    if (!Number.isFinite(value)) return;
    points.push({
      x: monthNames[monthIndex] ?? String(monthIndex + 1),
      y: value,
      rowIndex: monthIndex,
    });
  });
  return points;
}

/** Parameters accepted by {@link useSpatialFeatureLinechartProps}. */
export interface UseSpatialLinechartParams {
  chartName: string;
  dataURL: string;
  featureRaw: string;
  locale: string;
  yDomain?: [number, number];
}

/**
 * Fetches spatial feature series + metadata, tracks loading, and returns a
 * configured `LinechartProps` object ready for `<LinechartComponent />`.
 */
export function useSpatialFeatureLinechartProps({
  chartName,
  dataURL,
  featureRaw,
  locale,
  yDomain,
}: UseSpatialLinechartParams): LinechartProps {
  const {
    curFeature,
    curMonth,
    setCurMonth,
    selectedGridcellID,
  } = useInterfaceContext();

  const [isDataLoading, rawData] = useGetJSONData(dataURL);
  const [isMetaLoading, rawMetaData] = useGetJSONData(
    apiRoutes.getDatasetsMetadata({ LANGID: locale || "en" }),
  );
  const requestErrors = [
    handleLoadDataError(isDataLoading, rawData as unknown as dbDATA),
    handleLoadDataError(isMetaLoading, rawMetaData as unknown as dbDATA),
  ].filter((error): error is string => error !== undefined);
  const errorMessage = [...new Set(requestErrors)].join("; ");

  useEffect(() => {
    if (curMonth === -1) {
      const parts = curFeature.split("_");
      const parsedMonth =
        parts.length > 1 && !curFeature.includes("prob")
          ? parseInt(parts[1], 10)
          : -1;
      if (Number.isFinite(parsedMonth) && parsedMonth !== -1) {
        setCurMonth(parsedMonth);
      }
    }
  }, [curFeature, curMonth, setCurMonth]);

  const featureKey = useMemo(() => {
    try {
      const query = dataURL.split("?")[1] ?? "";
      return (
        new URLSearchParams(query).get("feature")?.replace(/[_*]/g, "") ??
        featureRaw.replace(/_\d+$/, "")
      );
    } catch {
      return featureRaw.replace(/_\d+$/, "");
    }
  }, [dataURL, featureRaw]);

  const metaData = useMemo(
    () => (rawMetaData || {}) as unknown as metaDataT,
    [rawMetaData],
  );

  const points = useMemo(
    () =>
      prepareSpatialMonthlyLineData(
        rawData,
        selectedGridcellID,
        `${featureKey}_1`,
        metaData,
      ),
    [rawData, selectedGridcellID, featureKey, metaData],
  );

  const yLabel = useMemo(() => {
    if (isDataLoading || isMetaLoading || !rawMetaData || !featureKey) {
      return "Loading...";
    }
    const { unit } = alignFeature_to_Metadata(1, `${featureKey}_1`, metaData);
    return `${featureKey} [${unit}]`;
  }, [isDataLoading, isMetaLoading, rawMetaData, featureKey, metaData]);

  const featureDescription = metaData?.[`${featureKey}_1`]?.description || featureKey;

  return useMemo(() => {
    const props = LinechartProps(
      chartName,
      false,
      yDomain,
      true,
      points,
    );
    props.isLoading = isDataLoading || isMetaLoading;
    props.errorMessage = errorMessage;
    props.xLabel = "";
    props.yLabel = yLabel;
    props.featureDescription = featureDescription;
    if (points.length > 0 && curMonth > 0) {
      const selectedPoint = points.find((pt) => pt.rowIndex === curMonth - 1);
      if (selectedPoint) {
        props.selectedXval = {
          x: selectedPoint.x,
          label: selectedPoint.y.toLocaleString(locale, {
            maximumFractionDigits: 3,
          }),
        };
      }
    }
    props.onClickEvent = (pt) => setCurMonth(pt.rowIndex + 1);
    return props;
  }, [
    chartName,
    locale,
    yDomain,
    points,
    isDataLoading,
    isMetaLoading,
    errorMessage,
    yLabel,
    featureDescription,
    curMonth,
    setCurMonth,
  ]);
}
