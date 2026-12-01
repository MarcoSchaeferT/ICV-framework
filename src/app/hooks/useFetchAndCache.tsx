import { useEffect, useState } from "react";
import { dbDATA } from "@/app/const_store";
import { isDatabaseQueryResponse, isDatabaseQueryUrl } from "@/app/db_query_contract";
import {
    clearAllBoundedCaches,
    clearAllBoundedCachesForUrl,
    createBoundedInflightCache,
    isAbortError,
} from "./boundedInflightCache";

/******************************
****** CUSTOM REACT HOOKS *****
*******************************/

function responseMatchesRequest(url: string, data: dbDATA): boolean {
    let expectedRelation = "";
    try {
        expectedRelation = new URL(url, "http://localhost").searchParams.get("relationName") || "";
    } catch {
        return true;
    }
    const actualRelation = typeof data?.relationName === "string" ? data.relationName : "";
    return !expectedRelation || !actualRelation || expectedRelation === actualRelation;
}

const jsonDataCache = createBoundedInflightCache<dbDATA>({
    isUsableEntry: responseMatchesRequest,
});

// Stable empty object reference — avoids creating a new {} on every render
const EMPTY_DATA = {} as dbDATA;

function serverErrorText(value: unknown): string | undefined {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
    const body = value as Record<string, unknown>;
    for (const key of ["error", "message", "detail"]) {
        if (typeof body[key] === "string" && body[key]) return body[key];
    }
    return undefined;
}

function hasResponseError(value: unknown): boolean {
    return value !== null && typeof value === "object" && !Array.isArray(value)
        && typeof (value as Record<string, unknown>).error === "string"
        && Boolean((value as Record<string, unknown>).error);
}

/**
 * Imperatively fetches JSON through the same bounded browser cache and
 * in-flight GET request deduplication table used by {@link useGetJSONData}.
 *
 * @param url - Absolute or relative API URL string to fetch.
 * @param signal - Optional abort signal releasing this caller's subscription; the
 *   underlying HTTP request aborts only when the last subscriber releases it.
 * @returns Parsed JSON on success, an `{ error, httpStatus? }` object on failure,
 *   or `undefined` when `url` is empty or aborted by `signal`.
 *
 * @remarks
 * Prefer {@link useGetJSONData} inside React components. Use this helper when
 * the set of URLs is dynamic (for example, fanning out across a runtime list of
 * database relations where Rules of Hooks prevent calling hooks in a loop).
 *
 * @see {@link useGetJSONData}
 * @see {@link clearCacheForUrl}
 * @see {@link clearDataCache}
 */
function fetchJSONWithCache(url: string, signal?: AbortSignal): Promise<dbDATA | undefined> {
    return jsonDataCache.fetch(
        url,
        (abortSignal, store) =>
            fetch(url, {
                method: "GET",
                signal: abortSignal,
            })
                .then(async (res) => {
                    let payload: unknown;
                    try {
                        payload = await res.json();
                    } catch (parseErr) {
                        if (abortSignal.aborted || isAbortError(parseErr)) {
                            return undefined;
                        }
                        console.error("Failed to parse JSON response from:", url, parseErr);
                        const message = res.ok
                            ? "Invalid non-JSON response from server"
                            : `ERROR while retrieving data from URL: '${url}' (HTTP ${res.status})`;
                        return (res.ok
                            ? { error: message }
                            : { error: message, httpStatus: res.status }) as dbDATA;
                    }

                    const isQuery = isDatabaseQueryUrl(url);
                    if (!res.ok) {
                        if (isQuery && isDatabaseQueryResponse(payload) && payload.error !== null) {
                            return payload as dbDATA;
                        }
                        const errorMSG = serverErrorText(payload)
                            ?? `ERROR while retrieving data from URL: '${url}' (HTTP ${res.status})`;
                        console.log("Expected server error gracefully caught:", errorMSG);
                        return { error: errorMSG, httpStatus: res.status } as dbDATA;
                    }
                    if (isQuery && !isDatabaseQueryResponse(payload)) {
                        return { error: "Invalid database query response from server" } as dbDATA;
                    }
                    let fetchedData = payload as dbDATA;

                    if (!responseMatchesRequest(url, fetchedData)) {
                        const actualRelation = fetchedData.relationName || "unknown";
                        fetchedData = {
                            error: `Discarded response for unexpected relation '${actualRelation}'.`,
                        } as dbDATA;
                    }

                    // Save to cache with size-bounded LRU (only if no error)
                    if (fetchedData !== null && typeof fetchedData === "object" && !hasResponseError(fetchedData)) {
                        const reportedLength = Number(
                            res.headers.get("X-Uncompressed-Length") ||
                            res.headers.get("Content-Length") ||
                            0
                        );
                        // Parsed JS arrays/objects need more memory than their JSON
                        // representation. The multiplier deliberately errs on the
                        // conservative side for cache eviction.
                        const estimatedHeapBytes = reportedLength > 0
                            ? Math.ceil(reportedLength * 2.5)
                            : 1024 * 1024;
                        store(fetchedData, estimatedHeapBytes);
                    }
                    return fetchedData;
                })
                .catch((error) => {
                    if (abortSignal.aborted || isAbortError(error)) {
                        return undefined; // Return undefined so waiters can detect abort
                    }
                    const errorMessage = error instanceof Error ? error.message : String(error);
                    const errorData: dbDATA = { error: `Fetch error: ${errorMessage}` } as dbDATA;
                    console.error("Fetch error:", error);
                    return errorData; // Return error data instead of re-throwing
                }),
        signal,
    );
}


/**
 * Fetches JSON with a bounded browser cache and shared in-flight GET requests.
 *
 * @param url - Absolute or relative API URL string to fetch.
 * @param isAllowed - Set to `false` to skip fetching; omitted values allow the request.
 * @param reloadKey - Optional counter or key incremented after cache eviction to
 *   re-evaluate the same URL in a mounted component.
 * @returns A tuple `[isLoadingData, data]`:
 * - `isLoadingData`: True while the current URL is pending or initializing.
 * - `data`: Parsed JSON on success, an `{ error, httpStatus? }` object on failure,
 *   or an empty object while disabled or before data is available.
 *
 * @remarks
 * Cache keys are exact URL strings. A usable cached value is available on the
 * initial render; responses expire after five minutes. Least recently used
 * eviction limits the cache to 32 entries and an estimated 256 MiB. Concurrent
 * subscribers to the same URL share a request. Its controller aborts when the
 * last subscriber releases it. Errors are returned in `data.error`, not thrown.
 * For `/api/getDataFromDB`, the complete validated error envelope is retained
 * even when the HTTP status is non-2xx. Other JSON endpoints return
 * `{ error, httpStatus? }` on non-2xx responses. The hook does not request
 * images, streams, or mutation endpoints.
 *
 * @see {@link InterfaceContextProvider} for global state shared by linked views.
 * @see {@link LeafD3MapLayerProps} for the Leaflet layer contract consuming `useGetJSONData`.
 * @see {@link clearDataCache} to flush all cached endpoints.
 * @see {@link clearCacheForUrl} to evict a specific endpoint.
 *
 * @example
 * ```tsx
 * import { apiRoutes, useGetJSONData } from "@/framework";
 *
 * // Replace the relation name with one available in your deployment.
 * function MosquitoObservationCount() {
 *   const url = apiRoutes.fetchDbData({
 *     relationName: "world_mosquitos_2014_2025_gdf_mosquito_amount",
 *     feature: "mosquito_amount",
 *     filterBy: "species",
 *     filterValue: "albopictus",
 *   });
 *   const [isLoading, rawData] = useGetJSONData(url);
 *   if (isLoading) return <span>Loading observations</span>;
 *   if (rawData.error) return <span>{rawData.error}</span>;
 *   return <span>{Array.isArray(rawData.response) ? rawData.response.length : 0} observations</span>;
 * }
 * ```
 */
function useGetJSONData(
    url: string,
    isAllowed?: boolean,
    reloadKey = 0,
): [isLoadingData: boolean, data: dbDATA] {

    const shouldFetch = url !== "" && isAllowed !== false;

    // STEP 1: Initialize state with synchronous cache check.
    // By reading the cache inside useState's lazy initializer we guarantee
    // that cached data is available from the very first render — no gap
    // between mount and effect, so no need for workarounds in the return.
    const [isLoadingData, setLoading] = useState(() => {
        if (!shouldFetch) return false;
        return jsonDataCache.peek(url) === undefined;
    });

    const [data, setData] = useState<dbDATA>(() => {
        if (!shouldFetch) return EMPTY_DATA;
        return jsonDataCache.peek(url) ?? EMPTY_DATA;
    });
    const [dataUrl, setDataUrl] = useState(() => shouldFetch ? url : "");
    const [dataReloadKey, setDataReloadKey] = useState(reloadKey);

    // STEP 2: Effect to handle URL / reloadKey changes and fetch data
    useEffect(() => {
        if (!shouldFetch) {
            // Reset to idle state when fetching is disabled (e.g. empty URL)
            setLoading(false); // eslint-disable-line react-hooks/set-state-in-effect
            setData(EMPTY_DATA);
            setDataUrl("");
            setDataReloadKey(reloadKey);
            return;
        }

        let isMounted = true;

        // STEP 2a: Synchronous cache check before fetching
        const cached = jsonDataCache.get(url);
        if (cached !== undefined) {
            // Cache is valid — synchronous setState is intentional here:
            // this is a data-fetching hook that reads from an in-memory cache.
            if (isMounted) {
                setData(cached);
                setDataUrl(url);
                setDataReloadKey(reloadKey);
                setLoading(false);
            }
            return () => {
                isMounted = false;
            };
        }

        // No valid cache, need to fetch - set loading state
        if (isMounted) {
            setLoading(true);
        }

        const controller = new AbortController();
        fetchJSONWithCache(url, controller.signal).then((fetchedData) => {
            if (!isMounted) return;
            if (fetchedData !== undefined) {
                setData(fetchedData);
                setDataUrl(url);
                setDataReloadKey(reloadKey);
            }
            setLoading(false);
        });

        return () => {
            isMounted = false;
            controller.abort();
        };

    }, [url, shouldFetch, reloadKey]);

    if (!shouldFetch) return [false, EMPTY_DATA];
    if (dataUrl !== url) return [true, EMPTY_DATA];
    if (dataReloadKey !== reloadKey) return [true, data];
    return [isLoadingData, data];
}

/**
 * Removes all stored JSON and binary responses from the browser cache.
 *
 * @remarks
 * This does not cancel in-flight requests or refetch mounted consumers. A
 * subsequent request for an evicted URL will fetch again unless an existing
 * in-flight request is still shared.
 *
 * @see {@link useGetJSONData}
 */
function clearDataCache() {
    clearAllBoundedCaches();
}

/**
 * Removes the entry for one exact URL string from the browser cache.
 *
 * @param url - The API endpoint URL to evict.
 * @remarks In-flight requests for the same URL continue; this only affects
 * subsequent cache reads.
 *
 * @see {@link useGetJSONData}
 * @see {@link clearDataCache}
 */
function clearCacheForUrl(url: string) {
    clearAllBoundedCachesForUrl(url);
}

/** Public client-data cache and retrieval API. */
export { useGetJSONData, fetchJSONWithCache, clearDataCache, clearCacheForUrl };
