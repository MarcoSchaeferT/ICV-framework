/**
 * Responsive layout geometry helpers shared by grid containers and resizable cards.
 */

/**
 * Computes how many columns fit inside an `auto-fit` CSS Grid container for a
 * given minimum card width, gap, and optional horizontal padding.
 *
 * @param containerWidth - Measured outer width of the grid container in pixels.
 * @param minCardWidth - Minimum width per column track in pixels.
 * @param gapSize - Grid column gap in pixels.
 * @param horizontalPadding - Total left + right padding subtracted from `containerWidth`.
 * @returns Positive integer column count (at least `1`).
 */
export function computeAutoFitColumnCount(
  containerWidth: number,
  minCardWidth: number,
  gapSize: number,
  horizontalPadding: number = 0,
): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 1;
  if (!Number.isFinite(minCardWidth) || minCardWidth <= 0) return 1;

  const safeGap = Number.isFinite(gapSize) && gapSize >= 0 ? gapSize : 0;
  const safePadding = Number.isFinite(horizontalPadding) && horizontalPadding >= 0 ? horizontalPadding : 0;
  const availableWidth = Math.max(0, containerWidth - safePadding);

  return Math.max(1, Math.floor((availableWidth + safeGap) / (minCardWidth + safeGap)));
}

/**
 * Clamps a card's requested grid span to the active column count and row bounds
 * so manual resizing or narrow viewports never create overflowing implicit tracks.
 *
 * @param requestedColSpan - Desired column span.
 * @param requestedRowSpan - Desired row span.
 * @param activeCols - Current number of columns in the host grid.
 * @param minRows - Minimum allowed row span.
 * @param maxRows - Maximum allowed row span.
 * @returns Clamped `{ colSpan, rowSpan }` tuple object.
 */
export function clampGridSpan(
  requestedColSpan: number,
  requestedRowSpan: number,
  activeCols: number,
  minRows: number = 2,
  maxRows: number = 16,
): { colSpan: number; rowSpan: number } {
  const safeCols = Math.max(1, Math.floor(Number.isFinite(activeCols) ? activeCols : 1));
  const safeMinRows = Math.max(1, Math.floor(minRows));
  const safeMaxRows = Math.max(safeMinRows, Math.floor(maxRows));

  const colSpan = Math.min(
    safeCols,
    Math.max(1, Math.round(Number.isFinite(requestedColSpan) ? requestedColSpan : 1)),
  );
  const rowSpan = Math.min(
    safeMaxRows,
    Math.max(safeMinRows, Math.round(Number.isFinite(requestedRowSpan) ? requestedRowSpan : safeMinRows)),
  );

  return { colSpan, rowSpan };
}

/**
 * Resolves a card's column span inside a proportional N-column CSS Grid so the
 * card never shrinks below `minCardWidth` pixels on narrower viewports.
 *
 * When the declared `requestedColSpan` already yields at least `minCardWidth`
 * pixels, the declared span is preserved unchanged. Otherwise, the span is
 * widened to a clean divisor of `totalCols` matching how many minimum-width
 * cards fit per row (e.g., `8 -> 12 -> 24` in a 24-column grid).
 *
 * @param requestedColSpan - Card's declared or user-resized column span.
 * @param totalCols - Total columns in the host grid (e.g., `24`).
 * @param containerWidth - Measured outer width of the grid container in pixels.
 * @param minCardWidth - Minimum pixel width threshold (`<= 0` disables reflow).
 * @param gapSize - Grid column gap in pixels.
 * @param horizontalPadding - Total left + right padding subtracted from `containerWidth`.
 * @returns Effective column span clamped to `[1, totalCols]`.
 */
export function resolveResponsiveColSpan(
  requestedColSpan: number,
  totalCols: number,
  containerWidth: number,
  minCardWidth: number,
  gapSize: number,
  horizontalPadding: number = 0,
): number {
  const safeCols = Math.max(1, Math.floor(Number.isFinite(totalCols) ? totalCols : 1));
  const clampedRequest = Math.min(
    safeCols,
    Math.max(1, Math.round(Number.isFinite(requestedColSpan) ? requestedColSpan : 1)),
  );

  if (
    !Number.isFinite(minCardWidth) ||
    minCardWidth <= 0 ||
    !Number.isFinite(containerWidth) ||
    containerWidth <= 0 ||
    clampedRequest >= safeCols
  ) {
    return clampedRequest;
  }

  const safeGap = Number.isFinite(gapSize) && gapSize >= 0 ? gapSize : 0;
  const safePadding = Number.isFinite(horizontalPadding) && horizontalPadding >= 0 ? horizontalPadding : 0;
  const availableWidth = Math.max(0, containerWidth - safePadding);
  const singleTrackWidth = Math.max(0, (availableWidth - safeGap * (safeCols - 1)) / safeCols);
  const renderedCardWidth = singleTrackWidth * clampedRequest + safeGap * (clampedRequest - 1);

  if (renderedCardWidth >= minCardWidth) {
    return clampedRequest;
  }

  const maxCardsPerRow = computeAutoFitColumnCount(
    containerWidth,
    minCardWidth,
    safeGap,
    safePadding,
  );
  const minSpanForThreshold = Math.ceil(safeCols / maxCardsPerRow);

  return Math.min(safeCols, Math.max(clampedRequest, minSpanForThreshold));
}

/**
 * Inverts Swapy's `slotId -> itemId` map into an `itemId -> hostSlotId` lookup
 * so card-owned resize and expand controls always target the slot currently
 * hosting that card after swaps.
 *
 * @param slotToItemMap - Swapy's `SlotItemMap.asObject` mapping slot IDs to item IDs.
 * @returns Dictionary mapping each non-empty item ID to its current host slot ID.
 */
export function invertSlotItemMap(
  slotToItemMap: Record<string, string | null | undefined>,
): Record<string, string> {
  const itemToSlot: Record<string, string> = {};
  for (const [slotId, itemId] of Object.entries(slotToItemMap)) {
    if (slotId && itemId) {
      itemToSlot[itemId] = slotId;
    }
  }
  return itemToSlot;
}
