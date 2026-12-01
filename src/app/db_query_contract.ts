/** One row returned by a selected-column or single-feature database query. */
export type DatabaseQueryRow = Record<string, unknown>;

/** Legacy numbered-column series used by multi-month charts. */
export interface DatabaseFeatureSeries {
  geometry: string[];
  features: unknown[][];
}

/** Shapes currently returned by the JSON database query modes. */
export type DatabaseQueryPayload =
  | DatabaseQueryRow[]
  | DatabaseFeatureSeries
  | { min_val: unknown; max_val: unknown };

interface DatabaseQueryEnvelopeBase {
  relationName: string;
  header: string[];
  isTruncated: boolean;
  rowLimit: number | null;
}

/** Successful `/api/getDataFromDB` response; narrow `response` for the selected query mode. */
export interface DatabaseQuerySuccess<TPayload = unknown> extends DatabaseQueryEnvelopeBase {
  response: TPayload;
  error: null;
}

/** Failed `/api/getDataFromDB` response, including non-2xx HTTP responses. */
export interface DatabaseQueryFailure extends DatabaseQueryEnvelopeBase {
  response: null;
  error: string;
}

/** The database endpoint's stable envelope. `response` depends on the requested mode. */
export type DatabaseQueryResponse<TPayload = unknown> =
  | DatabaseQuerySuccess<TPayload>
  | DatabaseQueryFailure;

/** Check the shared envelope without walking potentially large result arrays. */
export function isDatabaseQueryResponse(value: unknown): value is DatabaseQueryResponse {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  return typeof data.relationName === "string"
    && Array.isArray(data.header)
    && data.header.every((column) => typeof column === "string")
    && "response" in data
    && typeof data.isTruncated === "boolean"
    && (data.rowLimit === null || (Number.isInteger(data.rowLimit) && Number(data.rowLimit) >= 0))
    && (data.error === null || (typeof data.error === "string" && data.error.length > 0 && data.response === null));
}

/** Match only the proxied Flask database-query route, not other `/api` JSON endpoints. */
export function isDatabaseQueryUrl(url: string): boolean {
  try {
    return new URL(url, "http://localhost").pathname.replace(/\/$/, "") === "/api/getDataFromDB";
  } catch {
    return false;
  }
}
