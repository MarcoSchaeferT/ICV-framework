"use client";

import { useCallback, useRef, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { useSwapyGridContext, type RegisteredSlotGeometry } from "./SwapyGridContext";
import { clampGridSpan } from "./responsiveGridHelpers";

const RESIZE_KEY_DELTAS: Record<string, readonly [colDelta: number, rowDelta: number]> = {
  ArrowRight: [1, 0],
  ArrowLeft: [-1, 0],
  ArrowDown: [0, 1],
  ArrowUp: [0, -1],
};

interface ResizeSession {
  targetSlotId: string;
  startX: number;
  startY: number;
  startColSpan: number;
  startRowSpan: number;
  minRowSpan: number;
  colStepPx: number;
  rowStepPx: number;
}

interface UsePanelResizeParams {
  itemId: string;
  ownSlotId: string;
  itemRef: RefObject<HTMLDivElement | null>;
  fallbackGeometry: RegisteredSlotGeometry;
  isOwnDirectGridChild: boolean;
}

/**
 * Manages pointer drag, keyboard resizing, and header expand/reset controls for
 * a Swapy grid item, always targeting the slot currently hosting `[data-swapy-item]`.
 */
export function usePanelResize({
  itemId,
  ownSlotId,
  itemRef,
  fallbackGeometry,
  isOwnDirectGridChild,
}: UsePanelResizeParams) {
  const {
    activeCols,
    gapSize,
    rowSpanVh,
    gridRef,
    itemToSlotMap,
    slotResizeStates,
    slotGeometries,
    dispatchSlotResize,
  } = useSwapyGridContext();

  const resizeSessionRef = useRef<ResizeSession | null>(null);

  const hostSlotId = itemToSlotMap[itemId] ?? ownSlotId;
  const hostSlotState = slotResizeStates[hostSlotId];
  const hostGeometry = slotGeometries[hostSlotId] ?? fallbackGeometry;
  const hostIsExpanded = Boolean(hostSlotState?.isExpanded);
  const hostIsResizing = Boolean(hostSlotState?.isResizing);
  const hostHasCustomSize =
    hostSlotState?.colSpan !== undefined || hostSlotState?.rowSpan !== undefined;
  const hostIsDirectGridChild = isOwnDirectGridChild || hostSlotId in slotGeometries;

  const getActiveHostSlotId = useCallback((): string => {
    const domSlotId = itemRef.current
      ?.closest("[data-swapy-slot]")
      ?.getAttribute("data-swapy-slot");
    return domSlotId || itemToSlotMap[itemId] || ownSlotId;
  }, [itemId, itemRef, itemToSlotMap, ownSlotId]);

  const getTargetGeometry = useCallback(
    (slotId: string): RegisteredSlotGeometry => slotGeometries[slotId] ?? fallbackGeometry,
    [fallbackGeometry, slotGeometries],
  );

  const resetSize = useCallback(() => {
    const slotId = getActiveHostSlotId();
    if (slotId) dispatchSlotResize({ type: "reset", slotId });
  }, [dispatchSlotResize, getActiveHostSlotId]);

  const toggleExpand = useCallback(() => {
    const slotId = getActiveHostSlotId();
    if (slotId) dispatchSlotResize({ type: "toggleExpand", slotId });
  }, [dispatchSlotResize, getActiveHostSlotId]);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      event.stopPropagation();
      event.preventDefault();
      event.currentTarget.focus();

      const targetSlotId = getActiveHostSlotId();
      if (!targetSlotId) return;

      const target = getTargetGeometry(targetSlotId);
      const gridWidth = gridRef.current?.clientWidth ?? window.innerWidth;
      const usableWidth = Math.max(100, gridWidth - gapSize * 2 - gapSize * Math.max(0, activeCols - 1));

      resizeSessionRef.current = {
        targetSlotId,
        startX: event.clientX,
        startY: event.clientY,
        startColSpan: target.colSpan,
        startRowSpan: target.rowSpan,
        minRowSpan: target.minRowSpan,
        colStepPx: Math.max(36, usableWidth / Math.max(1, activeCols) + gapSize),
        rowStepPx: Math.max(32, (window.innerHeight * rowSpanVh) / 100 + gapSize),
      };
      dispatchSlotResize({ type: "setResizing", slotId: targetSlotId, isResizing: true });
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [activeCols, dispatchSlotResize, gapSize, getActiveHostSlotId, getTargetGeometry, gridRef, rowSpanVh],
  );

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const session = resizeSessionRef.current;
      if (!session) return;

      event.stopPropagation();
      const colDelta = Math.round((event.clientX - session.startX) / session.colStepPx);
      const rowDelta = Math.round((event.clientY - session.startY) / session.rowStepPx);
      const next = clampGridSpan(
        session.startColSpan + colDelta,
        session.startRowSpan + rowDelta,
        activeCols,
        session.minRowSpan,
      );
      dispatchSlotResize({ type: "resize", slotId: session.targetSlotId, ...next });
    },
    [activeCols, dispatchSlotResize],
  );

  const onPointerEnd = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const session = resizeSessionRef.current;
      if (!session) return;
      event.stopPropagation();
      resizeSessionRef.current = null;
      dispatchSlotResize({ type: "setResizing", slotId: session.targetSlotId, isResizing: false });
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    },
    [dispatchSlotResize],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Escape" || event.key === "Home") {
        event.preventDefault();
        resetSize();
        return;
      }

      const delta = RESIZE_KEY_DELTAS[event.key];
      if (!delta) return;

      event.preventDefault();
      event.stopPropagation();

      const targetSlotId = getActiveHostSlotId();
      if (!targetSlotId) return;

      const target = getTargetGeometry(targetSlotId);
      const next = clampGridSpan(
        target.colSpan + delta[0],
        target.rowSpan + delta[1],
        activeCols,
        target.minRowSpan,
      );
      dispatchSlotResize({ type: "resize", slotId: targetSlotId, ...next });
    },
    [activeCols, dispatchSlotResize, getActiveHostSlotId, getTargetGeometry, resetSize],
  );

  return {
    activeCols,
    hostGeometry,
    hostIsExpanded,
    hostIsResizing,
    hostHasCustomSize,
    hostIsDirectGridChild,
    resetSize,
    toggleExpand,
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onKeyDown,
    },
  };
}
