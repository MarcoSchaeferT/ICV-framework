/** Formats numeric chart and tooltip values using the active locale. */
export function formatChartValue(
  value: string | number | undefined,
  locale: string,
): string {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString(locale || "en", { maximumFractionDigits: 3 })
    : String(value ?? "N/A");
}
