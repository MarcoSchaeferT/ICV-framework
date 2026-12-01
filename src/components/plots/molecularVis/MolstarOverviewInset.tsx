"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { PluginUIContext } from "molstar/lib/mol-plugin-ui/context";
import { Plugin } from "molstar/lib/mol-plugin-ui/plugin";
import { Loci } from "molstar/lib/mol-model/loci";
import { Vec3 } from "molstar/lib/mol-math/linear-algebra/3d/vec3";
import {
  useMolVisContext,
  type ResidueTarget,
} from "@/components/contexts/MolVisContext";
import {
  getPrimaryStructure,
  loadMolstarStructure,
  loadMolstarStructureData,
  resolveResidueLoci,
  type LoadedMolstarStructureData,
  type MolstarFormat,
  type ResidueNumberingScheme,
} from "./molstarHelpers";
import { useMolstarPlugin } from "./useMolstarPlugin";

export interface MolstarOverviewInsetProps {
  /** Main Mol* plugin whose camera orientation is mirrored by this overview. */
  mainPlugin: PluginUIContext | null;
  /** Structure URL loaded by the main viewer. */
  structureUrl?: string;
  /** Pre-fetched structure payload shared from {@link MolstarStructurePlot} to avoid duplicate downloads. */
  structureData?: LoadedMolstarStructureData | null;
  /** Structure format hint. @default "mmcif" */
  format?: MolstarFormat;
  /** Residue numbering scheme for highlighting selected residues. @default "auth_seq_id" */
  numberingScheme?: ResidueNumberingScheme;
  /** Hides the inset visually without tearing down its WebGL2 plugin context. @default false */
  hidden?: boolean;
  /** Container height in pixels or CSS string. @default 115 */
  height?: number | string;
  /** Width-to-height aspect ratio when `width` is omitted. @default 1.4 */
  aspectRatio?: number;
  /** Optional explicit width override. */
  width?: number | string;
  /** Distance from bottom edge. @default 12 */
  bottom?: number | string;
  /** Distance from left edge. @default 12 */
  left?: number | string;
  /** Optional label pill text. */
  label?: string;
  /** Z-index for overlay box. @default 20 */
  zIndex?: number;
  /** Extra CSS classes applied to the outer overlay. @default "" */
  className?: string;
}

/**
 * Renders a floating bottom-left 3D overview inset for {@link MolstarStructurePlot},
 * mirroring the main viewer's viewing angle while keeping the full structure framed.
 * Clicking the inset resets the main viewer's camera to the full structure.
 */
export function MolstarOverviewInset({
  mainPlugin,
  structureUrl,
  structureData,
  format = "mmcif",
  numberingScheme = "auth_seq_id",
  hidden = false,
  height = 115,
  aspectRatio = 1.4,
  width,
  bottom = 12,
  left = 12,
  label,
  zIndex = 20,
  className = "",
}: MolstarOverviewInsetProps) {
  const t = useTranslations("component_Molstar3DVis");
  const { getSelectedResidues, subscribeSelection } = useMolVisContext();
  const containerRef = useRef<HTMLDivElement>(null);
  const overviewPlugin = useMolstarPlugin(containerRef, "Mol* overview");
  const [structureVersion, setStructureVersion] = useState(0);
  const distanceFactorRef = useRef(1);
  const syncOrientationRef = useRef<() => void>(() => {});

  const numHeight = typeof height === "number" ? height : parseFloat(height) || 115;
  const formattedHeight = typeof height === "number" ? `${height}px` : height;
  const formattedWidth =
    width !== undefined
      ? typeof width === "number"
        ? `${width}px`
        : width
      : `${Math.round(numHeight * aspectRatio)}px`;

  // Load the shared structure payload (or URL fallback) and reset the overview zoom factor.
  useEffect(() => {
    if (!overviewPlugin) return;
    const controller = new AbortController();
    let cancelled = false;
    distanceFactorRef.current = 1;

    const load = async () => {
      try {
        const loaded =
          structureData !== undefined
            ? await loadMolstarStructureData(
                overviewPlugin,
                structureData,
                () => cancelled,
              )
            : await loadMolstarStructure(
                overviewPlugin,
                structureUrl,
                format,
                () => cancelled,
                controller.signal,
              );
        if (!loaded || cancelled) return;

        overviewPlugin.managers.camera.reset(undefined, 0);
        setStructureVersion((v) => v + 1);
      } catch (error) {
        if (
          !cancelled &&
          !(error instanceof DOMException && error.name === "AbortError")
        ) {
          console.error("Failed to load Mol* overview structure:", error);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [overviewPlugin, structureData, structureUrl, format]);

  // Mirror the main viewer's camera orientation while staying centered on the committed scene bounding sphere.
  useEffect(() => {
    if (!mainPlugin || !overviewPlugin || hidden) return;
    const mainCam = mainPlugin.canvas3d?.camera;
    const overviewCanvas = overviewPlugin.canvas3d;
    const overviewCam = overviewCanvas?.camera;
    if (!mainCam || !overviewCanvas || !overviewCam) return;

    overviewCanvas.setProps({ cameraResetDurationMs: 0 });

    let frameId = 0;
    const syncOrientation = () => {
      const visibleSphere = overviewCanvas.boundingSphereVisible;
      const sphere =
        visibleSphere.radius > 0 ? visibleSphere : overviewCanvas.boundingSphere;
      if (sphere.radius <= 0) return;

      const dir = Vec3.sub(Vec3(), mainCam.position, mainCam.target);
      const len = Vec3.magnitude(dir);
      if (len < 1e-6) return;

      const radius = Math.max(sphere.radius, 0.01);
      const baseDistance = Math.max(1e-3, overviewCam.getTargetDistance(radius));
      const effectiveDistance = baseDistance * distanceFactorRef.current;
      Vec3.scale(dir, dir, effectiveDistance / len);

      const target = Vec3.clone(sphere.center);
      const nextPos = Vec3.add(Vec3(), target, dir);
      const radiusMax =
        Math.max(overviewCanvas.boundingSphere.radius, radius) *
        overviewCanvas.props.sceneRadiusFactor;

      overviewCam.setState(
        {
          position: nextPos,
          target,
          up: Vec3.clone(mainCam.up),
          radius,
          radiusMax,
        },
        0,
      );
    };

    syncOrientationRef.current = syncOrientation;
    syncOrientation();
    const resizeFrame = requestAnimationFrame(() => {
      overviewPlugin.handleResize();
      syncOrientation();
    });
    const mainSub = mainCam.changed.subscribe(() => {
      if (frameId) return;
      frameId = requestAnimationFrame(() => {
        frameId = 0;
        syncOrientation();
      });
    });
    const commitSub = overviewCanvas.commited.subscribe(() => {
      syncOrientation();
    });
    const resizeSub = overviewCanvas.resized.subscribe(() => {
      syncOrientation();
    });

    return () => {
      syncOrientationRef.current = () => {};
      mainSub.unsubscribe();
      commitSub.unsubscribe();
      resizeSub.unsubscribe();
      cancelAnimationFrame(frameId);
      cancelAnimationFrame(resizeFrame);
    };
  }, [mainPlugin, overviewPlugin, structureVersion, hidden]);

  // Highlight selected residues on the overview without zooming the overview camera.
  useEffect(() => {
    if (!overviewPlugin) return;

    const syncSelection = (residues: readonly ResidueTarget[]) => {
      const structure = getPrimaryStructure(overviewPlugin);
      if (!structure) return;

      const loci = resolveResidueLoci(structure, residues, numberingScheme);
      overviewPlugin.managers.interactivity.lociSelects.deselectAll();
      if (!Loci.isEmpty(loci)) {
        overviewPlugin.managers.structure.selection.fromLoci("set", loci, false);
      }
    };

    syncSelection(getSelectedResidues());
    return subscribeSelection(syncSelection);
  }, [overviewPlugin, structureVersion, numberingScheme, getSelectedResidues, subscribeSelection]);

  const handleResetView = useCallback(() => {
    mainPlugin?.managers.camera.reset();
  }, [mainPlugin]);

  const adjustOverviewZoom = useCallback((multiplier: number) => {
    distanceFactorRef.current = Math.max(
      0.2,
      Math.min(2.5, distanceFactorRef.current * multiplier),
    );
    syncOrientationRef.current();
  }, []);

  if (!structureUrl && !structureData) return null;

  return (
    <div
      aria-hidden={hidden || undefined}
      className={`absolute overflow-hidden rounded-[10px] border-2 border-white/55 bg-white shadow-[0_4px_10px_rgba(0,0,0,0.45)] ${hidden ? "hidden" : ""} ${className}`}
      style={{
        bottom,
        left,
        width: formattedWidth,
        height: formattedHeight,
        zIndex,
        backdropFilter: "blur(2px)",
      }}
    >
      <div
        ref={containerRef}
        aria-hidden="true"
        className="molstar-headless pointer-events-none relative h-full w-full"
      >
        {overviewPlugin && <Plugin plugin={overviewPlugin} />}
      </div>

      <button
        type="button"
        onClick={handleResetView}
        aria-label={t("resetOverviewCamera")}
        title={t("resetOverviewCamera")}
        className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500"
        style={{ zIndex: zIndex + 10 }}
      >
        {label && (
          <span
            className="absolute top-1.5 left-2 pointer-events-none select-none rounded-full px-2 py-0.5 text-white font-semibold tracking-widest"
            style={{
              fontSize: 10,
              background: "rgba(20,20,30,0.72)",
              backdropFilter: "blur(4px)",
            }}
          >
            {label}
          </span>
        )}
      </button>

      <div
        className="absolute top-1 right-1 flex flex-col gap-1"
        style={{ zIndex: zIndex + 20 }}
      >
        <button
          type="button"
          onClick={() => adjustOverviewZoom(0.8)}
          aria-label={t("zoomInOverview")}
          title={t("zoomInOverview")}
          className="flex size-6 items-center justify-center rounded border border-slate-300/80 bg-slate-200/85 text-slate-800 shadow-sm hover:bg-slate-300/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
        >
          <Plus className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => adjustOverviewZoom(1.25)}
          aria-label={t("zoomOutOverview")}
          title={t("zoomOutOverview")}
          className="flex size-6 items-center justify-center rounded border border-slate-300/80 bg-slate-200/85 text-slate-800 shadow-sm hover:bg-slate-300/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
        >
          <Minus className="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export default MolstarOverviewInset;
