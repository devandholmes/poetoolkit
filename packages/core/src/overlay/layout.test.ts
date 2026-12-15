import { describe, expect, it } from 'vitest';
import {
  computePanelRect,
  DEFAULT_PANEL_LAYOUTS,
  estimatePoE2SidePanelWidth,
  OVERLAY_ANCHOR_OPTIONS,
} from './layout.js';

describe('Overlay Layout Positioning & Presets', () => {
  const viewport1440p = { width: 2560, height: 1440 };

  it('computes PoE 2 side panel width proportionally to height/width', () => {
    expect(estimatePoE2SidePanelWidth(viewport1440p)).toBe(871);
    expect(estimatePoE2SidePanelWidth({ width: 1920, height: 1080 })).toBe(653);
  });

  it('positions panels accurately for all 6 anchor presets and clamps within viewport', () => {
    expect(OVERLAY_ANCHOR_OPTIONS.length).toBe(6);

    const rightCursor = computePanelRect({
      panelId: 'price-check',
      layout: { ...DEFAULT_PANEL_LAYOUTS['price-check'], anchor: 'right-of-cursor' },
      viewport: viewport1440p,
      cursorAnchor: { x: 1000, y: 500 },
    });
    expect(rightCursor.x).toBe(1028);
    expect(rightCursor.y).toBe(456);

    const leftCursor = computePanelRect({
      panelId: 'price-check',
      layout: { ...DEFAULT_PANEL_LAYOUTS['price-check'], anchor: 'left-of-cursor', width: 450, height: 550 },
      viewport: viewport1440p,
      cursorAnchor: { x: 1000, y: 500 },
    });
    expect(leftCursor.x).toBe(1000 - 450 - 28);

    // Edge clamping when cursor is near right/bottom border
    const clampedRight = computePanelRect({
      panelId: 'price-check',
      layout: { ...DEFAULT_PANEL_LAYOUTS['price-check'], anchor: 'right-of-cursor', width: 470, height: 620 },
      viewport: viewport1440p,
      cursorAnchor: { x: 2540, y: 1420 },
    });
    expect(clampedRight.x).toBe(2560 - 470 - 16);
    expect(clampedRight.y).toBe(1440 - 620 - 16);

    // Fixed left-of-inventory stays cleanly left of PoE 2 right inventory sidebar
    const leftInv = computePanelRect({
      panelId: 'price-check',
      layout: { ...DEFAULT_PANEL_LAYOUTS['price-check'], anchor: 'left-of-inventory', width: 460, height: 600 },
      viewport: viewport1440p,
    });
    expect(leftInv.x + leftInv.width).toBeLessThanOrEqual(2560 - estimatePoE2SidePanelWidth(viewport1440p));

    // Fixed right-of-stash stays cleanly right of PoE 2 left stash sidebar
    const rightStash = computePanelRect({
      panelId: 'regex-builder',
      layout: { ...DEFAULT_PANEL_LAYOUTS['regex-builder'], anchor: 'right-of-stash' },
      viewport: viewport1440p,
    });
    expect(rightStash.x).toBeGreaterThanOrEqual(estimatePoE2SidePanelWidth(viewport1440p));

    // Center & custom memorized positions + fallback without cursorAnchor
    const centered = computePanelRect({
      panelId: 'item-lookup',
      layout: { ...DEFAULT_PANEL_LAYOUTS['item-lookup'], anchor: 'center' },
      viewport: viewport1440p,
    });
    expect(centered.x).toBe(Math.round((2560 - centered.width) / 2));

    const custom = computePanelRect({
      panelId: 'settings',
      layout: { anchor: 'custom', x: 320, y: 180, width: 800, height: 580 },
      viewport: viewport1440p,
    });
    expect(custom).toEqual({ x: 320, y: 180, width: 800, height: 580 });

    const noCursor = computePanelRect({
      panelId: 'price-check',
      layout: { ...DEFAULT_PANEL_LAYOUTS['price-check'], anchor: 'left-of-cursor' },
      viewport: viewport1440p,
      cursorAnchor: null,
    });
    expect(noCursor.x).toBeGreaterThan(0);

    const noCursorRight = computePanelRect({
      panelId: 'price-check',
      layout: { ...DEFAULT_PANEL_LAYOUTS['price-check'], anchor: 'right-of-cursor' },
      viewport: viewport1440p,
      cursorAnchor: null,
    });
    expect(noCursorRight.x).toBeGreaterThan(0);

    const customNoCoords = computePanelRect({
      panelId: 'settings',
      layout: { anchor: 'custom', width: 700, height: 500 },
      viewport: viewport1440p,
    });
    expect(customNoCoords.x).toBeGreaterThan(0);
  });
});
