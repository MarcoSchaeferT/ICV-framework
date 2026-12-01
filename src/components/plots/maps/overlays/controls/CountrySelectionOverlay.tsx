"use client";

import React from "react";
import type * as GEOjson from "geojson";
import { useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MapOverlayCard } from "../MapOverlayCard";

/**
 * Props for {@link CountrySelectionOverlay}.
 */
export interface CountrySelectionOverlayProps {
  /** Whether options are derived from GeoJSON map features (`"map"`) or localized `[id, label]` tuples (`"list"`). */
  variant: "map" | "list";
  /** Currently selected country identifier. */
  selectedCountry: string;
  /** GeoJSON features used when `variant` is `"map"`. */
  mapFeatures?: GEOjson.Feature[];
  /** `[value, label]` country options used when `variant` is `"list"`. */
  countryOptions?: [string, string][];
  /** Whether column metadata is loaded and the selector should render. */
  hasMetadata: boolean;
  /** Optional localized MDX help component. */
  infoMdx?: React.FC;
  /** Callback invoked when a country is selected. */
  onSelectCountry: (country: string) => void;
}

/**
 * Collapsible map overlay card for selecting and zooming to a country.
 */
export function CountrySelectionOverlay({
  variant,
  selectedCountry,
  mapFeatures,
  countryOptions,
  hasMetadata,
  infoMdx,
  onSelectCountry,
}: CountrySelectionOverlayProps) {
  const t = useTranslations("component_D3MapLayerComponent");

  const resolvedOptions: [string, string][] =
    variant === "map"
      ? [...(mapFeatures ?? [])]
          .map(
            (feature) =>
              (feature.properties?.name as string | undefined) ||
              (feature.properties?.NAME as string | undefined) ||
              ""
          )
          .filter((country) => Boolean(country))
          .sort((a, b) => a.localeCompare(b))
          .map((country) => [country, country])
      : countryOptions ?? [];

  const placeholder =
    variant === "map"
      ? "Select country..."
      : `${t.rich("covid19_world_data.select_country_name", { ...t_richConfig })}...`;

  return (
    <MapOverlayCard
      label={<>{t.rich("country", { ...t_richConfig })}:</>}
      infoMdx={infoMdx}
    >
      {hasMetadata && (
        <Select value={selectedCountry} onValueChange={onSelectCountry}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {resolvedOptions.map(([value, label], index) => (
                <SelectItem key={index} value={value}>
                  <b>{label}</b>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
    </MapOverlayCard>
  );
}
