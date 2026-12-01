"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import { type metaDataT } from "@/components/plots/MetaDataHandler";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
} from "@/components/ui/select";
import { passesStringFilters } from "../../helpers";
import type { MapStringFilter } from "../../stringFilters";
import { MapOverlayCard } from "../MapOverlayCard";

/**
 * Props for {@link FeatureSelectionOverlay}.
 */
export interface FeatureSelectionOverlayProps {
  /** Active feature column name. */
  selectedFeature: string;
  /** Available feature column names from the active dataset. */
  colNames: string[] | undefined;
  /** Column metadata dictionary describing dimensions and human-readable descriptions. */
  metaData: metaDataT | undefined;
  /** Optional feature name filter passed to {@link passesStringFilters}. */
  featureFilter?: MapStringFilter;
  /** Optional localized MDX help component. */
  infoMdx?: React.FC;
  /** Optional extra class name applied to the card wrapper. */
  cardClassName?: string;
  /** Callback invoked when the user chooses a new feature column. */
  onSelectFeature: (featureName: string) => void;
}

/**
 * Collapsible map overlay card for selecting the visualized feature column.
 */
export function FeatureSelectionOverlay({
  selectedFeature,
  colNames,
  metaData,
  featureFilter,
  infoMdx,
  cardClassName,
  onSelectFeature,
}: FeatureSelectionOverlayProps) {
  const t = useTranslations("component_D3MapLayerComponent");

  const selectedMetadata = metaData?.[selectedFeature as keyof typeof metaData];
  const selectedDimension =
    selectedMetadata?.dimension && selectedMetadata.dimension !== "NA"
      ? ` [${selectedMetadata.dimension}]`
      : "";
  const selectedDescription =
    selectedMetadata?.description && selectedMetadata.description !== "NA"
      ? selectedMetadata.description
      : "";

  return (
    <MapOverlayCard
      label={<>{t.rich("feature", { ...t_richConfig })}:</>}
      infoMdx={infoMdx}
      className={cardClassName}
    >
      {colNames && metaData && (
        <Select value={selectedFeature} onValueChange={onSelectFeature}>
          <SelectTrigger className="w-full text-left text-[15px]">
            {selectedFeature ? (
              <span className="truncate flex-1 text-left min-w-0 block">
                <span className="text-[15px] font-medium">
                  {selectedFeature + selectedDimension}
                </span>
                {selectedDescription && (
                  <span className="ml-2 text-xs italic text-slate-500 dark:text-slate-400">
                    {selectedDescription}
                  </span>
                )}
              </span>
            ) : (
              <span className="text-slate-500 text-sm">loading...</span>
            )}
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel />
              {colNames.map((name) => {
                const columnMetadata = metaData[name as keyof typeof metaData];
                const isAvailable =
                  (columnMetadata?.availability === true ||
                    columnMetadata?.availability === undefined) &&
                  name !== "id";
                const passesFilter = passesStringFilters(name, featureFilter);
                const dimension =
                  columnMetadata?.dimension && columnMetadata.dimension !== "NA"
                    ? ` [${columnMetadata.dimension}]`
                    : "";
                const description = columnMetadata?.description;

                if (isAvailable && passesFilter) {
                  return (
                    <SelectItem key={name} value={name} className="py-2 text-left">
                      <div className="flex max-w-[28rem] flex-col text-left">
                        <span className="text-[15px] font-medium">
                          {name + dimension}
                        </span>
                        {description && description !== "NA" && (
                          <span className="text-xs italic text-slate-500">
                            {description}
                          </span>
                        )}
                      </div>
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
