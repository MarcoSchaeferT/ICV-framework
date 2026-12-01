/**
 * A substring filter can contain one value or several alternatives.
 *
 * @example
 * ```ts
 * import type { MapStringFilter } from "@/framework";
 *
 * const vectorNames: MapStringFilter = ["albopictus", "aegypti"];
 * ```
 */
export type MapStringFilter = string | string[];

/**
 * Normalizes an optional string or string array into non-empty filters.
 *
 * @param filter - One substring, alternatives, or no filter.
 * @returns Truthy string values in their original order; an empty array if disabled.
 */
export function getActiveStringFilters(filter?: MapStringFilter): string[] {
  const filters = Array.isArray(filter) ? filter : [filter];
  return filters.filter((value): value is string => Boolean(value));
}

/**
 * Determines whether a value passes optional include and exclude substring
 * filters. Multiple values in either filter use OR semantics.
 *
 * @param value - String to test; matching is case-sensitive.
 * @param includeFilter - Allowed substrings; omitted or empty values allow all.
 * @param excludeFilter - Rejected substrings; any match takes precedence.
 * @returns `true` when no exclusion matches and at least one inclusion matches,
 * or when the inclusion filter is disabled.
 */
export function passesStringFilters(
  value: string,
  includeFilter?: MapStringFilter,
  excludeFilter?: MapStringFilter,
): boolean {
  const includeFilters = getActiveStringFilters(includeFilter);
  const excludeFilters = getActiveStringFilters(excludeFilter);

  return (
    !excludeFilters.some((filter) => value.includes(filter)) &&
    (includeFilters.length === 0 ||
      includeFilters.some((filter) => value.includes(filter)))
  );
}

/**
 * Determines whether a dataset key passes both include and exclude
 * substring filters.
 *
 * Used by the dataset-selection dropdown to reduce the visible list to
 * only those datasets relevant to the current showcase or view.
 *
 * @param key            - The dataset key (relation name) to test.
 * @param includeFilter  - A single substring **or** an array of substrings.
 *                         The key must contain **at least one** non-empty
 *                         substring to pass. An empty string, empty array,
 *                         or `undefined` disables the include filter.
 * @param excludeFilter  - A single substring **or** an array of substrings.
 *                         If the key contains at least one non-empty substring
 *                         it is excluded regardless of the include filter.
 *                         An empty string, empty array, or `undefined` disables
 *                         the exclude filter.
 * @returns `true` if the dataset should be shown in the UI.
 *
 * @example
 * ```ts
 * isDatasetIncluded("t_2024_albopictus_predictions", "albopictus", "?");  // true
 * isDatasetIncluded("t_2024_aegypti_predictions",    "albopictus", "?");  // false
 * isDatasetIncluded("t_2024_albopictus_debug?",       "albopictus", "?"); // false (excluded)
 * isDatasetIncluded("anything",                       "",           "");  // true  (no filter)
 * ```
 */
export function isDatasetIncluded(
  key: string,
  includeFilter?: MapStringFilter,
  excludeFilter?: MapStringFilter,
): boolean {
  return passesStringFilters(key, includeFilter, excludeFilter);
}
