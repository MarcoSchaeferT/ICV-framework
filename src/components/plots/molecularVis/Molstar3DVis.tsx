"use client";

import "molstar/build/viewer/molstar.css";
import "./Molstar3DVis.css";

import { useEffect, useRef, useState } from "react";
import { Settings } from "lucide-react";
import { useTranslations } from "next-intl";
import { Plugin } from "molstar/lib/mol-plugin-ui/plugin";
import { PluginCommands } from "molstar/lib/mol-plugin/commands";
import { Loci } from "molstar/lib/mol-model/loci";
import { ButtonsType } from "molstar/lib/mol-util/input/input-observer";
import { Button } from "@/components/ui/button";
import { CardHeaderAction } from "@/components/layout/CardHeaderAction";
import {
  createLeadingTrailingThrottle,
  getResidueDomKey,
  useMolVisContext,
  type ResidueTarget,
} from "@/components/contexts/MolVisContext";
import {
  useLoadingTask,
  LoadingSpinnerAnimation,
} from "@/components/plots/maps/utils/loadingSpinner";
import {
  extractResidueFromLoci,
  extractStructureSequence,
  fetchMolstarStructureData,
  getPrimaryStructure,
  loadMolstarStructureData,
  resolveResidueLoci,
  type LoadedMolstarStructureData,
  type MolstarFormat,
  type ResidueNumberingScheme,
} from "./molstarHelpers";
import {
  MolstarOverviewInset,
  type MolstarOverviewInsetProps,
} from "./MolstarOverviewInset";
import { useMolstarPlugin } from "./useMolstarPlugin";

export type { MolstarFormat, ResidueNumberingScheme };

export interface Molstar3DVisProps {
  chartName: string;
  structureUrl?: string;
  format?: MolstarFormat;
  numberingScheme?: ResidueNumberingScheme;
  /** Whether Mol*'s built-in UI is visible initially. Defaults to `false` (headless). */
  defaultShowUI?: boolean;
  /** Whether to place the Mol* UI toggle button in the enclosing ViewCard header. Defaults to `true`. */
  showUIToggle?: boolean;
  /** Whether to render the floating bottom-left 3D overview inset. Defaults to `true`. */
  showOverview?: boolean;
  /** Optional layout/style overrides for {@link MolstarOverviewInset}. */
  overviewProps?: Partial<Omit<MolstarOverviewInsetProps, "mainPlugin" | "structureUrl" | "structureData" | "format" | "numberingScheme" | "hidden">>;
}

/** Mol* canvas synchronized with the sequence and heatmap views. */
export function MolstarStructurePlot({
  chartName,
  structureUrl: propStructureUrl,
  format = "mmcif",
  numberingScheme = "auth_seq_id",
  defaultShowUI = false,
  showUIToggle = true,
  showOverview = true,
  overviewProps,
}: Molstar3DVisProps) {
  const t = useTranslations("component_Molstar3DVis");
  const {
    structureUrl,
    setStructureChains,
    setSelectedResidues,
    getSelectedResidues,
    subscribeSelection,
    setHoveredResidues,
    getHoveredResidues,
    getHoverSource,
    subscribeHover,
  } = useMolVisContext();
  const activeUrl = propStructureUrl ?? structureUrl;
  const containerRef = useRef<HTMLDivElement>(null);
  const [showUI, setShowUI] = useState(defaultShowUI);
  const plugin = useMolstarPlugin(containerRef, "Mol*");
  const [loadedStructure, setLoadedStructure] = useState<{
    url: string;
    payload: LoadedMolstarStructureData;
  } | null>(null);
  const loadedStructureData =
    activeUrl && loadedStructure?.url === activeUrl
      ? loadedStructure.payload
      : null;
  const [structureVersion, setStructureVersion] = useState(0);
  const { start: startLoading, stop: stopLoading } = useLoadingTask(
    `${chartName} structure`,
  );

  // Collapse Mol* panels and exit expanded mode when returning to headless view.
  useEffect(() => {
    if (!plugin || showUI) return;
    void PluginCommands.Layout.Update(plugin, {
      state: { showControls: false, isExpanded: false, expandToFullscreen: false },
    });
  }, [plugin, showUI]);

  useEffect(() => () => setStructureChains([]), [setStructureChains]);

  // Forward interactions from the 3D canvas into shared state.
  useEffect(() => {
    if (!plugin) return;

    let lastHoverKey = "";
    const publishHover = createLeadingTrailingThrottle(
      (residue: ResidueTarget | null) => {
        setHoveredResidues(residue ? [residue] : [], "molstar");
      },
      40,
    );

    const hover = plugin.behaviors.interaction.hover.subscribe(({ current }) => {
      const residue = extractResidueFromLoci(current.loci, numberingScheme);
      const nextKey = residue
        ? getResidueDomKey(residue.chainId, residue.seqId)
        : "";
      if (nextKey === lastHoverKey) return;
      lastHoverKey = nextKey;
      publishHover(residue);
    });
    const click = plugin.behaviors.interaction.click.subscribe(
      ({ current, button }) => {
        if (button !== undefined && !(button & ButtonsType.Flag.Primary)) {
          return;
        }
        const residue = extractResidueFromLoci(current.loci, numberingScheme);
        setSelectedResidues(residue ? [residue] : []);
      },
    );

    return () => {
      publishHover.cancel();
      hover.unsubscribe();
      click.unsubscribe();
    };
  }, [plugin, numberingScheme, setHoveredResidues, setSelectedResidues]);

  // Fetch the active structure payload once and share it with the overview inset.
  useEffect(() => {
    if (!activeUrl) {
      return;
    }
    const controller = new AbortController();
    let cancelled = false;

    const fetchStructure = async () => {
      startLoading();
      try {
        const payload = await fetchMolstarStructureData(
          activeUrl,
          format,
          controller.signal,
        );
        if (!cancelled) {
          setLoadedStructure({ url: activeUrl, payload });
        }
      } catch (error) {
        if (
          !cancelled &&
          !(error instanceof DOMException && error.name === "AbortError")
        ) {
          console.error("Failed to fetch Mol* structure:", error);
        }
      } finally {
        if (!cancelled) stopLoading();
      }
    };

    void fetchStructure();
    return () => {
      cancelled = true;
      controller.abort();
      stopLoading();
    };
  }, [activeUrl, format, startLoading, stopLoading]);

  // Parse and load the buffered structure payload into the main Mol* plugin.
  useEffect(() => {
    if (!plugin) return;
    let cancelled = false;

    const load = async () => {
      startLoading();
      try {
        const loaded = await loadMolstarStructureData(
          plugin,
          loadedStructureData,
          () => cancelled,
        );
        if (loaded && !cancelled) {
          setStructureVersion((version) => version + 1);
        }
      } catch (error) {
        if (!cancelled) console.error("Failed to load Mol* structure:", error);
      } finally {
        if (!cancelled) stopLoading();
      }
    };

    void load();
    return () => {
      cancelled = true;
      stopLoading();
    };
  }, [plugin, loadedStructureData, startLoading, stopLoading]);

  // Build O(1) residue lookup cache and extract real polymer sequence once per structure load.
  useEffect(() => {
    if (!plugin) return;
    const structure = getPrimaryStructure(plugin);
    setStructureChains(
      structure ? extractStructureSequence(structure, numberingScheme) : [],
    );
  }, [plugin, structureVersion, numberingScheme, setStructureChains]);

  // External hover bypasses React renders and updates Mol* directly through the store.
  useEffect(() => {
    if (!plugin) return;
    let hoverFrame = 0;

    const syncHover = () => {
      const structure = getPrimaryStructure(plugin);
      if (!structure || getHoverSource() === "molstar") return;

      const loci = resolveResidueLoci(
        structure,
        getHoveredResidues(),
        numberingScheme,
      );
      if (Loci.isEmpty(loci)) {
        plugin.managers.interactivity.lociHighlights.clearHighlights();
      } else {
        plugin.managers.interactivity.lociHighlights.highlightOnly({ loci });
      }
    };

    syncHover();
    const unsubscribe = subscribeHover((_residues, source) => {
      if (source === "molstar") {
        if (hoverFrame) {
          cancelAnimationFrame(hoverFrame);
          hoverFrame = 0;
        }
        return;
      }
      if (hoverFrame) return;
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0;
        syncHover();
      });
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(hoverFrame);
    };
  }, [
    plugin,
    structureVersion,
    numberingScheme,
    getHoveredResidues,
    getHoverSource,
    subscribeHover,
  ]);

  // Reflect selections in Mol* without subscribing React state to selectedResidues.
  useEffect(() => {
    if (!plugin) return;

    const syncSelection = (residues: readonly ResidueTarget[]) => {
      const structure = getPrimaryStructure(plugin);
      if (!structure) return;

      const loci = resolveResidueLoci(structure, residues, numberingScheme);
      plugin.managers.interactivity.lociSelects.deselectAll();
      if (Loci.isEmpty(loci)) {
        plugin.managers.structure.focus.clear();
      } else {
        plugin.managers.structure.selection.fromLoci("set", loci, false);
        plugin.managers.camera.focusLoci(loci);
      }
    };

    syncSelection(getSelectedResidues());
    return subscribeSelection(syncSelection);
  }, [
    plugin,
    structureVersion,
    numberingScheme,
    getSelectedResidues,
    subscribeSelection,
  ]);

  return (
    <div className="relative h-full w-full overflow-hidden rounded-lg bg-white">
      {showUIToggle && (
        <CardHeaderAction>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t(showUI ? "hideMolstarUI" : "showMolstarUI")}
            title={t(showUI ? "hideMolstarUI" : "showMolstarUI")}
            aria-pressed={showUI}
            onClick={() => setShowUI((prev) => !prev)}
            className={`h-8 w-8 text-white hover:text-slate-900 focus-visible:ring-white ${showUI ? "bg-white/25" : ""
              }`}
          >
            <Settings className="h-5 w-5" aria-hidden="true" />
          </Button>
        </CardHeaderAction>
      )}
      <div
        ref={containerRef}
        id={chartName}
        role="region"
        className={`relative h-full w-full ${showUI ? "" : "molstar-headless"}`}
        aria-label={t("viewerAriaLabel")}
      >
        {plugin && <Plugin plugin={plugin} />}
      </div>
      {showOverview && (
        <MolstarOverviewInset
          mainPlugin={plugin}
          structureUrl={activeUrl}
          structureData={loadedStructureData}
          format={format}
          numberingScheme={numberingScheme}
          hidden={showUI}
          {...overviewProps}
        />
      )}
      <LoadingSpinnerAnimation />
    </div>
  );
}

export const Molstar3DVis = MolstarStructurePlot;
export default MolstarStructurePlot;
