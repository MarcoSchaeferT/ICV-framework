import { useEffect, useState } from 'react';
import {
    createBoundedInflightCache,
    isAbortError,
} from '@/app/hooks/boundedInflightCache';
import {
    buildPackedGeometry,
    combineGeometryAndValues,
    parseBinaryGridFrame,
    type BinaryGridFrame,
    type PackedGridData,
} from '../deck/binaryGridCodec';
import type { GridCellSize } from '../types';

type BinaryFetchResult = BinaryGridFrame | { error: string };

const binaryGridCache = createBoundedInflightCache<BinaryGridFrame, BinaryFetchResult>({
    deriveEvictionUrls: (url) => {
        if (!isBinaryGridCapableUrl(url)) return [];
        try {
            if (new URL(url, 'http://localhost').searchParams.has('part')) {
                return [];
            }
        } catch {
            return [];
        }
        const { geometryUrl, valuesUrl, fullUrl } = deriveBinaryGridUrls(url);
        return [geometryUrl, valuesUrl, fullUrl];
    },
});

function fetchBinaryGridWithCache(
    url: string,
    signal?: AbortSignal,
): Promise<BinaryFetchResult | undefined> {
    return binaryGridCache.fetch(
        url,
        (abortSignal, store) =>
            fetch(url, { method: 'GET', signal: abortSignal })
                .then(async (res) => {
                    if (!res.ok) {
                        let errorMessage = `ERROR retrieving binary grid (${res.status})`;
                        try {
                            const errJson = (await res.json()) as { error?: string };
                            if (typeof errJson?.error === 'string' && errJson.error) {
                                errorMessage = errJson.error;
                            }
                        } catch {
                            // Non-JSON error response
                        }
                        return { error: errorMessage };
                    }

                    const arrayBuffer = await res.arrayBuffer();
                    const frame = parseBinaryGridFrame(arrayBuffer);
                    store(frame, arrayBuffer.byteLength);
                    return frame;
                })
                .catch((error) => {
                    if (abortSignal.aborted || isAbortError(error)) {
                        return undefined;
                    }
                    return { error: error instanceof Error ? error.message : String(error) };
                }),
        signal,
    );
}

/**
 * Returns true when `url` targets `/api/getDataFromDB` for a single compact grid feature
 * compatible with `map-grid-v2` binary transport.
 */
export function isBinaryGridCapableUrl(url: string): boolean {
    if (!url) return false;
    try {
        const parsed = new URL(url, 'http://localhost');
        if (parsed.pathname.replace(/\/$/, '') !== '/api/getDataFromDB') return false;
        if (!parsed.searchParams.get('relationName')) return false;
        if (parsed.searchParams.get('features')) return false;
        if (parsed.searchParams.get('task')) return false;
        const feature = parsed.searchParams.get('feature') ?? '';
        if (feature.toUpperCase() === 'ALL' || feature.endsWith('*')) return false;
        return true;
    } catch {
        return false;
    }
}

/**
 * Splits a `/api/getDataFromDB` dataset URL into shared `geometry`, per-feature `values`,
 * and atomic `full` fallback URLs for `map-grid-v2`.
 */
export function deriveBinaryGridUrls(url: string): {
    geometryUrl: string;
    valuesUrl: string;
    fullUrl: string;
} {
    const base = new URL(url, 'http://localhost');

    const geom = new URL(base.toString());
    geom.searchParams.delete('feature');
    geom.searchParams.set('responseFormat', 'map-grid-v2');
    geom.searchParams.set('part', 'geometry');

    const vals = new URL(base.toString());
    vals.searchParams.set('responseFormat', 'map-grid-v2');
    vals.searchParams.set('part', 'values');

    const full = new URL(base.toString());
    full.searchParams.set('responseFormat', 'map-grid-v2');
    full.searchParams.set('part', 'full');

    return {
        geometryUrl: `${geom.pathname}${geom.search}`,
        valuesUrl: `${vals.pathname}${vals.search}`,
        fullUrl: `${full.pathname}${full.search}`,
    };
}

export interface UseBinaryGridDataResult {
    isLoading: boolean;
    packedGrid: PackedGridData | null;
    header: string[];
    featureName: string;
    featureRange: [number, number];
    cellSize: GridCellSize;
    error: string | null;
}

const EMPTY_RESULT: UseBinaryGridDataResult = {
    isLoading: false,
    packedGrid: null,
    header: [],
    featureName: '',
    featureRange: [0, 0],
    cellSize: { lat: 0, lng: 0 },
    error: null,
};

function isErrorResult(
    value: BinaryGridFrame | { error: string } | undefined,
): value is { error: string } {
    return Boolean(value && 'error' in value);
}

function buildBinaryGridResult(combined: PackedGridData): UseBinaryGridDataResult {
    return {
        isLoading: false,
        packedGrid: combined,
        header: combined.header,
        featureName: combined.featureName,
        featureRange: combined.featureRange,
        cellSize: combined.geometry.cellSize,
        error: null,
    };
}

function readCachedBinaryGrid(url: string, promoteLru: boolean): UseBinaryGridDataResult | null {
    const { geometryUrl, valuesUrl, fullUrl } = deriveBinaryGridUrls(url);
    const read = promoteLru
        ? (key: string) => binaryGridCache.get(key)
        : (key: string) => binaryGridCache.peek(key);

    const geomFrame = read(geometryUrl);
    const valsFrame = read(valuesUrl);
    if (geomFrame && valsFrame) {
        const combined = combineGeometryAndValues(buildPackedGeometry(geomFrame), valsFrame);
        if (combined) {
            return buildBinaryGridResult(combined);
        }
    }

    const fullFrame = read(fullUrl);
    if (fullFrame) {
        const combined = combineGeometryAndValues(buildPackedGeometry(fullFrame), fullFrame);
        if (combined) {
            return buildBinaryGridResult(combined);
        }
    }

    return null;
}

/**
 * Fetches `map-grid-v2` binary geometry (shared across maps on the same relation)
 * and feature values in parallel with bounded LRU caching and `part=full` fallback.
 */
export function useBinaryGridData(
    url: string,
    enabled: boolean,
): UseBinaryGridDataResult {
    const active = enabled && isBinaryGridCapableUrl(url);
    const [state, setState] = useState<{
        url: string;
        result: UseBinaryGridDataResult;
    }>(() => {
        if (!active) return { url: '', result: EMPTY_RESULT };
        const cached = readCachedBinaryGrid(url, false);
        return cached
            ? { url, result: cached }
            : { url: '', result: EMPTY_RESULT };
    });

    useEffect(() => {
        if (!active) return;

        const cached = readCachedBinaryGrid(url, true);
        if (cached) {
            setState({ url, result: cached }); // eslint-disable-line react-hooks/set-state-in-effect
            return;
        }

        let mounted = true;
        const controller = new AbortController();
        const { geometryUrl, valuesUrl, fullUrl } = deriveBinaryGridUrls(url);

        Promise.all([
            fetchBinaryGridWithCache(geometryUrl, controller.signal),
            fetchBinaryGridWithCache(valuesUrl, controller.signal),
        ]).then(async ([geomResult, valsResult]) => {
            if (!mounted) return;

            if (geomResult === undefined || valsResult === undefined) return;
            if (isErrorResult(geomResult)) {
                setState({
                    url,
                    result: { ...EMPTY_RESULT, error: geomResult.error },
                });
                return;
            }
            if (isErrorResult(valsResult)) {
                setState({
                    url,
                    result: { ...EMPTY_RESULT, error: valsResult.error },
                });
                return;
            }

            const packedGeometry = buildPackedGeometry(geomResult);
            let combined = combineGeometryAndValues(packedGeometry, valsResult);

            if (!combined) {
                const fullResult = await fetchBinaryGridWithCache(fullUrl, controller.signal);
                if (!mounted || fullResult === undefined) return;
                if (isErrorResult(fullResult)) {
                    setState({
                        url,
                        result: { ...EMPTY_RESULT, error: fullResult.error },
                    });
                    return;
                }
                const fullGeom = buildPackedGeometry(fullResult);
                combined = combineGeometryAndValues(fullGeom, fullResult);
            }

            if (!combined) {
                setState({
                    url,
                    result: { ...EMPTY_RESULT, error: 'Failed to align binary grid geometry and values.' },
                });
                return;
            }

            setState({
                url,
                result: buildBinaryGridResult(combined),
            });
        });

        return () => {
            mounted = false;
            controller.abort();
        };
    }, [active, url]);

    if (!active) return EMPTY_RESULT;
    if (state.url !== url) {
        return { ...EMPTY_RESULT, isLoading: true };
    }
    return state.result;
}
