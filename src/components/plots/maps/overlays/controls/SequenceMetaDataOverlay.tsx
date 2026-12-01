"use client";

import React, { useId } from "react";
import * as d3 from "d3";
import { useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { MapOverlayCard } from "../MapOverlayCard";
import { OverlayFilterSelect } from "./OverlayFilterSelect";

/**
 * Props for {@link SequenceMetaDataOverlay}.
 */
export interface SequenceMetaDataOverlayProps {
  /** Whether the sequence metadata donut layer is enabled. */
  checked: boolean;
  /** Current pie/donut marker base size in pixels. */
  pieSize: number;
  /** Selected serotype/organism filter (`"ALL"` or category name). */
  organism: string;
  /** Selected year filter (`"ALL"` or year string). */
  year: string;
  /** Available organism/serotype entries from the database. */
  organismOptions?: Array<{ feature?: string }>;
  /** Available year entries from the database. */
  yearOptions?: Array<{ feature?: string }>;
  /** Color swatch lookup keyed by organism/serotype name. */
  donutColors: Record<string, string>;
  /** D3 sequential color scale for country sequence count totals. */
  colorScale: d3.ScaleSequential<string, never> | null;
  /** Optional localized MDX help component. */
  infoMdx?: React.FC;
  /** Callback invoked when the visibility checkbox is toggled. */
  onToggle: (checked: boolean) => void;
  /** Callback invoked to decrease donut marker size. */
  onDecreasePieSize: () => void;
  /** Callback invoked to increase donut marker size. */
  onIncreasePieSize: () => void;
  /** Callback invoked when the organism/serotype filter changes. */
  onOrganismChange: (value: string) => void;
  /** Callback invoked when the year filter changes. */
  onYearChange: (value: string) => void;
}

/**
 * Collapsible map overlay card for dengue serotype count donuts, sizing, filters, and gradient legend.
 */
export function SequenceMetaDataOverlay({
  checked,
  pieSize,
  organism,
  year,
  organismOptions,
  yearOptions,
  donutColors,
  colorScale,
  infoMdx,
  onToggle,
  onDecreasePieSize,
  onIncreasePieSize,
  onOrganismChange,
  onYearChange,
}: SequenceMetaDataOverlayProps) {
  const t = useTranslations("component_D3MapLayerComponent");
  const gradientId = useId();

  return (
    <MapOverlayCard
      label={t.rich("sequence_Metadata.description", { ...t_richConfig })}
      infoMdx={infoMdx}
    >
      <div className="grid grid-cols-8 gap-2">
        <div className="col-span-1 mt-4 flex items-center justify-center">
          <Checkbox
            className="scale-140"
            id="isSequenceMetaData-checkbox"
            checked={checked}
            onCheckedChange={(value) => onToggle(value === true)}
          />
        </div>
        <div className="col-span-1 mt-0 flex flex-col gap-0">
          <span className="pl-1 text-xs">{pieSize}</span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="w-5 h-4 mt-1 hover:bg-accent"
            onClick={onDecreasePieSize}
            aria-label="Decrease pie size"
          >
            <span className="text-lg font-bold">−</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="w-5 h-4 hover:bg-accent"
            onClick={onIncreasePieSize}
            aria-label="Increase pie size"
          >
            <span className="text-lg font-bold">+</span>
          </Button>
        </div>

        <OverlayFilterSelect
          id="organism-select"
          className="col-span-3"
          label={t.rich("sequence_Metadata.dropdownType", { ...t_richConfig })}
          value={organism}
          options={organismOptions}
          onValueChange={onOrganismChange}
          renderOption={(feature) => (
            <>
              <span
                className="inline-block w-4 h-4 mr-1.5 align-middle rounded-[3px] border border-[#888]"
                style={{ background: donutColors[feature] || "#ccc" }}
              />
              {feature}
            </>
          )}
        />

        <OverlayFilterSelect
          id="seq-year-select"
          className="col-span-3"
          label={t.rich("sequence_Metadata.dropdownYear", { ...t_richConfig })}
          value={year}
          options={yearOptions}
          onValueChange={onYearChange}
          renderOption={(feature) => (feature === "1" ? "N/A" : feature)}
        />
      </div>

      {colorScale && (
        <div className="mt-1 w-full">
          <svg className="w-full block" height={24}>
            <defs>
              <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="0%">
                {d3.range(0, 1.01, 0.1).map((step) => (
                  <stop
                    key={step}
                    offset={`${step * 100}%`}
                    stopColor={colorScale(
                      step * (colorScale.domain()[1] - colorScale.domain()[0]) +
                        colorScale.domain()[0]
                    )}
                  />
                ))}
              </linearGradient>
            </defs>
            <rect x={0} y={6} width="100%" height={12} fill={`url(#${gradientId})`} />
            <text x={2} y={16} fontSize={12} fill="#fff" textAnchor="start">
              {Math.round(colorScale.domain()[0])}
            </text>
            <text x="99%" y={16} fontSize={12} fill="#000000" textAnchor="end">
              {Math.round(colorScale.domain()[1])}
            </text>
          </svg>
        </div>
      )}
    </MapOverlayCard>
  );
}
