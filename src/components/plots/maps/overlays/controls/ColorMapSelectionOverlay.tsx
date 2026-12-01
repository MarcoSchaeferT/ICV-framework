"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import type { HeatmapColorScheme } from "@/components/plots/colorMaps";
import { ColorMapSelector } from "@/components/plots/shared/ColorMapSelector";
import { MapOverlayCard } from "../MapOverlayCard";

/**
 * Props for {@link ColorMapSelectionOverlay}.
 */
export interface ColorMapSelectionOverlayProps {
  /** Active D3 color map key. */
  colorMapType: string;
  /** Current raster/polygon layer opacity (`0` to `1`). */
  layerOpacity: number;
  /** Optional localized MDX help component. */
  infoMdx?: React.FC;
  /** Optional extra class name applied to the card wrapper. */
  cardClassName?: string;
  /** Callback invoked when the color map scheme changes. */
  onColorMapChange: (value: HeatmapColorScheme) => void;
  /** Callback invoked when the opacity slider changes. */
  onOpacityChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
}

/**
 * Collapsible map overlay card combining {@link ColorMapSelector} and the layer opacity slider.
 */
export function ColorMapSelectionOverlay({
  colorMapType,
  layerOpacity,
  infoMdx,
  cardClassName,
  onColorMapChange,
  onOpacityChange,
}: ColorMapSelectionOverlayProps) {
  const t = useTranslations("component_D3MapLayerComponent");

  return (
    <MapOverlayCard
      label={<>{t.rich("color_map", { ...t_richConfig })}:</>}
      infoMdx={infoMdx}
      className={cardClassName}
    >
      <div className="grid grid-cols-7 gap-2">
        <div className="col-span-5">
          <ColorMapSelector
            value={colorMapType}
            onValueChange={onColorMapChange}
          />
        </div>
        <div className="col-span-2">
          <span className="text-xs">
            {t.rich("opacity", { ...t_richConfig })}:
          </span>
          <input
            type="range"
            value={layerOpacity}
            onChange={onOpacityChange}
            step={0.01}
            min={0.0}
            max={1.0}
            className="w-full"
          />
        </div>
      </div>
    </MapOverlayCard>
  );
}
