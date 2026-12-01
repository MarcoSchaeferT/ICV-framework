/** Legacy application constants retained for compatibility with existing consumers. */
export const consts: { [key: string]: string } = {
    "API_ADDRES": "http://localhost:3000/api",
};

/**
 * Pixel and grid-unit measurements shared by the responsive Vis. Interface shell.
 *
 * @example
 * ```ts
 * const compactVisInterface: LayoutSizesT = {
 *   rowSpanSize: 8.5,
 *   gapSize: 20,
 *   leftSidebarWidth: 40,
 *   leftNavbarWidth: 0,
 *   topNavbarHeight: 64,
 * };
 * ```
 */
export type LayoutSizesT = {
    /** Height represented by one Vis. Interface grid row. */
    rowSpanSize: number;
    /** Gap between Vis. Interface cards in pixels. */
    gapSize: number;
    /** Width reserved for the disease sidebar in pixels. */
    leftSidebarWidth: number;
    /** Width reserved for the optional icon navigation in pixels. */
    leftNavbarWidth: number;
    /** Height reserved for the top navigation in pixels. */
    topNavbarHeight: number;
};

/**
 * Legacy shape used by the generic JSON hook for database and other endpoints.
 *
 * @remarks
 * Use `DatabaseQueryResponse` and `isDatabaseQueryResponse` from
 * `@/app/db_query_contract` for the validated `/api/getDataFromDB` envelope.
 * This loose interface remains for existing consumers of `useGetJSONData`,
 * which also reads unrelated JSON endpoints and can return an empty object or
 * `{ error }`. Those states do not satisfy its required fields; guard them
 * before accessing `relationName`, `header`, or `response`.
 *
 * @example
 * ```ts
 * import type { DatabaseResponse } from "@/framework";
 *
 * const mosquitoResponse: DatabaseResponse = {
 *   relationName: "world_mosquitos_2014_2025_gdf_mosquito_amount",
 *   header: ["id", "species", "mosquito_amount"],
 *   response: [{ id: 42, species: "albopictus", mosquito_amount: 18 }],
 *   error: null,
 * };
 * ```
 */
export interface dbDATA {
    /** Database relation used by the request. */
    relationName: string;
    /** Ordered set of columns included in the response. */
    header: string[];
    /** Task-dependent records or aggregate values returned by Flask. */
    response: any;
    /** Error text, or `null` on a successful database query. */
    error: string | null;
    /** HTTP status code attached to non-2xx error responses, when available. */
    httpStatus?: number;
    /** Whether a bounded selected-column response omitted later rows. */
    isTruncated?: boolean;
    /** Applied selected-column limit, or `null` when unbounded or not applicable. */
    rowLimit?: number | null;
}

/** Default dimensions used by the application layout and exposed through `UIContext`. */
export let layoutSizes: LayoutSizesT = {
    rowSpanSize: 8.5,
    gapSize: 20,
    leftNavbarWidth: 68,
    leftSidebarWidth: 40,
    topNavbarHeight: 48 + 16,
};

/** React element renderers shared by `next-intl` rich-text messages. */
export const t_richConfig = {
    b: (chunks: any) => <b>{chunks}</b>,
    p: (chunks: any) => <p>{chunks}</p>,
    a: (chunks: any) => <a>{chunks}</a>,
    i: (chunks: any) => <i>{chunks}</i>,
    em: (chunks: any) => <em>{chunks}</em>,
    ul: (chunks: any) => <ul>{chunks}</ul>,
    li: (chunks: any) => <li>{chunks}</li>,
    h1: (chunks: any) => <h1>{chunks}</h1>,
    h2: (chunks: any) => <h2>{chunks}</h2>,
    h3: (chunks: any) => <h3>{chunks}</h3>,
};

/** Maps German state names to the feature order used by the Leaflet state GeoJSON. */
export const dictStates_mapGermany: { [key: string]: number } = {
    "Baden-Württemberg": 0,
    "Bayern": 1,
    "Berlin": 2,
    "Brandenburg": 3,
    "Bremen": 4,
    "Hamburg": 5,
    "Hessen": 6,
    "Mecklenburg-Vorpommern": 7,
    "Niedersachsen": 8,
    "Nordrhein-Westfalen": 9,
    "Rheinland-Pfalz": 10,
    "Saarland": 11,
    "Sachsen-Anhalt": 12,
    "Sachsen": 13,
    "Schleswig-Holstein": 14,
    "Thüringen": 15,
};

/** Maps German state names to the identifiers used by the RKI state table. */
export const dictStates_TableGermany: { [key: string]: number } = {
    "Baden-Württemberg": 8,
    "Bayern": 9,
    "Berlin": 11,
    "Brandenburg": 12,
    "Bremen": 4,
    "Hamburg": 2,
    "Hessen": 6,
    "Mecklenburg-Vorpommern": 13,
    "Niedersachsen": 3,
    "Nordrhein-Westfalen": 5,
    "Rheinland-Pfalz": 7,
    "Saarland": 10,
    "Sachsen-Anhalt": 15,
    "Sachsen": 14,
    "Schleswig-Holstein": 1,
    "Thüringen": 16,
};

/** Maps German state names to the three-letter abbreviations used in linked views. */
export const dictStates_AbbrGermany: { [key: string]: string } = {
    "Baden-Württemberg": "BWG",
    "Bayern": "BAY",
    "Berlin": "BER",
    "Brandenburg": "BBG",
    "Bremen": "BRE",
    "Hamburg": "HAM",
    "Hessen": "HES",
    "Mecklenburg-Vorpommern": "MVP",
    "Niedersachsen": "NDS",
    "Nordrhein-Westfalen": "NRW",
    "Rheinland-Pfalz": "RLP",
    "Saarland": "SAR",
    "Sachsen-Anhalt": "SAN",
    "Sachsen": "SAC",
    "Schleswig-Holstein": "SHL",
    "Thüringen": "THU",
};

/** English abbreviated month labels ordered from January through December. */
export const monthNames: string[] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** External provenance URLs keyed by the dataset family shown in the UI. */
export const dataSourceURLs: { [key: string]: string } = {
    "mosquito": "https://zenodo.org/records/19615975",
};
