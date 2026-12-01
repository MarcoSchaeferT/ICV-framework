"use client";

import { useEffect, useMemo, useRef } from "react";
import * as d3 from "d3";
import { apiRoutes } from "@/app/api_routes";
import { useGetJSONData } from "@/app/hooks/useFetchAndCache";
import {
  createLeadingTrailingThrottle,
  useMolVisContext,
  type HoverSource,
  type ResidueTarget,
} from "@/components/contexts/MolVisContext";
import { DataTableProps } from "@/components/DataTable";
import { HeatmapProps } from "@/components/plots/heatmap/heatmap";
import {
  heatmapCellKey,
  updateHeatmapHoverStroke,
  updateHeatmapSelectionStroke,
  type HeatmapDatum,
} from "@/components/plots/heatmap/base/heatmapBaseRenderer";
import { parseDatabaseHeatmapRows } from "@/components/plots/heatmap/generic/genericHeatmapHelpers";
import { useLoadingTask } from "@/components/plots/maps/utils/loadingSpinner";

const HEATMAP_CHART_NAME = "protvis-heatmap";

interface ScoreMatrixResponse {
  score_matrix?: string | null;
}

function extractSeqId(label: string | number): number | undefined {
  const match = String(label).match(/\d+/);
  return match ? Number(match[0]) : undefined;
}

/** Parses a 3-column score-matrix CSV (e.g. `struct_residue,seq_residue,attention`) into `HeatmapDatum` cells. */
export function parseScoreMatrixCsv(csvText: string | null | undefined): {
  cells: HeatmapDatum[];
  xLabel?: string;
  yLabel?: string;
  valueLabel?: string;
} {
  const trimmed = csvText?.trim();
  if (!trimmed) return { cells: [] };

  const firstLine = trimmed.split(/\r?\n/, 1)[0];
  const delimiter = firstLine.includes(";") && !firstLine.includes(",") ? ";" : ",";
  const parsed = d3.dsvFormat(delimiter).parse(trimmed);
  const [xLabel, yLabel, valueLabel] = parsed.columns;
  if (!xLabel || !yLabel || !valueLabel) return { cells: [] };

  return {
    cells: parseDatabaseHeatmapRows({ response: parsed }, xLabel, yLabel, valueLabel),
    xLabel,
    yLabel,
    valueLabel,
  };
}

/** Creates a `DataTableProps` object wired to `MolVisContext` structure selection. */
export function createMolVisTableProps(
  selectedFilename: string | undefined,
  selectStructure: (filenameOrUrl: string) => void,
): DataTableProps {
  const props = DataTableProps("pdb_structures");
  props.rowKeyColumn = "filename";
  props.selectedRowColumn = "filename";
  props.selectedRowValue = selectedFilename;
  props.onClickEvent = (row) => {
    const filename = row.original?.filename ?? row.original?.structure_name;
    if (typeof filename === "string" && filename.length > 0) {
      selectStructure(filename);
    }
  };
  return props;
}

/** Converts a clicked or hovered heatmap cell into normalized `MolVisContext` residue targets. */
export function cellToResidueTargets(
  cell: HeatmapDatum | null,
  fallbackChainId: string,
): ResidueTarget[] {
  if (!cell) return [];
  const xSeqId = extractSeqId(cell.x);
  const ySeqId = extractSeqId(cell.y);
  if (xSeqId === undefined || ySeqId === undefined) return [];
  return xSeqId === ySeqId
    ? [{ chainId: fallbackChainId, seqId: xSeqId }]
    : [
        { chainId: fallbackChainId, seqId: xSeqId },
        { chainId: fallbackChainId, seqId: ySeqId },
      ];
}

/** Fetches the active structure's score matrix, syncs fast hover/selection listeners, and returns `HeatmapProps`. */
export function useMolVisHeatmapProps(): HeatmapProps {
  const {
    selectedStructure,
    structureChains,
    setHoveredResidues,
    getHoveredResidues,
    getHoverSource,
    subscribeHover,
    setSelectedResidues,
    getSelectedResidues,
    subscribeSelection,
  } = useMolVisContext();

  const matrixUrl = selectedStructure
    ? apiRoutes.pdbScoreMatrix(selectedStructure.filename)
    : "";
  const [isLoadingMatrix, rawMatrixData] = useGetJSONData(matrixUrl);

  const { start: startLoading, stop: stopLoading } = useLoadingTask("Score Matrix");
  useEffect(() => {
    if (isLoadingMatrix) startLoading();
    else stopLoading();
  }, [isLoadingMatrix, startLoading, stopLoading]);

  const csvText = (rawMatrixData as ScoreMatrixResponse | undefined)?.score_matrix;
  const chainId = structureChains[0]?.chainId ?? "A";
  const lastHoverKeyRef = useRef("");

  const { cells, xLabel, yLabel, valueLabel } = useMemo(
    () => parseScoreMatrixCsv(csvText),
    [csvText],
  );

  // Build O(1) lookup from residue sequence ID pair ("xSeqId:ySeqId") to heatmap cell key.
  const cellKeyBySeqPair = useMemo(() => {
    const map = new Map<string, string>();
    for (const cell of cells) {
      const xSeq = extractSeqId(cell.x);
      const ySeq = extractSeqId(cell.y);
      if (xSeq !== undefined && ySeq !== undefined) {
        map.set(`${xSeq}:${ySeq}`, heatmapCellKey(cell.x, cell.y));
      }
    }
    return map;
  }, [cells]);

  const throttledHover = useMemo(
    () =>
      createLeadingTrailingThrottle(
        (cell: HeatmapDatum | null, activeChainId: string) => {
          setHoveredResidues(cellToResidueTargets(cell, activeChainId), "heatmap");
        },
        40,
      ),
    [setHoveredResidues],
  );
  useEffect(() => () => throttledHover.cancel(), [throttledHover]);

  // Subscribe directly to MolVisContext hover/selection stores without triggering React re-renders.
  useEffect(() => {
    lastHoverKeyRef.current = "";
    const resolveCellKey = (residues: readonly ResidueTarget[]): string | null => {
      if (residues.length === 0) return null;
      const first = residues[0].seqId;
      const second = (residues[1] ?? residues[0]).seqId;
      return cellKeyBySeqPair.get(`${first}:${second}`) ?? null;
    };

    const syncSelection = (residues: readonly ResidueTarget[]) => {
      const container = document.getElementById(HEATMAP_CHART_NAME);
      if (container) updateHeatmapSelectionStroke(container, resolveCellKey(residues));
    };

    const syncHover = (residues: readonly ResidueTarget[], source: HoverSource | null) => {
      if (source === "heatmap") return;
      const container = document.getElementById(HEATMAP_CHART_NAME);
      if (container) updateHeatmapHoverStroke(container, resolveCellKey(residues));
    };

    syncSelection(getSelectedResidues());
    syncHover(getHoveredResidues(), getHoverSource());

    const unsubSelect = subscribeSelection(syncSelection);
    const unsubHover = subscribeHover(syncHover);
    return () => {
      unsubSelect();
      unsubHover();
    };
  }, [
    cellKeyBySeqPair,
    getHoveredResidues,
    getHoverSource,
    getSelectedResidues,
    subscribeHover,
    subscribeSelection,
  ]);

  return useMemo(() => {
    const props = HeatmapProps(HEATMAP_CHART_NAME);
    props.isLinked = true;
    props.colorScheme = "interpolateViridis";
    props.data = cells;
    props.isDummyMode = false;

    if (cells.length > 0) {
      props.xLabel = xLabel || `Chain ${chainId} Residue`;
      props.yLabel = yLabel || `Chain ${chainId} Residue`;
      props.valueLabel = valueLabel || "Pair Score";
    }

    props.onHoverEvent = (cell) => {
      if (!cell) {
        if (lastHoverKeyRef.current !== "") {
          lastHoverKeyRef.current = "";
          throttledHover.cancel();
          setHoveredResidues([], "heatmap");
        }
        return;
      }
      const nextKey = heatmapCellKey(cell.x, cell.y);
      if (nextKey === lastHoverKeyRef.current) return;
      lastHoverKeyRef.current = nextKey;
      throttledHover(cell, chainId);
    };
    props.onClickEvent = (cell) => {
      setSelectedResidues(cellToResidueTargets(cell, chainId));
    };
    return props;
  }, [
    chainId,
    cells,
    xLabel,
    yLabel,
    valueLabel,
    throttledHover,
    setHoveredResidues,
    setSelectedResidues,
  ]);
}
