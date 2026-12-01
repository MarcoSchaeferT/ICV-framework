"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isDatasetIncluded } from "../../helpers";
import type { MapStringFilter } from "../../stringFilters";
import { MapOverlayCard } from "../MapOverlayCard";

/**
 * Props for {@link DatasetSelectionOverlay}.
 */
export interface DatasetSelectionOverlayProps {
  /** Mapping of display keys to database relation names. */
  datasets: Record<string, string> | undefined;
  /** Controlled selected dataset key. */
  selectedDatasetKey?: string;
  /** Initial uncontrolled dataset key when `selectedDatasetKey` is omitted. */
  defaultDatasetKey?: string;
  /** Fallback dataset relation name displayed when no key is selected yet. */
  currentDatasetName?: string;
  /** Optional include substring filter passed to {@link isDatasetIncluded}. */
  includeFilter?: MapStringFilter;
  /** Optional exclude substring filter passed to {@link isDatasetIncluded}. */
  excludeFilter?: MapStringFilter;
  /** Optional localized MDX help component. */
  infoMdx?: React.FC;
  /** Optional extra class name applied to the card wrapper. */
  cardClassName?: string;
  /** Callback invoked when the user chooses a dataset key. */
  onSelectDataset: (datasetKey: string) => void;
}

/**
 * Collapsible map overlay card for selecting the active database dataset.
 */
export function DatasetSelectionOverlay({
  datasets,
  selectedDatasetKey,
  defaultDatasetKey,
  currentDatasetName,
  includeFilter,
  excludeFilter,
  infoMdx,
  cardClassName,
  onSelectDataset,
}: DatasetSelectionOverlayProps) {
  const t = useTranslations("component_D3MapLayerComponent");
  const activeLabel = selectedDatasetKey || currentDatasetName;

  return (
    <MapOverlayCard
      label={<>{t.rich("data_set", { ...t_richConfig })}:</>}
      infoMdx={infoMdx}
      className={cardClassName}
    >
      {datasets && (
        <Select
          value={selectedDatasetKey !== undefined ? selectedDatasetKey : undefined}
          defaultValue={selectedDatasetKey === undefined ? defaultDatasetKey : undefined}
          onValueChange={onSelectDataset}
        >
          <SelectTrigger className="w-full min-w-0">
            <span
              className="truncate flex-1 text-left min-w-0 block"
              title={activeLabel || defaultDatasetKey}
            >
              <SelectValue placeholder={activeLabel || defaultDatasetKey || "Select dataset..."}>
                {selectedDatasetKey !== undefined ? activeLabel : undefined}
              </SelectValue>
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel />
              {Object.keys(datasets).map((key, index) => {
                if (isDatasetIncluded(key, includeFilter, excludeFilter)) {
                  return (
                    <SelectItem key={index} value={key}>
                      {key}
                    </SelectItem>
                  );
                }
                return null;
              })}
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
    </MapOverlayCard>
  );
}
