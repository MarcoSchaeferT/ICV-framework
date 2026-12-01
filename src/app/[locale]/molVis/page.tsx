"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { RefreshCw, Upload } from "lucide-react";
import { ViewPageShell, ViewCard } from "@/components/layout/ViewComposition";
import {
  DEFAULT_DEMO_STRUCTURE_URL,
  MolVisContextProvider,
  useHoveredResidues,
  useMolVisContext,
  useSelectedResidues,
  type ResidueTarget,
} from "@/components/contexts/MolVisContext";
import SequenceTrackPlaceholder from "./placeholder_sequenceDiagram";
import HeatmapComponent from "@/components/plots/heatmap/heatmap";
import type { HeatmapColorScheme } from "@/components/plots/colorMaps";
import { apiRoutes } from "@/app/api_routes";
import { useGetJSONData } from "@/app/hooks/useFetchAndCache";
import {
  ColorMapSelector,
  type ColorMapGlobalRangeData,
} from "@/components/plots/shared/ColorMapSelector";
import { useUIContext } from "@/components/contexts/UIContext";
import { Group } from "@messages/navbarContent";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Link } from "@/i18n/routing";
import { useTranslations } from "next-intl";
import DataTableComponent from "@/components/DataTable";
import {
  createMolVisTableProps,
  useMolVisHeatmapProps,
} from "./interaction";

function MolstarLoadingFallback() {
  const t = useTranslations("component_Molstar3DVis");
  return (
    <div
      className="flex size-full items-center justify-center text-sm text-slate-500"
      role="status"
      aria-live="polite"
    >
      {t("loadingViewer")}
    </div>
  );
}

const MolstarStructurePlot = dynamic(
  () => import("@/components/plots/molecularVis/Molstar3DVis"),
  {
    ssr: false,
    loading: () => <MolstarLoadingFallback />,
  },
);

/**
 * `DataTable` adapter wired to `MolVisContext` so clicking a PDB row loads its 3D/1D data
 * and external structure changes highlight/scroll the matching row in the table.
 */
function MolStructureDataTable() {
  const { selectedStructure, selectStructure } = useMolVisContext();

  const dataTableProps = useMemo(
    () => createMolVisTableProps(selectedStructure?.filename, selectStructure),
    [selectedStructure?.filename, selectStructure],
  );

  return <DataTableComponent tableProps={dataTableProps} />;
}

/** `HeatmapComponent` adapter wired to `MolVisContext` via `useMolVisHeatmapProps`. */
function MolScoreMatrixHeatmap() {
  const heatmapProps = useMolVisHeatmapProps();
  const [colorScheme, setColorScheme] = useState<HeatmapColorScheme>(
    heatmapProps.colorScheme ?? "interpolateViridis",
  );
  const [colorDomain, setColorDomain] = useState<[number, number] | undefined>();
  const [, rawGlobalMin] = useGetJSONData(
    apiRoutes.fetchDbData({
      relationName: "pdb_structures",
      feature: "score_matrix_min",
      task: "getMinMax",
    }),
    true,
  );
  const [, rawGlobalMax] = useGetJSONData(
    apiRoutes.fetchDbData({
      relationName: "pdb_structures",
      feature: "score_matrix_max",
      task: "getMinMax",
    }),
    true,
  );
  const globalData = useMemo<ColorMapGlobalRangeData>(() => {
    const minRaw = (rawGlobalMin as { response?: { min_val?: number | null } } | undefined)?.response?.min_val;
    const maxRaw = (rawGlobalMax as { response?: { max_val?: number | null } } | undefined)?.response?.max_val;
    return {
      min: typeof minRaw === "number" ? minRaw : null,
      max: typeof maxRaw === "number" ? maxRaw : null,
    };
  }, [rawGlobalMin, rawGlobalMax]);
  const localData = useMemo(
    () => (heatmapProps.data ?? []).map((cell) => cell.value),
    [heatmapProps.data],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-1">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 rounded-md bg-slate-100/85 px-2 py-1 dark:bg-slate-800/85">
        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          Color:
        </span>
        <ColorMapSelector
          value={colorScheme}
          onValueChange={setColorScheme}
          compact
          triggerClassName="h-7 w-32 bg-white/85 px-2 text-[11px] dark:bg-slate-900/85"
          ariaLabel="Color"
          localData={localData}
          globalData={globalData}
          onDomainChange={setColorDomain}
        />
      </div>
      <div className="min-h-0 flex-1">
        <HeatmapComponent
          chartProps={{
            ...heatmapProps,
            colorScheme,
            valueDomain: colorDomain ?? heatmapProps.valueDomain,
          }}
        />
      </div>
    </div>
  );
}


/**
 * Mol visualization page
 */
export default function ProtVisPage() {
  const { setSidebarSelection } = useUIContext();

  useEffect(() => {
    setSidebarSelection((prev) =>
      prev.group === Group.molVis ? prev : { ...prev, group: Group.molVis },
    );
  }, [setSidebarSelection]);

  return (
    <ViewPageShell
      heading="Mol Structure & Sequence Visualization"
      providers={[MolVisContextProvider]}
      viewportHeightVh={115}
      swapyEnabled
      disableMainInfo={true}
    >
      {/* Left: Data table */}
      <ViewCard
        id="protvis-data-table"
        span={[9, 5]}
        minWidth={220}
        title="PDB Structures"
        description=""
      >
        <MolStructureDataTable />
      </ViewCard>


      {/* Top-Left: 2D Heatmap */}
      <ViewCard
        id="protvis-2d-heatmap"
        span={[6, 10]}
        title="2D Heatmap"
        description=""
      >
        <MolScoreMatrixHeatmap />
      </ViewCard>

      {/* Top-Right: 3D Mol Structure (Headless Mol*) */}
      <ViewCard
        id="protvis-3d-structure"
        span={[6, 9]}
        title="3D Mol Structure (Mol*)"
      >
        <MolstarStructurePlot chartName="protvis-molstar-canvas" />
      </ViewCard>

      {/* Bottom: Metadata View */}
      <ViewCard id="protvis-metadata" span={[3, 5]} minWidth={220} title="Metadata View">
        <ShowContextData />
      </ViewCard>

      {/* Bottom: 1D Multi-Track Sequence Viewer */}
      <ViewCard
        id="protvis-1d-sequence"
        span={[3, 14]}
        title="1D Sequence Diagram"
      >
        <SequenceTrackPlaceholder />
      </ViewCard>
    </ViewPageShell>
  );
}

function formatResidueList(
  residues: readonly ResidueTarget[],
  emptyLabel: string,
): string {
  if (residues.length === 0) return emptyLabel;
  return residues
    .map(
      (r) =>
        `${r.chainId ?? "?"}:${r.seqId}${r.compId ? ` (${r.compId})` : ""}`,
    )
    .join(", ");
}

function HoveredResiduesText({ emptyLabel }: { emptyLabel: string }) {
  const hoveredResidues = useHoveredResidues();
  return <>{formatResidueList(hoveredResidues, emptyLabel)}</>;
}

function SelectedResiduesText({ emptyLabel }: { emptyLabel: string }) {
  const selectedResidues = useSelectedResidues();
  return <>{formatResidueList(selectedResidues, emptyLabel)}</>;
}

function ShowContextData() {
  const t = useTranslations("page_molVis");
  const {
    structureUrl,
    availableStructures,
    isLoadingStructures,
    selectedStructure,
    selectStructure,
    refreshStructures,
  } = useMolVisContext();

  const currentSelectValue = selectedStructure
    ? selectedStructure.filename
    : DEFAULT_DEMO_STRUCTURE_URL;

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-3 text-xs">
      {/* PDB Dataset Selector */}
      <div className="flex flex-col gap-1.5 rounded-md border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            {t("selectDatasetLabel")} ({availableStructures.length})
          </span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => void refreshStructures()}
              disabled={isLoadingStructures}
              title={t("refreshStructures")}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoadingStructures ? "animate-spin" : ""}`}
              />
            </Button>
            <Link
              href="/molVis/uploadPDB"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
              title={t("uploadMorePdb")}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload</span>
            </Link>
          </div>
        </div>

        <Select value={currentSelectValue} onValueChange={selectStructure}>
          <SelectTrigger className="h-8 w-full bg-white text-xs font-medium dark:bg-slate-800">
            <SelectValue placeholder={t("selectPlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            {availableStructures.length > 0 && (
              <SelectGroup>
                <SelectLabel className="text-[11px] text-slate-500">
                  {t("uploadedStructuresGroup")}
                </SelectLabel>
                {availableStructures.map((item) => (
                  <SelectItem
                    key={item.id}
                    value={item.filename}
                    className="text-xs"
                  >
                    {item.filename} ({item.residue_count} res, {item.atom_count} atoms)
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            <SelectGroup>
              <SelectLabel className="text-[11px] text-slate-500">
                {t("demoStructuresGroup")}
              </SelectLabel>
              <SelectItem value={DEFAULT_DEMO_STRUCTURE_URL} className="text-xs">
                4HHB.cif (RCSB Hemoglobin Demo)
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      {/* Selected Structure Details */}
      <div className="space-y-1 text-slate-700 dark:text-slate-200">
        {selectedStructure ? (
          <>
            <p className="truncate" title={selectedStructure.title || selectedStructure.header || ""}>
              <span className="font-semibold">{t("titleLabel")}: </span>
              {selectedStructure.title || selectedStructure.header || selectedStructure.structure_name}
            </p>
            <p>
              <span className="font-semibold">{t("chainsLabel")}: </span>
              {selectedStructure.chains.map((c) => `${c.chain_id} (${c.residue_count})`).join(", ") || "—"}
              {" · "}
              <span className="font-semibold">{t("atomsLabel")}: </span>
              {selectedStructure.atom_count}
            </p>
            {selectedStructure.sequence && (
              <p className="truncate font-mono" title={selectedStructure.sequence}>
                <span className="font-sans font-semibold">{t("sequenceLabel")}: </span>
                {selectedStructure.sequence}
              </p>
            )}
          </>
        ) : (
          <p className="truncate" title={structureUrl}>
            <span className="font-semibold">Structure URL: </span>
            {structureUrl || "No structure url"}
          </p>
        )}

        <p>
          <span className="font-semibold">{t("hoveredResiduesLabel")}: </span>
          <HoveredResiduesText emptyLabel={t("none")} />
        </p>
        <p>
          <span className="font-semibold">{t("selectedResiduesLabel")}: </span>
          <SelectedResiduesText emptyLabel={t("none")} />
        </p>
      </div>
    </div>
  );
}
