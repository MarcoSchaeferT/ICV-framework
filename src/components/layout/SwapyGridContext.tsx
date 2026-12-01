"use client";

import React, { createContext, useContext } from "react";

/** Default minimum card width in pixels shared by `ViewPageShell` and `SwapyGrid`. */
export const DEFAULT_MIN_CARD_WIDTH = 380;

/** Default viewport height baseline in `vh` units shared by `ViewPageShell` and `SwapyGrid`. */
export const DEFAULT_VIEWPORT_HEIGHT_VH = 120;

/** User-driven resize and expansion state for a single Swapy grid slot. */
export interface SlotResizeState {
  /** Custom row span override when resized by pointer or keyboard. */
  rowSpan?: number;
  /** Custom column span override when resized by pointer or keyboard. */
  colSpan?: number;
  /** Whether the slot is currently expanded to full active grid width. */
  isExpanded?: boolean;
  /** Whether the slot is actively being dragged by its resize handle. */
  isResizing?: boolean;
}

/** Discriminated action union driving per-slot resize and expansion transitions. */
export type SlotResizeAction =
  | { type: "resize"; slotId: string; colSpan: number; rowSpan: number }
  | { type: "setResizing"; slotId: string; isResizing: boolean }
  | { type: "toggleExpand"; slotId: string }
  | { type: "reset"; slotId: string };

/** Pure reducer managing per-slot resize, drag, expand, and reset transitions. */
export function slotResizeReducer(
  state: Record<string, SlotResizeState>,
  action: SlotResizeAction,
): Record<string, SlotResizeState> {
  const existing = state[action.slotId];
  switch (action.type) {
    case "resize":
      if (
        existing &&
        existing.colSpan === action.colSpan &&
        existing.rowSpan === action.rowSpan &&
        !existing.isExpanded
      ) {
        return state;
      }
      return {
        ...state,
        [action.slotId]: {
          ...existing,
          colSpan: action.colSpan,
          rowSpan: action.rowSpan,
          isExpanded: false,
        },
      };
    case "setResizing":
      if (Boolean(existing?.isResizing) === action.isResizing) return state;
      return {
        ...state,
        [action.slotId]: { ...existing, isResizing: action.isResizing },
      };
    case "toggleExpand":
      return {
        ...state,
        [action.slotId]: { ...existing, isExpanded: !existing?.isExpanded },
      };
    case "reset": {
      if (!(action.slotId in state)) return state;
      const next = { ...state };
      delete next[action.slotId];
      return next;
    }
  }
}

/** Current resolved geometry registered by each direct grid slot for resize handles. */
export interface RegisteredSlotGeometry {
  /** Current effective column span of the slot. */
  colSpan: number;
  /** Current effective row span of the slot. */
  rowSpan: number;
  /** Minimum allowed row span for the slot. */
  minRowSpan: number;
}

/** Grid geometry and per-slot resize dispatch exposed by `SwapyGrid` to its child cards. */
export interface SwapyGridContextValue {
  /** Currently active number of columns in the grid. */
  activeCols: number;
  /** Whether the grid uses CSS `auto-fit` with uniform card tracks instead of a proportional `cols` grid. */
  autoFit: boolean;
  /** Measured outer pixel width of the host CSS Grid element (`0` before initial measurement). */
  gridWidth: number;
  /** Default minimum pixel width threshold for cards before proportional reflow widens their span. */
  minCardWidth: number;
  /** Grid gap in pixels. */
  gapSize: number;
  /** Single row track height in `vh` units. */
  rowSpanVh: number;
  /** Ref to the CSS Grid DOM element for measuring track dimensions and identifying direct grid children. */
  gridRef: React.RefObject<HTMLDivElement | null>;
  /** Maps each `data-swapy-item` ID to its current host `data-swapy-slot` ID after Swapy swaps. */
  itemToSlotMap: Record<string, string>;
  /** Monotonic counter incremented whenever a Swapy swap or drop settles. */
  swapVersion: number;
  /** Duration in milliseconds of Swapy's FLIP settle animation for the active preset. */
  swapAnimationDurationMs: number;
  /** Per-slot resize and expansion overrides keyed by `data-swapy-slot` ID. */
  slotResizeStates: Record<string, SlotResizeState>;
  /** Effective resolved geometry for each registered grid slot, keyed by `data-swapy-slot` ID. */
  slotGeometries: Record<string, RegisteredSlotGeometry>;
  /** Registers or updates a slot's current effective geometry. */
  registerSlotGeometry: (slotId: string, geometry: RegisteredSlotGeometry) => void;
  /** Stable reducer dispatcher for slot resize, expand, drag, and reset actions. */
  dispatchSlotResize: React.Dispatch<SlotResizeAction>;
}

const noop = () => {};

const DEFAULT_GRID_CONTEXT: SwapyGridContextValue = {
  activeCols: 24,
  autoFit: false,
  gridWidth: 0,
  minCardWidth: DEFAULT_MIN_CARD_WIDTH,
  gapSize: 20,
  rowSpanVh: 8.5,
  gridRef: { current: null },
  itemToSlotMap: {},
  swapVersion: 0,
  swapAnimationDurationMs: 300,
  slotResizeStates: {},
  slotGeometries: {},
  registerSlotGeometry: noop,
  dispatchSlotResize: noop,
};

/** Context sharing live grid geometry and slot resize controls from `SwapyGrid` to each `SGridPlotCard`. */
export const SwapyGridContext = createContext<SwapyGridContextValue>(DEFAULT_GRID_CONTEXT);

/** Reads the enclosing `SwapyGrid` geometry and slot resize controls. */
export function useSwapyGridContext(): SwapyGridContextValue {
  return useContext(SwapyGridContext);
}
