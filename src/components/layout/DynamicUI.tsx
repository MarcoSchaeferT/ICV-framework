
"use client"
import NavbarTop from "./NavbarTop";
import { Nav_LINKS_LEFT, Nav_LINKS_TOP } from "./NavbarContentGetter";
import { DiseaseSidebar } from "./SidebarLeft";
import { UIContextProvider, useUIContext } from "../contexts/UIContext";
import { LayoutSizesT } from '@/app/const_store';
import { useEffect, useMemo } from "react";
import dynamic from "next/dynamic";
import NavbarLeft from "./NavbarLeft";
import DemoModeDialog from "./DemoModeDialog";
import DisclaimerDialog from "./DisclaimerDialog";
import PlausibleAnalytics from "../PlausibleAnalytics";

const FpsIndicator = dynamic(() => import("./FpsIndicator"), { ssr: false });

/**
 * Props for the application-wide navigation and dialog shell.
 *
 * @example
 * ```tsx
 * const props: DynamicUIProps = {
 *   children: <main>Public-health Vis. Interface</main>,
 *   layoutSizes: {
 *     rowSpanSize: 8.5,
 *     gapSize: 20,
 *     leftSidebarWidth: 40,
 *     leftNavbarWidth: 0,
 *     topNavbarHeight: 64,
 *   },
 * };
 * ```
 */
interface DynamicUIProps {
  /** Localized application route content. */
  children: React.ReactNode;
  /** Initial layout measurements propagated through `UIContext`. */
  layoutSizes: LayoutSizesT;
}

/**
 * Composes the persistent navigation, sidebar, dialogs, and page content.
 *
 * @param props - Localized route content and initial layout measurements.
 * @returns The complete UI shell wrapped in `UIContextProvider`.
 *
 * @remarks
 * This boundary owns shell state only. Linked visualization state must remain below `InterfaceContextProvider` in the
 * Vis. Interface that coordinates the affected widgets.
 */
export default function DynamicUI({ children, layoutSizes }: DynamicUIProps) {
  const isLeftNavbar = false;
  const isPerformanceIndicator = true;

  const adjustedLayoutSizes = useMemo(() => ({
    ...layoutSizes,
    leftNavbarWidth: isLeftNavbar ? layoutSizes.leftNavbarWidth : 0,
    leftSidebarWidth: isLeftNavbar ? 20 : layoutSizes.leftSidebarWidth,
  }), [layoutSizes, isLeftNavbar]);

  return (
    <>
      <UIContextProvider>
        <UpdateLayoutSizes newSizes={adjustedLayoutSizes} />
        <div id="app-shell" className="flex h-screen" style={{ paddingLeft: adjustedLayoutSizes.leftNavbarWidth }}>
          {<DiseaseSidebar />}
          <div className="min-w-0 flex-1">
            <NavbarTop navLinks={Nav_LINKS_TOP()} isOpen={true} />
            {isLeftNavbar && (<NavbarLeft navLinks={Nav_LINKS_LEFT()} isOpen={false} />)}
            {children}
          </div>
        </div>
        {isPerformanceIndicator && <FpsIndicator />}
        <DemoModeDialog />
        <DisclaimerDialog />
        <PlausibleAnalytics />
      </UIContextProvider>
    </>
  )

}



/**
 * Synchronizes layout measurements from the server layout into the client UI context.
 *
 * @param props - New shared Vis. Interface dimensions.
 * @returns No visible output.
 */
function UpdateLayoutSizes({ newSizes }: { newSizes: LayoutSizesT }) {
  const UI_contextT = useUIContext();

  useEffect(() => {
    if (UI_contextT && typeof UI_contextT.setLayoutDims === 'function') {
      UI_contextT.setLayoutDims(newSizes);
    }
  }, [newSizes, UI_contextT]);

  return null;
}
