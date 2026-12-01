/**
 * Generic TTL + entry/byte-bounded LRU cache with subscriber-refcounted
 * in-flight request deduplication and `AbortSignal` unsubscription.
 *
 * @remarks
 * Free of React and Next.js runtime dependencies so it can be shared between
 * JSON (`useGetJSONData`) and binary (`useBinaryGridData`) data layers and
 * exercised directly under `node --test`.
 */

interface CacheEntry<TData> {
    data: TData;
    timestamp: number;
    sizeBytes: number;
}

interface InflightRequest<TResult> {
    promise: Promise<TResult | undefined>;
    controller: AbortController;
    subscribers: number;
}

export interface BoundedInflightCacheOptions<TData> {
    /** Cache entry time-to-live in milliseconds. @defaultValue 300000 (5 minutes) */
    ttlMs?: number;
    /** Maximum number of retained entries before LRU eviction. @defaultValue 32 */
    maxEntries?: number;
    /** Maximum estimated byte budget across retained entries. @defaultValue 268435456 (256 MiB) */
    maxBytes?: number;
    /** Optional predicate validating whether a cached value matches the requested URL. */
    isUsableEntry?: (url: string, data: TData) => boolean;
    /** Optional expander mapping a logical URL to derived cache keys during `delete(url)`. */
    deriveEvictionUrls?: (url: string) => string[];
}

export interface BoundedInflightCacheStats {
    size: number;
    totalBytes: number;
    inflightCount: number;
}

export interface BoundedInflightCache<TData, TResult = TData> {
    /**
     * Reads a non-expired usable cache entry without mutating LRU order
     * (safe for synchronous React `useState` initializers).
     */
    peek(url: string): TData | undefined;
    /**
     * Reads a non-expired usable cache entry and marks it as most-recently-used.
     */
    get(url: string): TData | undefined;
    /**
     * Stores `data` with its byte cost, evicting expired and oldest LRU entries
     * as needed to stay within `maxEntries` and `maxBytes`.
     */
    set(url: string, data: TData, sizeBytes: number): void;
    /** Removes a single URL from the cache. */
    delete(url: string): void;
    /** Removes all entries from the cache and resets total byte tracking. */
    clear(): void;
    /** Returns current entry count, byte usage, and active in-flight request count. */
    getStats(): BoundedInflightCacheStats;
    /**
     * Deduplicates concurrent fetches for `url`, sharing one `AbortController`
     * that aborts only after its last subscriber aborts.
     */
    fetch(
        url: string,
        loader: (
            signal: AbortSignal,
            store: (data: TData, sizeBytes: number) => void,
        ) => Promise<TResult | undefined>,
        signal?: AbortSignal,
    ): Promise<TResult | undefined>;
}

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 32;
const DEFAULT_MAX_BYTES = 256 * 1024 * 1024;

interface RegisteredCacheHandle {
    clear(): void;
    delete(url: string): void;
}

const registeredCaches = new Set<RegisteredCacheHandle>();

/**
 * Returns `true` when `error` is a standard DOM/Fetch `AbortError`.
 */
export function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

/**
 * Clears all registered bounded in-flight caches across the application
 * (e.g., both JSON dataset responses and binary `map-grid-v2` frames).
 */
export function clearAllBoundedCaches(): void {
    registeredCaches.forEach((cache) => {
        cache.clear();
    });
}

/**
 * Evicts a single exact URL from all registered bounded in-flight caches.
 */
export function clearAllBoundedCachesForUrl(url: string): void {
    registeredCaches.forEach((cache) => {
        cache.delete(url);
    });
}

/**
 * Creates a TTL- and LRU-bounded cache with subscriber-refcounted in-flight
 * request deduplication.
 */
export function createBoundedInflightCache<TData, TResult = TData>(
    options: BoundedInflightCacheOptions<TData> = {},
): BoundedInflightCache<TData, TResult> {
    const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    const isUsableEntry = options.isUsableEntry;
    const deriveEvictionUrls = options.deriveEvictionUrls;

    const entries = new Map<string, CacheEntry<TData>>();
    const inflight = new Map<string, InflightRequest<TResult>>();
    let totalBytes = 0;

    function removeSingleEntry(url: string): void {
        const entry = entries.get(url);
        if (entry) {
            totalBytes = Math.max(0, totalBytes - entry.sizeBytes);
            entries.delete(url);
        }
    }

    function removeEntry(url: string): void {
        removeSingleEntry(url);
        if (deriveEvictionUrls) {
            for (const derivedUrl of deriveEvictionUrls(url)) {
                removeSingleEntry(derivedUrl);
            }
        }
    }

    function getValidEntry(url: string, evictInvalid: boolean): CacheEntry<TData> | undefined {
        const entry = entries.get(url);
        if (!entry) return undefined;
        if (isUsableEntry && !isUsableEntry(url, entry.data)) {
            if (evictInvalid) removeSingleEntry(url);
            return undefined;
        }
        if (Date.now() - entry.timestamp >= ttlMs) {
            if (evictInvalid) removeSingleEntry(url);
            return undefined;
        }
        return entry;
    }

    function peek(url: string): TData | undefined {
        return getValidEntry(url, false)?.data;
    }

    function get(url: string): TData | undefined {
        const entry = getValidEntry(url, true);
        if (!entry) return undefined;
        entries.delete(url);
        entries.set(url, entry);
        return entry.data;
    }

    function set(url: string, data: TData, sizeBytes: number): void {
        if (isUsableEntry && !isUsableEntry(url, data)) return;
        if (sizeBytes > maxBytes) return;

        const now = Date.now();
        entries.forEach((entry, key) => {
            if (now - entry.timestamp >= ttlMs) {
                removeSingleEntry(key);
            }
        });

        removeSingleEntry(url);

        while (entries.size >= maxEntries || totalBytes + sizeBytes > maxBytes) {
            const oldest = entries.keys().next().value;
            if (oldest === undefined) break;
            removeSingleEntry(oldest);
        }

        entries.set(url, { data, timestamp: now, sizeBytes });
        totalBytes += sizeBytes;
    }

    function clear(): void {
        entries.clear();
        totalBytes = 0;
    }

    function getStats(): BoundedInflightCacheStats {
        return {
            size: entries.size,
            totalBytes,
            inflightCount: inflight.size,
        };
    }

    function releaseInflight(url: string, request: InflightRequest<TResult>): void {
        const current = inflight.get(url);
        if (current !== request) return;
        current.subscribers = Math.max(0, current.subscribers - 1);
        if (current.subscribers === 0) {
            inflight.delete(url);
            current.controller.abort();
        }
    }

    function startInflight(
        url: string,
        loader: (
            signal: AbortSignal,
            store: (data: TData, sizeBytes: number) => void,
        ) => Promise<TResult | undefined>,
    ): InflightRequest<TResult> {
        const controller = new AbortController();
        const requestEntry: InflightRequest<TResult> = {
            promise: Promise.resolve(undefined),
            controller,
            subscribers: 1,
        };

        const store = (data: TData, sizeBytes: number) => {
            if (controller.signal.aborted) return;
            set(url, data, sizeBytes);
        };

        const fetchPromise = loader(controller.signal, store).finally(() => {
            if (inflight.get(url) === requestEntry) {
                inflight.delete(url);
            }
        });

        requestEntry.promise = fetchPromise;
        inflight.set(url, requestEntry);
        return requestEntry;
    }

    function fetchWithDedup(
        url: string,
        loader: (
            signal: AbortSignal,
            store: (data: TData, sizeBytes: number) => void,
        ) => Promise<TResult | undefined>,
        signal?: AbortSignal,
    ): Promise<TResult | undefined> {
        if (!url || signal?.aborted) {
            return Promise.resolve(undefined);
        }

        const cached = get(url);
        if (cached !== undefined) {
            return Promise.resolve(cached as unknown as TResult);
        }

        let requestEntry = inflight.get(url);
        if (requestEntry) {
            requestEntry.subscribers += 1;
        } else {
            requestEntry = startInflight(url, loader);
        }

        if (!signal) {
            return requestEntry.promise;
        }

        return new Promise<TResult | undefined>((resolve, reject) => {
            let settled = false;
            const onAbort = () => {
                if (settled) return;
                settled = true;
                releaseInflight(url, requestEntry);
                resolve(undefined);
            };

            if (signal.aborted) {
                onAbort();
                return;
            }

            signal.addEventListener('abort', onAbort, { once: true });
            requestEntry.promise.then(
                (result) => {
                    if (settled) return;
                    settled = true;
                    signal.removeEventListener('abort', onAbort);
                    resolve(result);
                },
                (error) => {
                    if (settled) return;
                    settled = true;
                    signal.removeEventListener('abort', onAbort);
                    if (requestEntry.controller.signal.aborted || isAbortError(error)) {
                        resolve(undefined);
                    } else {
                        reject(error);
                    }
                },
            );
        });
    }

    const cache: BoundedInflightCache<TData, TResult> = {
        peek,
        get,
        set,
        delete: removeEntry,
        clear,
        getStats,
        fetch: fetchWithDedup,
    };

    registeredCaches.add(cache);
    return cache;
}
