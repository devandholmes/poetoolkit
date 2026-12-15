export type OverlayAnchorPreset =
  | 'right-of-cursor'
  | 'left-of-cursor'
  | 'left-of-inventory'
  | 'right-of-stash'
  | 'center'
  | 'custom';

export type OverlayPanelId = 'price-check' | 'regex-builder' | 'item-lookup' | 'settings';

export interface PanelLayoutConfig {
  anchor: OverlayAnchorPreset;
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface ComputedPanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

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
  settings: {
    anchor: 'center',
    width: 820,
    height: 620,
  },
};

export const PANEL_SIZE_LIMITS: Record<
  OverlayPanelId,
  { minWidth: number; minHeight: number; maxWidth: number; maxHeight: number }
> = {
  'price-check': { minWidth: 360, minHeight: 380, maxWidth: 920, maxHeight: 1080 },
  'regex-builder': { minWidth: 500, minHeight: 420, maxWidth: 1120, maxHeight: 980 },
  'item-lookup': { minWidth: 460, minHeight: 380, maxWidth: 1040, maxHeight: 940 },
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
