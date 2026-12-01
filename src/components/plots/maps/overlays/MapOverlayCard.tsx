"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { HoverCardTooltip } from "@/components/layout/InfoCards";

/**
 * Props for the collapsible {@link MapOverlayCard} wrapper used in map control overlays.
 */
export interface MapOverlayCardProps {
  /** Heading label shown in the card header (remains visible when collapsed). */
  label: React.ReactNode;
  /** Optional localized MDX help component rendered via {@link HoverCardTooltip} next to the collapse button. */
  infoMdx?: React.FC;
  /** Number of CSS Grid columns the card spans. @defaultValue 1 */
  colSpan?: number;
  /** Optional extra CSS classes merged onto the outer card container (e.g. `"col-span-6"`). */
  className?: string;
  /** Control body rendered below the header row when expanded. */
  children: React.ReactNode;
}

/**
 * Collapsible overlay control container for map toolbars.
 *
 * Displays a compact header row with the control label, an optional info tooltip trigger,
 * and a collapse/expand button. When collapsed, only the header row stays visible so users
 * can keep overlay panels unobtrusive over the map canvas.
 */
export function MapOverlayCard({
  label,
  infoMdx,
  colSpan = 1,
  className,
  children,
}: MapOverlayCardProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const t = useTranslations("component_D3MapLayerComponent");
  const toggleLabel = isCollapsed ? t("expandPanel") : t("collapsePanel");

  return (
    <div
      className={`min-w-0 max-w-full overflow-clip text-sm p-2 border bg-white/90 backdrop-blur-[2px] z-10 rounded-lg shadow-md pointer-events-auto${
        isCollapsed ? " self-start" : ""
      }${className ? ` ${className}` : ""}`}
      style={
        colSpan > 1
          ? { gridColumn: `span ${colSpan} / span ${colSpan}` }
          : undefined
      }
    >
      <div
        className={`flex items-center justify-between gap-2 ${
          isCollapsed ? "" : "mb-1"
        }`}
      >
        <span className="min-w-0 truncate">{label}</span>
        <div className="flex shrink-0 items-center gap-1">
          {infoMdx && <HoverCardTooltip MDXContent={infoMdx} />}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-expanded={!isCollapsed}
            aria-label={toggleLabel}
            title={toggleLabel}
            onClick={() => setIsCollapsed((prev) => !prev)}
            className="h-6 w-6 shrink-0 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            {isCollapsed ? (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>
      <div className={isCollapsed ? "hidden" : undefined}>{children}</div>
    </div>
  );
}
