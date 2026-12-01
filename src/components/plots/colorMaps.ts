import {
  interpolateBlues,
  range as d3Range,
  scaleSequential as d3ScaleSequential,
  interpolateBrBG,
  interpolateBuGn,
  interpolateBuPu,
  interpolateCividis,
  interpolateCool,
  interpolateCubehelixDefault,
  interpolateGnBu,
  interpolateGreens,
  interpolateGreys,
  interpolateInferno,
  interpolateMagma,
  interpolateOrRd,
  interpolateOranges,
  interpolatePRGn,
  interpolatePiYG,
  interpolatePlasma,
  interpolatePuBu,
  interpolatePuBuGn,
  interpolatePuOr,
  interpolatePuRd,
  interpolatePurples,
  interpolateRainbow,
  interpolateRdBu,
  interpolateRdGy,
  interpolateRdPu,
  interpolateRdYlBu,
  interpolateRdYlGn,
  interpolateReds,
  interpolateSinebow,
  interpolateSpectral,
  interpolateTurbo,
  interpolateViridis,
  interpolateWarm,
  interpolateYlGn,
  interpolateYlGnBu,
  interpolateYlOrBr,
  interpolateYlOrRd,
  schemeCategory10,
  schemePaired,
  schemePastel1,
  schemePastel2,
  schemeSet3,
  schemeTableau10,
} from "d3";

/** Complete dictionary of all available D3 sequential, diverging, and cyclical color map interpolators. */
export const availableColorMapsAll = {
  interpolateBlues,
  interpolateBrBG,
  interpolateBuGn,
  interpolateBuPu,
  interpolateCividis,
  interpolateCool,
  interpolateCubehelixDefault,
  interpolateGnBu,
  interpolateGreens,
  interpolateGreys,
  interpolateInferno,
  interpolateMagma,
  interpolateOrRd,
  interpolateOranges,
  interpolatePRGn,
  interpolatePiYG,
  interpolatePlasma,
  interpolatePuBu,
  interpolatePuBuGn,
  interpolatePuOr,
  interpolatePuRd,
  interpolatePurples,
  interpolateRainbow,
  interpolateRdBu,
  interpolateRdGy,
  interpolateRdPu,
  interpolateRdYlBu,
  interpolateRdYlGn,
  interpolateReds,
  interpolateSinebow,
  interpolateSpectral,
  interpolateTurbo,
  interpolateViridis,
  interpolateWarm,
  interpolateYlGn,
  interpolateYlGnBu,
  interpolateYlOrBr,
  interpolateYlOrRd,
};

/** Curated palette dictionary of primary D3 color interpolators for maps and heatmaps. */
export const availableColorMaps = {
  interpolateBlues,
  interpolateCividis,
  interpolateGreens,
  interpolateInferno,
  interpolateMagma,
  //interpolatePlasma,
  interpolateRdBu,
  // interpolateRdYlBu,
  interpolateTurbo,
  interpolateViridis,
  interpolateYlOrRd,
};

/** Key string mapping for available D3 color map names. */
export const availableColorMapsNames = {
  interpolateBlues: "interpolateBlues",
  interpolateCividis: "interpolateCividis",
  interpolateGreens: "interpolateGreens",
  interpolateInferno: "interpolateInferno",
  interpolateMagma: "interpolateMagma",
  //interpolatePlasma: "interpolatePlasma",
  interpolateRdBu: "interpolateRdBu",
  // interpolateRdYlBu: "interpolateRdYlBu",
  interpolateTurbo: "interpolateTurbo",
  interpolateViridis: "interpolateViridis",
  interpolateYlOrRd: "interpolateYlOrRd",
} as const;

/** Supported D3 color map keys shared by maps and heatmaps. */
export type HeatmapColorScheme = keyof typeof availableColorMapsAll;

/** Resolves the D3 color interpolator function for a named color map scheme. */
export function getHeatmapColorInterpolator(
  scheme: HeatmapColorScheme,
): (t: number) => string {
  return availableColorMapsAll[scheme] ?? availableColorMapsAll.interpolateMagma;
}

const GRADIENT_STEPS = d3Range(0, 1.01, 0.1);

/** Precomputes SVG `<linearGradient>` stops (`0%`–`100%`) for a named D3 color map. */
export function getColormapGradientStops(
  colorMapType: string,
): Array<{ offset: string; color: string }> {
  const interpolator =
    availableColorMapsAll[colorMapType as HeatmapColorScheme];
  if (!interpolator) return [];
  const scale = d3ScaleSequential(interpolator).domain([0, 1]);
  return GRADIENT_STEPS.map((t) => ({
    offset: `${t * 100}%`,
    color: scale(t),
  }));
}

/** Presence data dot colors tailored to each D3 colormap for maximum visual contrast. */
export const COLORMAP_PRESENCE_COLORS: Record<string, string> = {
  interpolateInferno: "rgb(2, 246, 250)",
  interpolateMagma: "rgb(2, 246, 250)",
  interpolatePlasma: "rgb(2, 246, 250)",
  interpolateWarm: "rgb(2, 246, 250)",
  interpolateYlOrRd: "rgb(2, 246, 250)",
  interpolateOrRd: "rgb(2, 246, 250)",
  interpolateReds: "rgb(2, 246, 250)",
  interpolateOranges: "rgb(2, 246, 250)",
  interpolateViridis: "rgb(255, 128, 0)",
  interpolateCividis: "rgb(239, 23, 23)",
  interpolateBlues: "rgb(255, 128, 0)",
  interpolateBuPu: "rgb(255, 128, 0)",
  interpolatePuBu: "rgb(255, 128, 0)",
  interpolateCool: "rgb(255, 128, 0)",
  interpolatePuBuGn: "rgb(255, 128, 0)",
  interpolateGreens: "rgb(236, 72, 153)",
  interpolateBuGn: "rgb(236, 72, 153)",
  interpolateYlGn: "rgb(236, 72, 153)",
  interpolateYlGnBu: "rgb(236, 72, 153)",
  interpolateRdBu: "rgb(255, 191, 0)",
  interpolateSpectral: "rgb(2, 246, 250)",
  interpolateRdYlBu: "rgb(2, 246, 250)",
  interpolateRdYlGn: "rgb(2, 246, 250)",
};

/** Returns a high-contrast presence data dot color based on the selected colormap. */
export function getPresenceDataColor(
  colorMapType?: string,
  customColor?: string,
): string {
  if (colorMapType && COLORMAP_PRESENCE_COLORS[colorMapType]) {
    return COLORMAP_PRESENCE_COLORS[colorMapType];
  }
  if (customColor && customColor.trim() !== "") {
    return customColor;
  }
  return "rgb(2, 246, 250)";
}

/**
 * High-contrast categorical colors selected to remain distinguishable above Inferno raster layers
 * and used as the default series palette for cartesian charts.
 */
export const categoricalColors2: string[] = [
  // Best 4 against Inferno
  "#4ecdc4", // teal-cyan
  "#a8b8e8", // boosted lilac
  "#5ac800", // lime-green
  "#e040fb", // vivid violet
  // Remaining
  "#40c4ff", // sky-blue
  "#448aff", // bright blue
  "#1de9b6", // mint / aquamarine
  "#b2ff59", // yellow-green
  "#7c4dff", // deep lavender
  "#64ffda", // light teal
  "#ff80ab", // soft pink
  "#18ffff", // electric cyan
  "#69f0ae", // spring green
  "#ea80fc", // orchid
  "#2979ff", // cobalt
  "#00e676", // emerald
];

/** Extended D3 categorical palette used for discrete public-health attributes (e.g., map donuts). */
export const categoricalColors: readonly string[] = [
  ...schemeCategory10,
  ...schemeSet3,
  ...schemeTableau10,
  ...schemePaired,
  ...schemePastel1,
  ...schemePastel2,
];
