import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampGridSpan,
  computeAutoFitColumnCount,
  invertSlotItemMap,
  resolveResponsiveColSpan,
} from '../../src/components/layout/responsiveGridHelpers.ts';

test('computeAutoFitColumnCount reflows cards across laptop, mobile, and ultrawide widths', () => {
  // MacBook Air 1280px (minus 40px sidebar = ~1240px) with 380px min card width & 20px gap -> 3 columns
  assert.equal(computeAutoFitColumnCount(1240, 380, 20, 40), 3);
  // 1440px MacBook Air (~1400px content) -> 3 columns (~440px each instead of squeezing 5 at ~240px)
  assert.equal(computeAutoFitColumnCount(1400, 380, 20, 40), 3);
  // Ultrawide 2200px -> 5 columns
  assert.equal(computeAutoFitColumnCount(2200, 380, 20, 40), 5);
  // Narrow tablet 860px -> 2 columns
  assert.equal(computeAutoFitColumnCount(860, 380, 20, 40), 2);
  // Mobile 375px -> 1 column
  assert.equal(computeAutoFitColumnCount(375, 380, 20, 40), 1);
  // Invalid widths safely fall back to 1
  assert.equal(computeAutoFitColumnCount(0, 380, 20, 40), 1);
});

test('clampGridSpan prevents panels from exceeding active column count or row bounds', () => {
  assert.deepEqual(clampGridSpan(4, 9, 3), { colSpan: 3, rowSpan: 9 });
  assert.deepEqual(clampGridSpan(0, 1, 3), { colSpan: 1, rowSpan: 2 });
  assert.deepEqual(clampGridSpan(2, 25, 3), { colSpan: 2, rowSpan: 16 });
  assert.deepEqual(clampGridSpan(12, 6, 24), { colSpan: 12, rowSpan: 6 });
});

test('resolveResponsiveColSpan preserves desktop proportions and reflows narrow cards cleanly', () => {
  // 1440px laptop (~1400px grid): 12/24 and 8/24 cards both exceed 380px -> preserved
  assert.equal(resolveResponsiveColSpan(12, 24, 1400, 380, 20, 40), 12);
  assert.equal(resolveResponsiveColSpan(8, 24, 1400, 380, 20, 40), 8);
  assert.equal(resolveResponsiveColSpan(16, 24, 1400, 380, 20, 40), 16);

  // 920px split-screen window: 12/24 (~430px) stays 2-up, 8/24 (~280px) widens to 12/24 (2-up)
  assert.equal(resolveResponsiveColSpan(12, 24, 920, 380, 20, 40), 12);
  assert.equal(resolveResponsiveColSpan(8, 24, 920, 380, 20, 40), 12);

  // 680px tablet: only 1 card >= 380px fits -> 12/24 and 8/24 both widen to 24/24 (full-width stack)
  assert.equal(resolveResponsiveColSpan(12, 24, 680, 380, 20, 40), 24);
  assert.equal(resolveResponsiveColSpan(8, 24, 680, 380, 20, 40), 24);

  // Per-card minWidth=220 (e.g. molVis sidebar / KPI stat chips) keeps 5/24 on 1400px, widens on 700px
  assert.equal(resolveResponsiveColSpan(5, 24, 1400, 220, 20, 40), 5);
  assert.equal(resolveResponsiveColSpan(5, 24, 700, 220, 20, 40), 12);

  // minCardWidth=0 disables reflow
  assert.equal(resolveResponsiveColSpan(4, 24, 600, 0, 20, 40), 4);
});

test('invertSlotItemMap maps swapped Swapy items to their current host slots', () => {
  assert.deepEqual(
    invertSlotItemMap({
      Map1: 'Map2',
      Map2: 'Map1',
      Map3: 'Map3',
      EmptySlot: '',
    }),
    {
      Map2: 'Map1',
      Map1: 'Map2',
      Map3: 'Map3',
    },
  );
});
