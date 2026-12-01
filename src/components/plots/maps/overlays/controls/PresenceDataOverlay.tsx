"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { MosquitoIcon } from "@messages/reactIcons";
import { t_richConfig } from "@/app/const_store";
import { getPresenceDataColor } from "@/components/plots/colorMaps";
import { Checkbox } from "@/components/ui/checkbox";
import { MapOverlayCard } from "../MapOverlayCard";
import { OverlayFilterSelect } from "./OverlayFilterSelect";

/**
 * Props for {@link PresenceDataOverlay}.
 */
export interface PresenceDataOverlayProps {
  /** Whether the presence data overlay is currently enabled. */
  checked: boolean;
  /** Active species filter (`"ALL"` or species name). */
  species: string;
  /** Active year filter (`"ALL"` or year string). */
  year: string;
  /** Available species entries fetched from the database. */
  speciesOptions?: Array<{ feature?: string }>;
  /** Available year entries fetched from the database. */
  yearOptions?: Array<{ feature?: string }>;
  /** Active color map key used to compute high-contrast presence marker colors. */
  colorMapType: string;
  /** Optional explicit presence marker color override. */
  presenceDataColor?: string;
  /** Optional localized MDX help component. */
  infoMdx?: React.FC;
  /** Callback invoked when the visibility checkbox is toggled. */
  onToggle: (checked: boolean) => void;
  /** Callback invoked when the species filter changes. */
  onSpeciesChange: (value: string) => void;
  /** Callback invoked when the year filter changes. */
  onYearChange: (value: string) => void;
}

/**
 * Collapsible map overlay card for toggling and filtering mosquito presence point data.
 */
export function PresenceDataOverlay({
  checked,
  species,
  year,
  speciesOptions,
  yearOptions,
  colorMapType,
  presenceDataColor,
  infoMdx,
  onToggle,
  onSpeciesChange,
  onYearChange,
}: PresenceDataOverlayProps) {
  const t = useTranslations("component_D3MapLayerComponent");

  return (
    <MapOverlayCard
      label={t.rich("presence_data.description", { ...t_richConfig })}
      infoMdx={infoMdx}
    >
      <div className="grid grid-cols-7 gap-2">
        <div className="flex flex-col items-center justify-center">
          <div className="mb-1 flex items-center justify-center relative">
            <MosquitoIcon size={20} />
            <span
              className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border border-black/40 shadow-xs"
              style={{
                backgroundColor: getPresenceDataColor(
                  colorMapType,
                  presenceDataColor
                ),
              }}
              title={colorMapType}
            />
          </div>
          <Checkbox
            className="scale-140 m-1 mt-1.5"
            id="isPresData-checkbox"
            checked={checked}
            onCheckedChange={(value) => onToggle(value === true)}
          />
        </div>

        <OverlayFilterSelect
          id="species-select"
          className="col-span-3"
          label={t.rich("presence_data.dropdownSpecies", { ...t_richConfig })}
          value={species}
          options={speciesOptions}
          onValueChange={onSpeciesChange}
        />

        <OverlayFilterSelect
          id="year-select"
          className="col-span-3"
          label={t.rich("presence_data.dropdownYear", { ...t_richConfig })}
          value={year}
          options={yearOptions}
          onValueChange={onYearChange}
        />
      </div>
    </MapOverlayCard>
  );
}
