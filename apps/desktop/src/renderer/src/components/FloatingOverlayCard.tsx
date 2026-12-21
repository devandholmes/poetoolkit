import { useEffect, useRef, useState, type ReactNode } from 'react';
import { GripHorizontal, Settings, X } from 'lucide-react';
import {
  computePanelRect,
  OVERLAY_ANCHOR_OPTIONS,
  PANEL_SIZE_LIMITS,
  type OverlayAnchorPreset,
  type OverlayPanelId,
} from '@poetoolkit/core';
import { useToolkitStore } from '../store/useToolkitStore.js';

interface FloatingOverlayCardProps {
  panelId: OverlayPanelId;
  title: string;
  children: ReactNode;
}

/**
 * Draggable, resizable, memorized floating container used over Path of Exile 2's
 * transparent interactive overlay backdrop. Supports preset snapping (Right/Left of Cursor,
 * Left of Inventory, Right of Stash, Center) as well as memorized custom drag/resize bounds.
 */
export function FloatingOverlayCard({ panelId, title, children }: FloatingOverlayCardProps) {
  const {
    settings,
    anchorPoint,
    updatePanelLayout,
    setActiveTab,
    dismissOverlayToGame,
  } = useToolkitStore();

  const layout = settings.panelLayouts[panelId];
  const limits = PANEL_SIZE_LIMITS[panelId];

  const [viewport, setViewport] = useState({
    width: window.innerWidth,
    height: window.innerHeight,
  });

  useEffect(() => {
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const computedRect = computePanelRect({
    panelId,
    layout,
    viewport,
    cursorAnchor: anchorPoint,
  });

  const [liveRect, setLiveRect] = useState(computedRect);
  const interactionRef = useRef<
    | {
        mode: 'drag' | 'resize';
        pointerId: number;
        startMouseX: number;
        startMouseY: number;
        startRect: { x: number; y: number; width: number; height: number };
      }
    | null
  >(null);

  // Sync liveRect when settings, anchor preset, cursorAnchor, or viewport changes (unless actively dragging)
  useEffect(() => {
    if (!interactionRef.current) {
      setLiveRect(computedRect);
    }
  }, [computedRect.x, computedRect.y, computedRect.width, computedRect.height]);

  useEffect(() => {
    let finalRect: typeof liveRect | undefined;
    const preview = (rect: typeof liveRect) => {
      finalRect = rect;
      setLiveRect(rect);
    };
    const onPointerMove = (ev: PointerEvent) => {
      const active = interactionRef.current;
      if (!active || active.pointerId !== ev.pointerId) return;

      const dx = ev.clientX - active.startMouseX;
      const dy = ev.clientY - active.startMouseY;
      const margin = 10;

      if (active.mode === 'drag') {
        const nextX = Math.max(
          margin,
          Math.min(window.innerWidth - active.startRect.width - margin, active.startRect.x + dx),
        );
        const nextY = Math.max(
          margin,
          Math.min(window.innerHeight - active.startRect.height - margin, active.startRect.y + dy),
        );
        preview({
          ...active.startRect,
          x: Math.round(nextX),
          y: Math.round(nextY),
        });
      } else {
        const maxW = Math.min(limits.maxWidth, window.innerWidth - active.startRect.x - margin);
        const maxH = Math.min(limits.maxHeight, window.innerHeight - active.startRect.y - margin);
        const nextW = Math.min(maxW, Math.max(limits.minWidth, active.startRect.width + dx));
        const nextH = Math.min(maxH, Math.max(limits.minHeight, active.startRect.height + dy));
        preview({
          ...active.startRect,
          width: Math.round(nextW),
          height: Math.round(nextH),
        });
      }
    };

    const finish = (ev: PointerEvent) => {
      const active = interactionRef.current;
      if (!active || active.pointerId !== ev.pointerId) return;
      interactionRef.current = null;
      const rect = finalRect;
      finalRect = undefined;
      if (ev.type === 'pointercancel') {
        setLiveRect(active.startRect);
      } else if (rect) {
        void updatePanelLayout(panelId, active.mode === 'drag'
          ? { anchor: 'custom', ...rect }
          : { width: rect.width, height: rect.height });
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      interactionRef.current = null;
    };
  }, [limits.maxHeight, limits.maxWidth, limits.minHeight, limits.minWidth, panelId, updatePanelLayout]);

  const startDrag = (ev: React.PointerEvent) => {
    if ((ev.target as HTMLElement).closest('button, select, input')) return;
    if (!ev.isPrimary || ev.button !== 0) return;
    ev.preventDefault();
    interactionRef.current = {
      mode: 'drag',
      pointerId: ev.pointerId,
      startMouseX: ev.clientX,
      startMouseY: ev.clientY,
      startRect: { ...liveRect },
    };
  };

  const startResize = (ev: React.PointerEvent) => {
    if (!ev.isPrimary || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    interactionRef.current = {
      mode: 'resize',
      pointerId: ev.pointerId,
      startMouseX: ev.clientX,
      startMouseY: ev.clientY,
      startRect: { ...liveRect },
    };
  };

  return (
    <div
      role="region"
      aria-label={title}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        left: liveRect.x,
        top: liveRect.y,
        width: liveRect.width,
        height: liveRect.height,
        opacity: settings.overlayOpacity,
      }}
      className="floating-tool flex flex-col overflow-hidden rounded-2xl border border-amber-500/35 bg-obsidian-950/95 shadow-[0_20px_70px_rgba(0,0,0,0.88)] backdrop-blur-xl select-none"
    >
      {/* Draggable Title Bar with Quick Placement Preset Selector */}
      <div
        onPointerDown={startDrag}
        className="panel-handle touch-none flex shrink-0 cursor-grab items-center justify-between gap-2 border-b border-zinc-800/90 bg-obsidian-900/95 px-3 py-1.5 active:cursor-grabbing"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <span className="truncate text-xs font-bold text-amber-300">{title}</span>
          <span className="hidden max-w-32 truncate rounded bg-obsidian-950 px-1.5 py-0.5 text-[10px] text-zinc-400 sm:inline">
            {settings.league}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <select
            aria-label="Overlay anchor position"
            value={layout.anchor}
            onChange={(e) =>
              void updatePanelLayout(panelId, {
                anchor: e.target.value as OverlayAnchorPreset,
              })
            }
            className="rounded border border-zinc-700/80 bg-obsidian-950 px-1.5 py-0.5 text-[10px] text-zinc-300 focus:border-amber-500/50 focus:outline-none"
            title="Snap panel position preset (or drag title bar for custom memorized spot)"
          >
            {OVERLAY_ANCHOR_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          {panelId !== 'settings' && (
            <button
              onClick={() => setActiveTab('settings')}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-amber-300"
              title={`Open Settings (${settings.hotkeys.openSettings})`}
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            onClick={() => void dismissOverlayToGame()}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            title="Dismiss back to PoE 2 (Esc)"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Panel Body */}
      <div className="tool-panel min-h-0 flex-1 overflow-auto p-2.5 select-text">{children}</div>

      {/* Bottom-Right Resize Corner Grip */}
      <div
        role="group"
        tabIndex={0}
        aria-label="Resize panel with arrow keys"
        title="Drag or use arrow keys to resize"
        onKeyDown={(event) => {
          const dx = event.key === 'ArrowRight' ? 16 : event.key === 'ArrowLeft' ? -16 : 0;
          const dy = event.key === 'ArrowDown' ? 16 : event.key === 'ArrowUp' ? -16 : 0;
          if (!dx && !dy) return;
          event.preventDefault();
          const width = Math.min(limits.maxWidth, viewport.width - liveRect.x - 10,
            Math.max(limits.minWidth, liveRect.width + dx));
          const height = Math.min(limits.maxHeight, viewport.height - liveRect.y - 10,
            Math.max(limits.minHeight, liveRect.height + dy));
          void updatePanelLayout(panelId, { width, height });
        }}
        onPointerDown={startResize}
        className="absolute right-0 bottom-0 z-20 flex h-6 w-6 touch-none cursor-nwse-resize items-end justify-end p-0.5 text-zinc-500 hover:text-amber-400"
      >
        <svg width="10" height="10" viewBox="0 0 10 10" className="opacity-70">
          <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </div>
    </div>
  );
}
