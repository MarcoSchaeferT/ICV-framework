/** Shared localized column-metadata contract returned by `/api/columnMetadata`. */
export interface ColumnMetadata {
  /** Database column identifier. */
  column_name: string;
  /** Backend datatype used to determine eligible chart axes and value fields. */
  datatype: "string" | "float" | "int" | "date" | string;
  /** Physical or count unit, when available. */
  dimension?: string;
  /** Human-readable column description, when available. */
  description?: string;
  /** Backend availability flag; generic exploration widgets do not filter on it. */
  availability?: boolean;
}

/** One metadata-derived option for a chart axis or value selector. */
export interface AxisOption {
  /** Backend field identifier stored as the select value. */
  value: string;
  /** Original database column name. */
  columnName: string;
  /** Datatype used to classify the axis. */
  datatype: string;
  /** Human-readable selector label, including unit where available. */
  label: string;
  /** Optional metadata explanation shown in tooltips. */
  description?: string;
}

/** Task-specific database payload shared by multi-column generic visualizations. */
export interface MultiColumnResponse {
  /** Records keyed by requested database column name. */
  response?: Record<string, unknown>[];
  /** Backend error message, if the request failed. */
  error?: string;
  /** Whether the backend stopped after the requested row limit. */
  isTruncated?: boolean;
  /** Effective row limit reported with a truncated response. */
  rowLimit?: number;
}

/** Default maximum rows requested by generic chart views. @defaultValue 100 */
export const DEFAULT_GENERIC_CHART_ROW_LIMIT = 100;

const NUMERIC_DATATYPES = new Set(["float", "int"]);
const DEFAULT_EXCLUDED_COLUMNS = ["id", "geometry"] as const;

/** Checks whether a backend datatype is numeric (`float` or `int`). */
export function isNumericDatatype(datatype: string): boolean {
  return NUMERIC_DATATYPES.has(datatype);
}

/**
 * Parses a finite numeric value without coercing missing values (`null`, `undefined`,
 * empty/whitespace strings) or booleans to `0` / `1`.
 *
 * @param value - Raw value from a database record or column array.
 * @returns Finite number, or `null` when missing, non-numeric, or non-finite.
 */
export function toFiniteNumberOrNull(value: unknown): number | null {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    typeof value === "boolean"
  ) {
    return null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Formats a column metadata entry as a selector label including its unit. */
export function formatAxisOptionLabel(column: ColumnMetadata): string {
  const unit = column.dimension && column.dimension !== "NA" ? ` [${column.dimension}]` : "";
  return `${column.column_name}${unit}`;
}

/** Converts one column metadata entry into a selector option. */
export function toAxisOption(column: ColumnMetadata): AxisOption {
  return {
    value: column.column_name,
    columnName: column.column_name,
    datatype: column.datatype,
    label: formatAxisOptionLabel(column),
    description: column.description,
  };
}

/** Filters raw metadata records to chart-eligible columns, excluding technical fields. */
export function normalizeColumnMetadata(
  rawMetadata: unknown,
  excludedColumns: readonly string[] = DEFAULT_EXCLUDED_COLUMNS,
): ColumnMetadata[] {
  if (!Array.isArray(rawMetadata)) return [];
  const excluded = new Set(excludedColumns.map((col) => col.toLowerCase()));
  return (rawMetadata as ColumnMetadata[]).filter((column) => {
    const columnName = column.column_name?.toLowerCase();
    return Boolean(columnName) && !excluded.has(columnName);
  });
}

/** Builds numeric selector options (`float` / `int`) from normalized column metadata. */
export function createNumericAxisOptions(metadata: ColumnMetadata[]): AxisOption[] {
  return metadata
    .filter((column) => isNumericDatatype(column.datatype))
    .map(toAxisOption);
}
