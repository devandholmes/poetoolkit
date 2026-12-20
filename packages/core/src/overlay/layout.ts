/**
 * Floating overlay panel geometry: anchor presets, default and limit tables per panel, and the
 * viewport-clamping layout engine used by `FloatingOverlayCard`.
 *
 * @module
 */
import type { BuiltinPluginId } from '../plugins/types.js';

/**
 * Where a floating overlay card is placed relative to the game.
 *
 * - `right-of-cursor` / `left-of-cursor` — next to the cursor position captured with the hotkey.
 * - `left-of-inventory` — just left of PoE 2's right-side Inventory panel.
 * - `right-of-stash` — just right of the left-side Stash / Vendor panel and its tab list.
 * - `center` — centered in the game viewport.
 * - `custom` — the exact position the user last dragged the card to.
 */
export type OverlayAnchorPreset =
  | 'right-of-cursor'
  | 'left-of-cursor'
  | 'left-of-inventory'
  | 'right-of-stash'
  | 'center'
  | 'custom';

/**
 * ID of a floating overlay panel: one per built-in plugin, plus the host's `settings` panel.
 *
 * Derived from {@link BuiltinPluginId}; {@link DEFAULT_PANEL_LAYOUTS} and
 * {@link PANEL_SIZE_LIMITS} are typed `Record<OverlayPanelId, ...>`, so the compiler demands an
 * entry in both whenever a plugin ID is added.
 */
export type OverlayPanelId = BuiltinPluginId | 'settings';

/** Memorized placement and size of one floating panel. */
export interface PanelLayoutConfig {
  /** Placement strategy. */
  anchor: OverlayAnchorPreset;
  /** Left edge in overlay pixels; only used by the `custom` anchor. */
  x?: number;
  /** Top edge in overlay pixels; only used by the `custom` anchor. */
  y?: number;
  /** Requested width in pixels (clamped by {@link PANEL_SIZE_LIMITS}). */
  width: number;
  /** Requested height in pixels (clamped by {@link PANEL_SIZE_LIMITS}). */
  height: number;
}

/** Size of the overlay viewport (the game window's client area) in pixels. */
export interface ViewportSize {
  /** Width in pixels. */
  width: number;
  /** Height in pixels. */
  height: number;
}

/** Final on-screen rectangle of a panel, produced by {@link computePanelRect}. */
export interface ComputedPanelRect {
  /** Left edge in overlay pixels. */
  x: number;
  /** Top edge in overlay pixels. */
  y: number;
  /** Clamped width in pixels. */
  width: number;
  /** Clamped height in pixels. */
  height: number;
}

/** Anchor presets with the labels and descriptions shown in Settings → Panel Layouts. */
export const OVERLAY_ANCHOR_OPTIONS: Array<{
  id: OverlayAnchorPreset;
  label: string;
  description: string;
}> = [
  { id: 'right-of-cursor', label: 'Right of Cursor', description: 'Follows cursor on the right side' },
  { id: 'left-of-cursor', label: 'Left of Cursor', description: 'Follows cursor on the left side' },
  { id: 'left-of-inventory', label: 'Left of Inventory', description: 'Fixed just left of the right-side Inventory panel' },
  { id: 'right-of-stash', label: 'Right of Stash', description: 'Fixed just right of the left-side Stash / Vendor panel' },
  { id: 'center', label: 'Center Screen', description: 'Centered in the game viewport' },
  { id: 'custom', label: 'Custom (Memorized)', description: 'Remembers your exact dragged position' },
];

/** Layout every panel starts with on a fresh install (and after "Reset layouts"). */
export const DEFAULT_PANEL_LAYOUTS: Record<OverlayPanelId, PanelLayoutConfig> = {
  'price-check': {
    anchor: 'right-of-cursor',
    width: 470,
    height: 620,
  },
  'regex-builder': {
    anchor: 'right-of-stash',
    width: 720,
    height: 600,
  },
  'item-lookup': {
    anchor: 'center',
    width: 680,
    height: 560,
  },
  'community-addons': { anchor: 'center', width: 680, height: 580 },
  pob: {
    anchor: 'center',
    width: 860,
    height: 640,
  },
  settings: {
    anchor: 'center',
    width: 820,
    height: 620,
  },
};

/** Minimum and maximum size of each panel, enforced by {@link computePanelRect}. */
export const PANEL_SIZE_LIMITS: Record<
  OverlayPanelId,
  { minWidth: number; minHeight: number; maxWidth: number; maxHeight: number }
> = {
  'price-check': { minWidth: 360, minHeight: 380, maxWidth: 920, maxHeight: 1080 },
  'regex-builder': { minWidth: 500, minHeight: 420, maxWidth: 1120, maxHeight: 980 },
  'item-lookup': { minWidth: 460, minHeight: 380, maxWidth: 1040, maxHeight: 940 },
  'community-addons': { minWidth: 440, minHeight: 360, maxWidth: 1024, maxHeight: 960 },
  pob: { minWidth: 560, minHeight: 440, maxWidth: 1400, maxHeight: 1040 },
  settings: { minWidth: 560, minHeight: 440, maxWidth: 1120, maxHeight: 980 },
};

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

/**
 * Estimates the pixel width of Path of Exile 2's left (Stash/Vendor) and right (Inventory)
 * side panels, which scale proportionally with viewport height (~60.5% of height on 16:9/21:9).
 */
export function estimatePoE2SidePanelWidth(viewport: ViewportSize): number {
  return Math.round(Math.min(viewport.width * 0.345, viewport.height * 0.605));
}

/**
 * Computes clamped, viewport-safe `{ x, y, width, height }` coordinates for a floating overlay
 * container according to its saved anchor preset, custom dragged position, and cursor anchor.
 *
 * The size is clamped to the panel's {@link PANEL_SIZE_LIMITS} and to the viewport minus
 * `margin` on each side; the position is then clamped so the whole card stays on screen.
 *
 * @param options - Layout inputs.
 * @param options.panelId - Which panel is being placed (selects its size limits).
 * @param options.layout - The panel's memorized layout.
 * @param options.viewport - Current overlay viewport size.
 * @param options.cursorAnchor - Cursor position captured when the hotkey fired, used by the
 *   cursor-relative anchors; `null`/absent falls back to a top-centered position.
 * @param options.margin - Minimum distance from the viewport edges in pixels (default `16`).
 * @returns The rectangle to render the panel at.
 */
export function computePanelRect(options: {
  panelId: OverlayPanelId;
  layout: PanelLayoutConfig;
  viewport: ViewportSize;
  cursorAnchor?: { x: number; y: number } | null;
  margin?: number;
}): ComputedPanelRect {
  const margin = options.margin ?? 16;
  const limits = PANEL_SIZE_LIMITS[options.panelId];
  const vpW = Math.max(400, options.viewport.width);
  const vpH = Math.max(360, options.viewport.height);

  const width = clamp(
    Math.round(options.layout.width),
    Math.min(limits.minWidth, vpW - margin * 2),
    Math.min(limits.maxWidth, vpW - margin * 2),
  );
  const height = clamp(
    Math.round(options.layout.height),
    Math.min(limits.minHeight, vpH - margin * 2),
    Math.min(limits.maxHeight, vpH - margin * 2),
  );

  const sidePanelW = estimatePoE2SidePanelWidth({ width: vpW, height: vpH });
  const centerX = Math.round((vpW - width) / 2);
  const centerY = Math.round((vpH - height) / 2);
  const topAnchoredY = Math.round(Math.min(Math.max(48, vpH * 0.08), vpH - height - margin));

  let rawX = centerX;
  let rawY = centerY;

  switch (options.layout.anchor) {
    case 'right-of-cursor':
      if (options.cursorAnchor) {
        rawX = options.cursorAnchor.x + 28;
        rawY = options.cursorAnchor.y - 44;
      } else {
        rawX = centerX;
        rawY = topAnchoredY;
      }
      break;

    case 'left-of-cursor':
      if (options.cursorAnchor) {
        rawX = options.cursorAnchor.x - width - 28;
        rawY = options.cursorAnchor.y - 44;
      } else {
        rawX = centerX;
        rawY = topAnchoredY;
      }
      break;

    case 'left-of-inventory':
      rawX = vpW - sidePanelW - width - margin;
      rawY = topAnchoredY;
      break;

    case 'right-of-stash':
      // Leave space for both PoE 2's Stash window AND the pinned right-side Stash Tab dropdown + arrows
      rawX = sidePanelW + Math.round(vpH * 0.145) + margin;
      rawY = topAnchoredY;
      break;

    case 'custom':
      rawX = options.layout.x ?? centerX;
      rawY = options.layout.y ?? topAnchoredY;
      break;

    case 'center':
    default:
      rawX = centerX;
      rawY = centerY;
      break;
  }

  return {
    x: clamp(Math.round(rawX), margin, vpW - width - margin),
    y: clamp(Math.round(rawY), margin, vpH - height - margin),
    width,
    height,
  };
}
