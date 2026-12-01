"use client";

import StandardHeatmapComponent, {
  StandardHeatmapProps,
} from "./standard/StandardHeatmap";

/**
 * Configuration contract for {@link Heatmap} (standard branch).
 * Alias of {@link StandardHeatmapProps}.
 */
export type HeatmapProps = StandardHeatmapProps;

/**
 * Creates a standard D3 heatmap configuration object matching the framework's props-builder pattern.
 */
export const HeatmapProps = StandardHeatmapProps;

/**
 * Standard D3.js heatmap component driven directly by `data` or `isDummyMode` without generic dataset dependencies.
 */
export default StandardHeatmapComponent;
