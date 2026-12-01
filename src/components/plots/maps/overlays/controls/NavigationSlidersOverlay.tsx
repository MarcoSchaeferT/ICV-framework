"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { t_richConfig } from "@/app/const_store";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  RANGE_LAT,
  RANGE_LONG,
  ZOOM_STEP,
} from "../../constants";
import { MapOverlayCard } from "../MapOverlayCard";

/**
 * Props for {@link NavigationSlidersOverlay}.
 */
export interface NavigationSlidersOverlayProps {
  /** Whether to render the latitude slider card. */
  showLatitudeSlider?: boolean;
  /** Whether to render the longitude slider card. */
  showLongitudeSlider?: boolean;
  /** Whether to render the zoom slider card. */
  showZoomSlider?: boolean;
  /** Current viewport latitude in degrees. */
  latitude: number;
  /** Current viewport longitude in degrees. */
  longitude: number;
  /** Current Leaflet zoom level. */
  zoom: number;
  /** Precision multiplier (e.g. `10` for one decimal place) used to round display labels. */
  rounder: number;
  /** Optional extra class name applied to each slider card wrapper (e.g. `"col-span-6"`). */
  cardClassName?: string;
  /** Change handler for the latitude slider. */
  onLatitudeChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  /** Change handler for the longitude slider. */
  onLongitudeChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  /** Change handler for the zoom slider. */
  onZoomChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
}

/**
 * Renders collapsible latitude, longitude, and zoom range-slider overlay cards for the map controls grid.
 */
export function NavigationSlidersOverlay({
  showLatitudeSlider = false,
  showLongitudeSlider = false,
  showZoomSlider = false,
  latitude,
  longitude,
  zoom,
  rounder,
  cardClassName,
  onLatitudeChange,
  onLongitudeChange,
  onZoomChange,
}: NavigationSlidersOverlayProps) {
  const t = useTranslations("component_D3MapLayerComponent");

  const sliders = [
    {
      key: "latitude",
      visible: showLatitudeSlider,
      label: t.rich("latitude", { ...t_richConfig }),
      value: latitude,
      min: -RANGE_LAT,
      max: RANGE_LAT,
      onChange: onLatitudeChange,
    },
    {
      key: "longitude",
      visible: showLongitudeSlider,
      label: t.rich("longitude", { ...t_richConfig }),
      value: longitude,
      min: -RANGE_LONG,
      max: RANGE_LONG,
      onChange: onLongitudeChange,
    },
    {
      key: "zoom",
      visible: showZoomSlider,
      label: "Zoom",
      value: zoom,
      min: MIN_ZOOM,
      max: MAX_ZOOM,
      step: ZOOM_STEP,
      onChange: onZoomChange,
    },
  ];

  return (
    <>
      {sliders.map(
        ({ key, visible, label, value, min, max, step, onChange }) =>
          visible && (
            <MapOverlayCard
              key={key}
              className={cardClassName}
              label={
                <>
                  {label}: {Math.round(value * rounder) / rounder}
                </>
              }
            >
              <input
                type="range"
                value={value}
                onChange={onChange}
                step={step}
                min={min}
                max={max}
                className="w-full"
              />
            </MapOverlayCard>
          )
      )}
    </>
  );
}
