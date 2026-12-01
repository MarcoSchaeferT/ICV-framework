"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import { Checkbox } from "@/components/ui/checkbox";
import { MapOverlayCard } from "../MapOverlayCard";

/**
 * Props for {@link AutoHideSettingsOverlay}.
 */
export interface AutoHideSettingsOverlayProps {
  /** Initial checked state for settings blend animation. */
  defaultChecked?: boolean;
  /** Callback invoked when the auto-hide checkbox changes. */
  onCheckedChange: (checked: boolean) => void;
}

/**
 * Collapsible two-column map overlay card toggling automatic settings fade-out behavior.
 */
export function AutoHideSettingsOverlay({
  defaultChecked,
  onCheckedChange,
}: AutoHideSettingsOverlayProps) {
  const t = useTranslations("component_D3MapLayerComponent");

  return (
    <MapOverlayCard
      colSpan={2}
      label={t.rich("auto_hide_settings", { ...t_richConfig })}
    >
      <div className="grid grid-cols-4 gap-2">
        <div className="col-span-1 mt-0 flex items-center justify-center">
          <Checkbox
            className="scale-140"
            id="isAutoHideSettings-checkbox"
            defaultChecked={defaultChecked}
            onCheckedChange={(value) => onCheckedChange(value === true)}
          />
        </div>
        <div className="col-span-3">
          {t.rich("auto_hide_settings", { ...t_richConfig })}
        </div>
      </div>
    </MapOverlayCard>
  );
}

/**
 * Props for {@link DataFilteringCheckboxesOverlay}.
 */
export interface DataFilteringCheckboxesOverlayProps {
  /** Initial checked state for country-level aggregation. */
  defaultCountryLevel?: boolean;
  /** Initial checked state for subregion-level aggregation. */
  defaultSubregionLevel?: boolean;
  /** Callback invoked when the country-level checkbox changes. */
  onCountryLevelChange: (checked: boolean) => void;
  /** Callback invoked when the subregion-level checkbox changes. */
  onSubregionLevelChange: (checked: boolean) => void;
}

/**
 * Collapsible map overlay card for toggling country-level and subregion-level aggregation filters.
 */
export function DataFilteringCheckboxesOverlay({
  defaultCountryLevel,
  defaultSubregionLevel,
  onCountryLevelChange,
  onSubregionLevelChange,
}: DataFilteringCheckboxesOverlayProps) {
  const t = useTranslations("component_D3MapLayerComponent");

  return (
    <MapOverlayCard
      label={
        <>
          {t.rich("covid19_world_data.country", { ...t_richConfig })} /{" "}
          {t.rich("covid19_world_data.subregion", { ...t_richConfig })}
        </>
      }
    >
      <div className="mt-2 flex flex-col items-center justify-center">
        <div className="flex flex-col">
          <div className="flex items-center mb-2">
            <Checkbox
              className="scale-140 m-1"
              id="isPresData-checkbox-1"
              defaultChecked={defaultCountryLevel}
              onCheckedChange={(value) => onCountryLevelChange(value === true)}
            />
            <span className="ml-2">
              {t.rich("covid19_world_data.country_level", { ...t_richConfig })}
            </span>
          </div>
          <div className="flex items-center mb-5">
            <Checkbox
              className="scale-140 m-1"
              id="isPresData-checkbox-2"
              defaultChecked={defaultSubregionLevel}
              onCheckedChange={(value) =>
                onSubregionLevelChange(value === true)
              }
            />
            <span className="ml-2">
              {t.rich("covid19_world_data.subregion_level", {
                ...t_richConfig,
              })}
            </span>
          </div>
        </div>
      </div>
    </MapOverlayCard>
  );
}
