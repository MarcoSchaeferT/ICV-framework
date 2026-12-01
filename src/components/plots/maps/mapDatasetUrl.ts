import { apiRoutes } from "@/app/api_routes";

/**
 * Database-query parameters accepted by the shared API route builder.
 *
 * @remarks The map adds `responseFormat: "map-grid-v2"` for binary compact grid
 * transport when its selected layer supports that representation.
 */
export type FetchDbDataParams = Parameters<typeof apiRoutes.fetchDbData>[0];

/** Builds a database query URL for a map dataset, opting into `map-grid-v2` when requested. */
export function buildMapDatasetURL(
  params: FetchDbDataParams,
  compactGrid: boolean,
): string {
  return apiRoutes.fetchDbData({
    ...params,
    responseFormat: compactGrid ? "map-grid-v2" : undefined,
  });
}
