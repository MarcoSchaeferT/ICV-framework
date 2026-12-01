import type { HeatmapDatum } from "../base/heatmapBaseRenderer";

const CLUSTERS = ["0", "1", "2", "3", "4", "5", "6", "7"];
const LIGANDS = ["141", "143", "145", "146", "148", "150", "152", "155"];

/** Demonstration 2D matrix used when `isDummyMode` is enabled in standard heatmap mode. */
export const DUMMY_HEATMAP_DATA: HeatmapDatum[] = LIGANDS.flatMap(
  (ligand, rowIdx) =>
    CLUSTERS.flatMap((cluster, colIdx) => {
      if ((rowIdx + colIdx) % 5 === 1) return [];
      const rawScore =
        -3.2 -
        ((rowIdx * 7 + colIdx * 11) % 38) / 10 -
        (colIdx === 2 || colIdx === 3 ? 0.45 : 0);
      return [
        {
          x: cluster,
          y: ligand,
          value: Number(rawScore.toFixed(2)),
          id: `${ligand}:${cluster}`,
        },
      ];
    }),
);
