"use client";

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { createSwapy, type Swapy } from "swapy";
import { useObservedWidth } from "@/app/hooks/useObservedWidth";
import {
  InterfaceContextProvider,
  type InterfaceContextProviderProps,
} from "@/components/contexts/InterfaceContext";
import { ChartDatasetProvider } from "@/components/contexts/ChartDatasetContext";
import { useUIContext } from "@/components/contexts/UIContext";
import { CardPropsClass } from "@/components/layout/CardWrapper";
import SGridPlotCard from "@/components/layout/SwapyGridPlotCard";
import {
  DEFAULT_MIN_CARD_WIDTH,
  DEFAULT_VIEWPORT_HEIGHT_VH,
  SwapyGridContext,
  slotResizeReducer,
  type RegisteredSlotGeometry,
} from "@/components/layout/SwapyGridContext";
import {
  computeAutoFitColumnCount,
  invertSlotItemMap,
} from "@/components/layout/responsiveGridHelpers";
import { ViewMainInfoComponent } from "@/components/ViewPageMainInfo";

const SidebarRight = lazy(() => import("@/components/layout/SidebarRight"));

/**
 * Props accepted by {@link ViewCard}.
 *
 * @example
 * ```tsx
 * import { ViewCard, type ViewCardProps } from "@/framework";
 *
 * const cardConfig: ViewCardProps = {
 *   id: "albopictus-overview-map",
 *   span: [5, 24],
 *   title: "Global Coefficient of Variation Map",
 *   description: "Monthly Aedes albopictus prediction uncertainty",
 *   footer: "Source: ICV habitat suitability model",
 *   children: <div id="albopictus-map-slot" />,
 * };
 * ```
 */
export interface ViewCardProps {
  /** Stable DOM and Swapy slot identifier. */
  id: string;
  /** Grid row span followed by grid column span (`[rowSpan, colSpan]`). @defaultValue [1, 1] */
  span?: [number, number];
  /** Visible card heading. @defaultValue "" */
  title?: string;
  /** Short description displayed below the heading. @defaultValue "" */
  description?: string;
  /** Attribution or supporting text displayed below the card content. @defaultValue "" */
  footer?: string;
  /** Tailwind background utility applied to the card shell. @defaultValue "bg-surface-light" */
  bgColor?: string;
  /** Optional MDX-backed explanation component for the card header popover. */
  infoMdx?: React.FC<Record<string, unknown>>;
  /** Whether to draw the visual attention border around the grid slot. @defaultValue false */
  glow?: boolean;
  /** Whether the card exposes expand and drag-to-resize controls. @defaultValue true */
  resizable?: boolean;
  /** Optional per-card minimum width threshold in pixels overriding the grid's `minCardWidth` during proportional reflow. */
  minWidth?: number;
  /** Visualization, table, or documentation content hosted by the card. */
  children: React.ReactNode;
}

/**
 * Declarative, type-safe card component for {@link SwapyGrid} and {@link ViewPageShell}.
 *
 * @param props - Card slot identity, grid span, header metadata, MDX info component, and child visualization.
 * @returns A Swapy-enabled grid card with an isolated loading-spinner context and contextual help popover.
 *
 * @remarks
 * Eliminates manual `CardPropsClass` instantiation and imperative `.infoCard` mutation in view pages while
 * preserving the underlying `SGridPlotCard` and `CardWrapper` contracts (including `.gridPlotCardContent` resize detection).
 *
 * @example
 * ```tsx
 * import { ViewCard } from "@/framework";
 *
 * export function UncertaintyMapCard() {
 *   return (
 *     <ViewCard
 *       id="map-overview"
 *       span={[5, 24]}
 *       title="Global Coefficient of Variation Map"
 *     >
 *       <div id="uncertainty-map-canvas" />
 *     </ViewCard>
 *   );
 * }
 * ```
 */
export const ViewCard: React.FC<ViewCardProps> = ({
  id,
  span = [1, 1],
  title = "",
  description = "",
  footer = "",
  bgColor = "bg-surface-light",
  infoMdx,
  glow = false,
  resizable = true,
  minWidth,
  children,
}) => {
  const cardProps = CardPropsClass(id, title, description, footer, bgColor);

  if (infoMdx) {
    cardProps.infoCard = {
      content: infoMdx,
    };
  }

  return (
    <SGridPlotCard rowColSpan={span} cardProps={cardProps} glow={glow} resizable={resizable} minWidth={minWidth}>
      {children}
    </SGridPlotCard>
  );
};

/**
 * Props accepted by {@link SwapyGrid}.
 *
 * @example
 * ```tsx
 * import { ViewCard, type SwapyGridProps } from "@/framework";
 *
 * const gridProps: SwapyGridProps = {
 *   cols: 24,
 *   viewportHeightVh: 120,
 *   children: (
 *     <ViewCard id="dengue-map" span={[9, 24]} title="Dengue Serotype Distribution">
 *       <div id="dengue-map-slot" />
 *     </ViewCard>
 *   ),
 * };
 * ```
 */
export interface SwapyGridProps {
  /** Grid cards ({@link ViewCard}) rendered inside the layout. */
  children: React.ReactNode;
  /**
   * Number of grid columns when `autoFit` is `false`.
   * @defaultValue 24
   */
  cols?: number;
  /**
   * Minimum card width in pixels before cards automatically reflow onto additional rows.
   * Applies to both proportional (`cols`) layouts and `autoFit` grids. Set to `0` to disable reflow.
   * @defaultValue 380
   */
  minCardWidth?: number;
  /**
   * When `true`, uses CSS Grid `repeat(auto-fit, minmax(min(100%, minCardWidth), 1fr))`
   * for equal-width card decks (such as `span={[9, 1]}`). When `false`, preserves the
   * proportional `cols` grid while widening cards that would drop below `minCardWidth`.
   * @defaultValue false
   */
  autoFit?: boolean;
  /**
   * Total grid viewport height in `vh` units before subtracting navbar and gap offsets.
   * @defaultValue 120
   */
  viewportHeightVh?: number;
  /** Whether Swapy drag-and-drop slot swapping is enabled. @defaultValue true */
  swapyEnabled?: boolean;
  /** Swapy interaction trigger mode. @defaultValue "hover" */
  swapMode?: "hover" | "drop";
  /** Swapy animation preset. @defaultValue "dynamic" */
  swapAnimation?: "dynamic" | "spring" | "none";
  /**
   * Optional page identifier that mounts a collapsible `SidebarRight` chart registry
   * inside the shared Swapy drag-and-drop container.
   */
  sidebarPageId?: string;
  /** Initial open state of the right sidebar when `sidebarPageId` is provided. @defaultValue true */
  sidebarDefaultOpen?: boolean;
}

/**
 * Manages the Swapy drag-and-drop lifecycle, responsive CSS Grid dimensions, and optional right-sidebar chart registry.
 *
 * @param props - Grid column/height configuration, Swapy options, optional sidebar page ID, and card children.
 * @returns A configured Swapy container and responsive grid hosting {@link ViewCard} elements.
 *
 * @remarks
 * Centralizes `createSwapy` initialization and cleanup on unmount. When `sidebarPageId` is supplied, the Swapy
 * container wraps both the primary grid and `SidebarRight` so users can drag dynamically spawned charts directly
 * into grid slots.
 *
 * @example
 * ```tsx
 * import { SwapyGrid, ViewCard } from "@/framework";
 *
 * export function TwoColumnComparisonGrid() {
 *   return (
 *     <SwapyGrid viewportHeightVh={110}>
 *       <ViewCard id="colombia-map" span={[9, 12]} title="Colombia Habitat Suitability">
 *         <div id="colombia-map-canvas" />
 *       </ViewCard>
 *       <ViewCard id="germany-map" span={[9, 12]} title="Germany Habitat Suitability">
 *         <div id="germany-map-canvas" />
 *       </ViewCard>
 *     </SwapyGrid>
 *   );
 * }
 * ```
 */
export const SwapyGrid: React.FC<SwapyGridProps> = ({
  children,
  cols = 24,
  minCardWidth = DEFAULT_MIN_CARD_WIDTH,
  autoFit = false,
  viewportHeightVh = DEFAULT_VIEWPORT_HEIGHT_VH,
  swapyEnabled = true,
  swapMode = "drop",
  swapAnimation = "dynamic",
  sidebarPageId,
  sidebarDefaultOpen = true,
}) => {
  const { layoutDims: layoutSizes } = useUIContext();
  const swapyRef = useRef<Swapy | null>(null);
  const swapContainerRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const isAutoFit = autoFit && minCardWidth > 0;
  const gridWidth = useObservedWidth(gridRef);
  const [itemToSlotMap, setItemToSlotMap] = useState<Record<string, string>>({});
  const [swapVersion, setSwapVersion] = useState<number>(0);
  const [slotResizeStates, dispatchSlotResize] = useReducer(slotResizeReducer, {});
  const [slotGeometries, setSlotGeometries] = useState<Record<string, RegisteredSlotGeometry>>({});

  const swapAnimationDurationMs =
    swapAnimation === "spring" ? 350 : swapAnimation === "none" ? 1 : 300;

  const registerSlotGeometry = useCallback(
    (slotId: string, geometry: RegisteredSlotGeometry) => {
      setSlotGeometries((prev) => {
        const existing = prev[slotId];
        if (
          existing &&
          existing.colSpan === geometry.colSpan &&
          existing.rowSpan === geometry.rowSpan &&
          existing.minRowSpan === geometry.minRowSpan
        ) {
          return prev;
        }
        return { ...prev, [slotId]: geometry };
      });
    },
    [],
  );

  const setStandardGridRef = useCallback((node: HTMLDivElement | null) => {
    swapContainerRef.current = node;
    gridRef.current = node;
  }, []);

  useEffect(() => {
    const container = swapContainerRef.current;
    if (!container || !swapyEnabled) {
      return;
    }

    const instance = createSwapy(container, {
      animation: swapAnimation,
      manualSwap: false,
      swapMode,
      autoScrollOnDrag: true,
    });
    instance.enable(swapyEnabled);
    instance.onSwap((event) => {
      setItemToSlotMap(invertSlotItemMap(event.newSlotItemMap.asObject));
      setSwapVersion((v) => v + 1);
    });
    instance.onSwapEnd((event) => {
      if (event.hasChanged) {
        setItemToSlotMap(invertSlotItemMap(event.slotItemMap.asObject));
      }
      setSwapVersion((v) => v + 1);
    });
    swapyRef.current = instance;

    return () => {
      instance.destroy();
      swapyRef.current = null;
    };
  }, [swapyEnabled, swapMode, swapAnimation]);

  const activeCols = isAutoFit
    ? (gridWidth > 0
        ? computeAutoFitColumnCount(
            gridWidth,
            minCardWidth,
            layoutSizes.gapSize,
            layoutSizes.gapSize * 2,
          )
        : 3)
    : cols;

  const gridContextValue = useMemo(
    () => ({
      activeCols,
      autoFit: isAutoFit,
      gridWidth,
      minCardWidth,
      gapSize: layoutSizes.gapSize,
      rowSpanVh: layoutSizes.rowSpanSize,
      gridRef,
      itemToSlotMap,
      swapVersion,
      swapAnimationDurationMs,
      slotResizeStates,
      slotGeometries,
      registerSlotGeometry,
      dispatchSlotResize,
    }),
    [
      activeCols,
      isAutoFit,
      gridWidth,
      minCardWidth,
      layoutSizes.gapSize,
      layoutSizes.rowSpanSize,
      itemToSlotMap,
      swapVersion,
      swapAnimationDurationMs,
      slotResizeStates,
      slotGeometries,
      registerSlotGeometry,
    ],
  );

  const gridHeight = `calc(${viewportHeightVh}vh - ${layoutSizes.topNavbarHeight}px - ${layoutSizes.gapSize}px)`;

  const gridStyle: React.CSSProperties = {
    gridTemplateColumns: isAutoFit
      ? `repeat(auto-fit, minmax(min(100%, ${minCardWidth}px), 1fr))`
      : `repeat(${cols}, minmax(0, 1fr))`,
    gridAutoRows: `${layoutSizes.rowSpanSize}vh`,
    gap: `${layoutSizes.gapSize}px`,
    ...(sidebarPageId ? { height: gridHeight } : { minHeight: gridHeight }),
    paddingRight: `${layoutSizes.gapSize}px`,
    paddingLeft: `${layoutSizes.gapSize}px`,
    paddingBottom: `${layoutSizes.gapSize}px`,
  };

  //  Layouts: SidebarRight
  if (sidebarPageId) {
    return (
      <SwapyGridContext.Provider value={gridContextValue}>
        <div
          ref={swapContainerRef}
          className="flex w-full"
          style={{ height: gridHeight }}
        >
          <div
            ref={gridRef}
            className="flex-1 grid overflow-y-auto overscroll-contain"
            style={gridStyle}
          >
            {children}
          </div>
          <Suspense fallback={<div aria-hidden className="h-full shrink-0 bg-sidebar" style={{ width: sidebarDefaultOpen ? "20rem" : 0 }} />}>
            <SidebarRight
              pageId={sidebarPageId}
              swapyRef={swapyRef}
              defaultOpen={sidebarDefaultOpen}
            />
          </Suspense>
        </div>
      </SwapyGridContext.Provider>
    );
  }

  // Standard Layout
  return (
    <SwapyGridContext.Provider value={gridContextValue}>
      <div
        ref={setStandardGridRef}
        className="w-full grid"
        style={gridStyle}
      >
        {children}
      </div>
    </SwapyGridContext.Provider>
  );
};

/**
 * Props accepted by {@link ViewPageShell}.
 *
 * @example
 * ```tsx
 * import { ViewCard, type ViewPageShellProps } from "@/framework";
 *
 * const shellProps: ViewPageShellProps = {
 *   heading: "Suitable Mosquito Habitats",
 *   viewportHeightVh: 110,
 *   children: (
 *     <ViewCard id="habitat-overview" span={[9, 24]} title="Global Habitat Suitability">
 *       <div id="habitat-map" />
 *     </ViewCard>
 *   ),
 * };
 * ```
 */
export interface ViewPageShellProps
  extends SwapyGridProps,
    Omit<InterfaceContextProviderProps, "children"> {
  /** Optional introductory heading displayed in the collapsible top info banner. */
  heading?: React.ReactNode;
  /** Optional compiled MDX component rendered in the collapsible top info banner. */
  infoMdx?: React.FC;
  /**
   * Optional list of additional context providers mounted inside `InterfaceContextProvider`
   * (for example, showcase-specific data providers).
   */
  providers?: Array<React.ComponentType<{ children: React.ReactNode }>>;
  /**
   * When `true`, renders `children` directly inside the context providers without wrapping them
   * in an automatic {@link SwapyGrid}, allowing custom intermediate providers or containers.
   * @defaultValue false
   */
  disableGrid?: boolean;
  /**
   * When `true`, omits the collapsible top `ViewMainInfoComponent` banner even when
   * `heading` or `infoMdx` are provided.
   * @defaultValue false
   */
  disableMainInfo?: boolean;
}

/**
 * Top-level page shell for ICV showcase views and dashboard layout templates.
 *
 * @param props - Context seeding options, introductory banner props, Swapy grid layout settings, and view cards.
 * @returns A complete `<main>` view page wired with `InterfaceContextProvider`, `ChartDatasetProvider`, optional `ViewMainInfoComponent`, and `SwapyGrid`.
 *
 * @remarks
 * Consolidates the provider hierarchy, collapsible introductory MDX banner, Swapy lifecycle, and responsive grid
 * layout into a single declarative shell. Set `disableGrid` to `true` when a page needs to insert a custom data
 * provider between `InterfaceContextProvider` and `SwapyGrid`.
 *
 * @example
 * ```tsx
 * import { ViewPageShell, ViewCard } from "@/framework";
 *
 * export function SuitableHabitatsView() {
 *   return (
 *     <ViewPageShell
 *       heading="Suitable Mosquito Habitats"
 *       viewportHeightVh={110}
 *     >
 *       <ViewCard
 *         id="albopictus-probability-map"
 *         span={[9, 24]}
 *         title="Aedes albopictus Probability"
 *       >
 *         <div id="probability-map-container" />
 *       </ViewCard>
 *     </ViewPageShell>
 *   );
 * }
 * ```
 */
export const ViewPageShell: React.FC<ViewPageShellProps> = ({
  heading,
  infoMdx,
  providers,
  initialSelectedGridcellID,
  initialDbRowIDOfSelectedGridcell,
  disableGrid = false,
  disableMainInfo = false,
  cols,
  minCardWidth = DEFAULT_MIN_CARD_WIDTH,
  autoFit = false,
  viewportHeightVh = DEFAULT_VIEWPORT_HEIGHT_VH,
  swapyEnabled,
  swapMode,
  swapAnimation,
  sidebarPageId,
  sidebarDefaultOpen,
  children,
}) => {
  const { layoutDims: layoutSizes } = useUIContext();
  const showMainInfo =
    !disableMainInfo && (heading !== undefined || infoMdx !== undefined);

  const gridOrChildren = disableGrid ? (
    children
  ) : (
    <SwapyGrid
      cols={cols}
      minCardWidth={minCardWidth}
      autoFit={autoFit}
      viewportHeightVh={viewportHeightVh}
      swapyEnabled={swapyEnabled}
      swapMode={swapMode}
      swapAnimation={swapAnimation}
      sidebarPageId={sidebarPageId}
      sidebarDefaultOpen={sidebarDefaultOpen}
    >
      {children}
    </SwapyGrid>
  );

  const wrappedBody = providers?.length
    ? providers.reduceRight<React.ReactNode>(
        (acc, Provider) => <Provider>{acc}</Provider>,
        gridOrChildren,
      )
    : gridOrChildren;

  return (
    <main
      className="flex max-h-fit flex-col items-center justify-between"
      style={{
        paddingTop: layoutSizes.gapSize,
      }}
    >
      <InterfaceContextProvider
        initialSelectedGridcellID={initialSelectedGridcellID}
        initialDbRowIDOfSelectedGridcell={initialDbRowIDOfSelectedGridcell}
      >
        <ChartDatasetProvider>
          {showMainInfo && (
            <ViewMainInfoComponent heading={heading} mdxContent={infoMdx} />
          )}
          {wrappedBody}
        </ChartDatasetProvider>
      </InterfaceContextProvider>
    </main>
  );
};

export default ViewPageShell;
