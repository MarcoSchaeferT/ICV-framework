import stateMappersGermany from "@/app/helpers";
import { getCovidStateMapId } from "@/app/covidStates";
import type { DataTableRow } from "@/components/dataTableFeatures";
import type { ChartPoint } from "@/components/plots/cartesianChartsSetup/base/cartesianChartBaseContracts";
import { toFiniteNumberOrNull } from "@/components/plots/shared/chartMetadata";

/**
 * Extracts and sorts descending federal-state bar points from the COVID backend response.
 */
export function prepareCovidBarChartData(
  rawData: unknown,
  featureName?: string,
): ChartPoint[] {
  if (!rawData || typeof rawData !== "object") return [];
  const response = (rawData as { response?: unknown }).response;

  const points: ChartPoint[] = [];

  if (Array.isArray(response)) {
    response.forEach((entry, rowIndex) => {
      if (!entry || typeof entry !== "object") return;
      const record = entry as Record<string, unknown>;
      const rawValue = Array.isArray(record.feature)
        ? record.feature[0]
        : record.feature !== undefined
          ? record.feature
          : featureName
            ? record[featureName]
            : undefined;
      const y = toFiniteNumberOrNull(rawValue);
      const stateName = String(
        record.bundesland ?? record.Bundesland ?? record.name ?? "",
      );
      if (!stateName || y === null) return;

      points.push({
        x: stateName,
        y,
        rowIndex,
        raw: record,
      });
    });
  } else if (
    response &&
    typeof response === "object" &&
    Array.isArray((response as { features?: unknown }).features)
  ) {
    const typed = response as {
      features: unknown[];
      bundesland?: string[];
      geometry?: string[];
    };
    typed.features.forEach((feat, rowIndex) => {
      const y = toFiniteNumberOrNull(Array.isArray(feat) ? feat[0] : feat);
      const stateName = String(
        typed.bundesland?.[rowIndex] ?? typed.geometry?.[rowIndex] ?? "",
      );
      if (!stateName || y === null) return;

      points.push({
        x: stateName,
        y,
        rowIndex,
        raw: { bundesland: stateName },
      });
    });
  }

  return points.sort((a, b) => b.y - a.y);
}

/** Resolves the selected German federal state name matching bar-chart X values. */
export function getSelectedCovidStateName(selectedStateID: number): string {
  return stateMappersGermany.Map__ID_to_State(selectedStateID);
}

/** Formats full federal state names to compact two-letter tick abbreviations. */
export function formatCovidStateTick(value: string | number): string {
  return stateMappersGermany.Table__State_to_Abbr(String(value));
}

/** Handles clicking a federal-state bar to synchronize the shared map and table selection. */
export function handleCovidBarClick(
  point: ChartPoint,
  setSelectedStateID: (id: number) => void,
): void {
  const mapId = getCovidStateMapId(
    point.raw ?? { bundesland: String(point.x) },
  );
  if (mapId !== -1) setSelectedStateID(mapId);
}

/** Handles clicking a federal-state table row to synchronize `InterfaceContext`. */
export function handleCovidTableRowClick(
  row: DataTableRow,
  setTableRow: (row: DataTableRow) => void,
  setSelectedStateID: (id: number) => void,
): void {
  setTableRow(row);
  const mapId = getCovidStateMapId(row.original);
  if (mapId !== -1) setSelectedStateID(mapId);
}
