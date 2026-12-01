"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import CardWrapper, { CardPropsClass } from './CardWrapper';
import styled, { css } from 'styled-components';
import { Hand, Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { useUIContext } from '../contexts/UIContext';
import { LoadingSpinnerProvider } from '../plots/maps/utils/loadingSpinner';
import { useSwapyGridContext } from './SwapyGridContext';
import { clampGridSpan, resolveResponsiveColSpan } from './responsiveGridHelpers';
import { usePanelResize } from './usePanelResize';

const StyledGridPlotCard = styled.div<{
  $rowSpan: number;
  $colSpan: number;
  $glow?: boolean;
  $isResizing?: boolean;
}>`
  background-color: gray;
  grid-row: span ${({ $rowSpan }) => $rowSpan};
  grid-column: span ${({ $colSpan }) => $colSpan};
  min-width: 0;
  border-radius: 8px;
  display: flex;
  justify-content: center;
  align-items: center;
  transition: ${({ $isResizing }) => ($isResizing ? 'none' : 'all 0.3s ease-in-out')};
  box-sizing: border-box;

  ${({ $glow }) => $glow && css`
    border: 2px solid rgba(124, 58, 237, 0.95);
    box-shadow: 0 0 12px rgba(124, 58, 237, 0.5);
    padding: 2px;
  `}
`;

/**
 * Props for one draggable Vis. Interface grid slot.
 *
 * @example
 * ```tsx
 * const props: Props = {
 *   children: <div id="albopictus-map" />,
 *   rowColSpan: [9, 4],
 *   cardProps: CardPropsClass(
 *     "albopictus-map-card",
 *     "Habitat suitability",
 *     "Aedes albopictus monthly mean",
 *     "Source: ICV",
 *   ),
 *   glow: false,
 * };
 * ```
 */
interface Props {
  /** Visualization, table, or documentation content hosted by the card. */
  children: React.ReactNode;
  /** Grid row span followed by grid column span. @default [1, 1] */
  rowColSpan?: [number, number];
  /** Standard card presentation and identity. */
  cardProps: CardPropsClass;
  /** Whether to draw the visual attention border. @default false */
  glow?: boolean;
  /** Whether the card exposes expand and drag-to-resize controls. @default true */
  resizable?: boolean;
  /** Optional per-card minimum width threshold in pixels overriding the grid's `minCardWidth`. */
  minWidth?: number;
}

/**
 * Wraps a standard Vis. Interface card in a Swapy-compatible grid slot and loading-task provider.
 *
 * @param props - Card content, span, presentation, resize toggle, and optional attention state.
 * @returns A draggable and resizable grid card whose swap handle is controlled by `UIContext.isSwapy`.
 *
 * @remarks
 * Each card establishes an independent `LoadingSpinnerProvider`, allowing its map or chart to aggregate multiple
 * asynchronous loading tasks without blocking unrelated cards. Resize and expand controls target the card's current
 * Swapy host slot via {@link usePanelResize}.
 */
const SGridPlotCard: React.FC<Props> = ({
  children,
  rowColSpan = [1, 1],
  cardProps = {} as CardPropsClass,
  glow = false,
  resizable = true,
  minWidth,
}: Props) => {
  const [defaultRowSpan, defaultColSpan] = rowColSpan;
  const ownSlotId = cardProps.id;
  const c = useUIContext();
  const tLayout = useTranslations('component_cardLayout');
  const {
    activeCols,
    autoFit,
    gridWidth,
    minCardWidth,
    gapSize,
    gridRef,
    slotResizeStates,
    registerSlotGeometry,
  } = useSwapyGridContext();

  const cardRef = useRef<HTMLDivElement | null>(null);
  const itemRef = useRef<HTMLDivElement | null>(null);
  const [isDirectGridChild, setIsDirectGridChild] = useState(false);
  const [isResizeHintOpen, setIsResizeHintOpen] = useState(false);

  useEffect(() => {
    const cardEl = cardRef.current;
    const gridEl = gridRef.current;
    setIsDirectGridChild(Boolean(cardEl && gridEl && cardEl.parentElement === gridEl));
  }, [gridRef]);

  const ownSlotState = slotResizeStates[ownSlotId];
  const ownMinRowSpan = Math.min(2, Math.max(1, defaultRowSpan));
  const responsiveDefaultColSpan =
    !autoFit && isDirectGridChild
      ? resolveResponsiveColSpan(
          defaultColSpan,
          activeCols,
          gridWidth,
          minWidth ?? minCardWidth,
          gapSize,
          gapSize * 2,
        )
      : defaultColSpan;

  const ownRequestedColSpan = ownSlotState?.isExpanded
    ? activeCols
    : (ownSlotState?.colSpan ?? responsiveDefaultColSpan);
  const ownRequestedRowSpan = ownSlotState?.rowSpan ?? defaultRowSpan;
  const ownClamped = isDirectGridChild || autoFit
    ? clampGridSpan(ownRequestedColSpan, ownRequestedRowSpan, activeCols, ownMinRowSpan)
    : { colSpan: Math.max(1, ownRequestedColSpan), rowSpan: Math.max(1, ownRequestedRowSpan) };

  const ownGeometry = useMemo(
    () => ({ colSpan: ownClamped.colSpan, rowSpan: ownClamped.rowSpan, minRowSpan: ownMinRowSpan }),
    [ownClamped.colSpan, ownClamped.rowSpan, ownMinRowSpan],
  );

  useEffect(() => {
    if (!ownSlotId || !(isDirectGridChild || autoFit)) return;
    registerSlotGeometry(ownSlotId, ownGeometry);
  }, [autoFit, isDirectGridChild, ownGeometry, ownSlotId, registerSlotGeometry]);

  const {
    hostGeometry,
    hostIsExpanded,
    hostIsResizing,
    hostHasCustomSize,
    hostIsDirectGridChild,
    resetSize,
    toggleExpand,
    handleProps,
  } = usePanelResize({
    itemId: cardProps.id,
    ownSlotId,
    itemRef,
    fallbackGeometry: ownGeometry,
    isOwnDirectGridChild: isDirectGridChild,
  });

  const canExpand =
    resizable && hostIsDirectGridChild && (hostIsExpanded || hostGeometry.colSpan < activeCols);
  const headerActions = resizable && hostIsDirectGridChild ? (
    <>
      {hostHasCustomSize && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={tLayout('resetPanelSize')}
          title={tLayout('resetPanelSize')}
          onClick={resetSize}
          className="h-8 w-8 shrink-0 text-white hover:text-slate-900 focus-visible:ring-white"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
      {canExpand && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={hostIsExpanded ? tLayout('restorePanel') : tLayout('expandPanel')}
          title={hostIsExpanded ? tLayout('restorePanel') : tLayout('expandPanel')}
          aria-pressed={hostIsExpanded}
          onClick={toggleExpand}
          className="h-8 w-8 shrink-0 text-white hover:text-slate-900 focus-visible:ring-white"
        >
          {hostIsExpanded ? (
            <Minimize2 className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
      )}
    </>
  ) : null;

  return (
    <StyledGridPlotCard
      ref={cardRef}
      $rowSpan={ownClamped.rowSpan}
      $colSpan={ownClamped.colSpan}
      $glow={glow}
      $isResizing={Boolean(ownSlotState?.isResizing)}
      id={ownSlotId}
      data-swapy-slot={ownSlotId}
      className="relative"
    >
      <div
        ref={itemRef}
        data-swapy-item={cardProps.id}
        className="size-full text-left flex flex-col min-h-0 min-w-0 relative"
      >
        <div
          className={`handle ${c.isSwapy ? "z-50" : "hidden"} hover:bg-amber-400 border-3 hover:text-2xl border-blue-500 hover:text-amber-50 bg-slate-300 w-10 h-10 rounded-full flex items-center justify-center`}
          data-swapy-handle
          style={{ position: "absolute", top: -12, right: -12 }}
          onClick={(e) => {
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
          }}
          onMouseMove={(e) => {
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
          }}
        >
          <Hand className="w-7 h-7" />
        </div>

        <LoadingSpinnerProvider>
          <CardWrapper cardProps={cardProps} headerActions={headerActions}>
            {children}
          </CardWrapper>
        </LoadingSpinnerProvider>

        {resizable && hostIsDirectGridChild && (
          <HoverCard
            openDelay={200}
            closeDelay={100}
            open={!hostIsResizing && isResizeHintOpen}
            onOpenChange={setIsResizeHintOpen}
          >
            <HoverCardTrigger asChild>
              <div
                role="separator"
                tabIndex={0}
                aria-label={tLayout('resizePanelHandle')}
                aria-orientation="horizontal"
                aria-valuemin={1}
                aria-valuemax={activeCols}
                aria-valuenow={hostGeometry.colSpan}
                aria-valuetext={tLayout('resizeValueText', {
                  cols: hostGeometry.colSpan,
                  maxCols: activeCols,
                  rows: hostGeometry.rowSpan,
                })}
                {...handleProps}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  resetSize();
                }}
                className="group absolute bottom-0 right-0 z-40 flex h-6 w-6 cursor-nwse-resize items-end justify-end rounded-br-md rounded-tl-sm p-1 text-slate-500 transition-colors hover:bg-slate-200/75 hover:text-slate-800 focus:bg-blue-500/20 focus:text-blue-700 focus:ring-2 focus:ring-blue-500 focus:ring-offset-1 focus:outline-hidden"
              >
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="pointer-events-none">
                  <path
                    d="M10 2L2 10M10 6L6 10M10 9.5L9.5 10"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
              </div>
            </HoverCardTrigger>
            <HoverCardContent
              side="top"
              align="end"
              sideOffset={6}
              collisionPadding={8}
              className="pointer-events-none w-max max-w-64 px-2.5 py-2 text-xs shadow-lg"
            >
              <p className="font-semibold text-slate-900 dark:text-slate-50">
                {tLayout('resizeTooltipTitle')}
              </p>
              <p className="mt-1 text-slate-600 dark:text-slate-300">
                {tLayout('resizeTooltipMouse')}
              </p>
              <p className="text-slate-600 dark:text-slate-300">
                {tLayout('resizeTooltipKeyboard')}
              </p>
            </HoverCardContent>
          </HoverCard>
        )}
      </div>
    </StyledGridPlotCard>
  );
};

/** Default export for the Swapy-compatible Vis. Interface grid card. */
export default SGridPlotCard;
