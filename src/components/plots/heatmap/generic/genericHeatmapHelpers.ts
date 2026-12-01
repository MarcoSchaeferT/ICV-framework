import {
  toFiniteNumberOrNull,
  type AxisOption,
} from "../../shared/chartMetadata";
import {
  heatmapCellKey,
  type HeatmapDatum,
} from "../base/heatmapBaseRenderer";

/** Resolves effective X, Y, and Value column selections against available metadata options. */
export function resolveGenericHeatmapAxisSelection({
  categoryOptions,
  numericOptions,
  requestedX,
  requestedY,
  requestedValue,
  fallbackXKey,
  fallbackYKey,
  fallbackValueKey,
}: {
  categoryOptions: AxisOption[];
  numericOptions: AxisOption[];
  requestedX: string;
  requestedY: string;
  requestedValue: string;
  fallbackXKey: string;
  fallbackYKey: string;
  fallbackValueKey: string;
}) {
  const selectedVal = numericOptions.some((o) => o.value === requestedValue)
    ? requestedValue
    : (numericOptions[0]?.value ?? fallbackValueKey);
  const selectedX = categoryOptions.some((o) => o.value === requestedX)
    ? requestedX
    : (categoryOptions.find((o) => o.value !== selectedVal)?.value ??
      categoryOptions[0]?.value ??
      fallbackXKey);
  const selectedY = categoryOptions.some((o) => o.value === requestedY)
    ? requestedY
    : (categoryOptions.find(
        (o) => o.value !== selectedX && o.value !== selectedVal,
      )?.value ??
      categoryOptions[0]?.value ??
      fallbackYKey);

  return {
    selectedX,
    selectedY,
    selectedVal,
    xOption: categoryOptions.find((o) => o.value === selectedX),
    yOption: categoryOptions.find((o) => o.value === selectedY),
    valOption: numericOptions.find((o) => o.value === selectedVal),
  };
}

/** Aggregates tabular database row records into unique `(x, y)` cells with averaged values. */
export function parseDatabaseHeatmapRows(
  rawData: unknown,
  xKey: string,
  yKey: string,
  valueKey: string,
): HeatmapDatum[] {
  if (!rawData || typeof rawData !== "object") return [];
  const payload = (rawData as { response?: unknown }).response;
  if (!Array.isArray(payload)) return [];

  const accumulator = new Map<
    string,
    { x: string | number; y: string | number; sum: number; count: number }
  >();

  for (const row of payload) {
    if (!row || typeof row !== "object") continue;
    const record = row as Record<string, unknown>;
    const rawX = record[xKey];
    const rawY = record[yKey];
    const numVal = toFiniteNumberOrNull(record[valueKey]);

    if (
      rawX === null ||
      rawX === undefined ||
      rawX === "" ||
      rawY === null ||
      rawY === undefined ||
      rawY === "" ||
      numVal === null
    ) {
      continue;
    }

    const x =
      typeof rawX === "number" || typeof rawX === "string"
        ? rawX
        : String(rawX);
    const y =
      typeof rawY === "number" || typeof rawY === "string"
        ? rawY
        : String(rawY);
    const key = heatmapCellKey(x, y);
    const existing = accumulator.get(key);
    if (existing) {
      existing.sum += numVal;
      existing.count += 1;
    } else {
      accumulator.set(key, { x, y, sum: numVal, count: 1 });
    }
  }

  return Array.from(accumulator.entries(), ([id, item]) => ({
    id,
    x: item.x,
    y: item.y,
    value: item.sum / item.count,
  }));
}
