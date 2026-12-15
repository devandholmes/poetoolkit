import { useEffect, useMemo, useRef, useState } from 'react';
import { SlidersHorizontal, Store, X, Zap } from 'lucide-react';
import {
  DEFAULT_STARTER_REGEX_PRESETS,
  isPoE2VendorHubZone,
  REGEX_SEARCH_PLUGIN,
  selectPluginConfig,
  type SavedRegexPreset,
} from '@poetoolkit/core';
import { useToolkitStore } from '../store/useToolkitStore.js';
import { logUiAction } from '../lib/debug-log.js';

/**
 * Sleek, non-intrusive, hover-clickable Quick Vendor & Stash Preset Dock.
 *
 * Automatically appears in `hud-passthrough` mode whenever `Client.txt` detects the player
 * is inside a PoE 2 Town or Hideout (e.g. Clearfell Encampment, Ardura Caravan, Ziggurat
 * Refuge, Hideout) and automatically hides when entering combat zones or maps.
 *
 * Click-through safety:
 * - Uses global `window` `mousemove` + `getBoundingClientRect()` hit testing instead of fragile
 *   `mouseenter`/`mouseleave` events, and passes the bar's rect to Main's OS cursor watchdog so
 *   moving the mouse off the bar ALWAYS restores click-through within <80ms.
 * - Applies a 450ms post-click cooldown after launching a preset so clicks immediately pass
 *   straight back to PoE 2 without re-arming capture while the cursor is still over the bar.
 */
export function TownVendorPresetBar() {
  const {
    settings,
    plugins,
    currentZone,
    stashSnapshot,
    setActiveTab,
    setOverlayMode,
    setActiveStashRegex,
    updateRegexDraft,
    showToast,
  } = useToolkitStore();

  const [dismissedZone, setDismissedZone] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const capturingMouseRef = useRef(false);
  const postClickCooldownUntilRef = useRef(0);

  // Re-arm whenever the player enters a different hub zone
  useEffect(() => {
    if (currentZone && currentZone !== dismissedZone) {
      setDismissedZone(null);
    }
  }, [currentZone, dismissedZone]);

  const inVendorHub = isPoE2VendorHubZone(currentZone);
  const visible =
    selectPluginConfig(plugins, REGEX_SEARCH_PLUGIN).autoShowTownPresetBar &&
    inVendorHub &&
    dismissedZone !== currentZone;

  const quickPresets = useMemo(() => {
    const saved = settings.savedRegexPresets;
    const source: SavedRegexPreset[] =
      saved.length > 0
        ? saved
        : DEFAULT_STARTER_REGEX_PRESETS.map((p, i) => ({
            ...p,
            id: `quick_${i}`,
            createdAtMs: 0,
          }));

    return [...source]
      .sort((a, b) => {
        const aVendor = a.target === 'vendor' || a.target === 'both' ? 1 : 0;
        const bVendor = b.target === 'vendor' || b.target === 'both' ? 1 : 0;
        return Number(b.pinned) - Number(a.pinned) || bVendor - aVendor;
      })
      .slice(0, 5);
  }, [settings.savedRegexPresets]);

  // Global cursor hit-testing + click-outside recovery so click-through can NEVER get stuck!
  useEffect(() => {
    if (!visible) {
      if (
        capturingMouseRef.current &&
        useToolkitStore.getState().overlayStatus.mode === 'hud-passthrough'
      ) {
        capturingMouseRef.current = false;
        void window.poetoolkit.setOverlayMousePassthrough(true, true);
      }
      return;
    }

    const isInsideBar = (clientX: number, clientY: number, pad = 4): boolean => {
      const el = barRef.current;
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      return (
        clientX >= rect.left - pad &&
        clientX <= rect.right + pad &&
        clientY >= rect.top - pad &&
        clientY <= rect.bottom + pad
      );
    };

    const setCapturing = (capture: boolean) => {
      if (useToolkitStore.getState().overlayStatus.mode !== 'hud-passthrough') {
        capturingMouseRef.current = false;
        return;
      }
      if (capturingMouseRef.current === capture) return;
      capturingMouseRef.current = capture;
      if (capture && barRef.current) {
        const r = barRef.current.getBoundingClientRect();
        const rect = {
          x: Math.round(r.left),
          y: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
        };
        logUiAction('vendorBar:hoverCapture', { capture: true, rect }, 'debug');
        void window.poetoolkit.setOverlayMousePassthrough(false, true, rect);
      } else {
        logUiAction('vendorBar:hoverCapture', { capture: false }, 'debug');
        void window.poetoolkit.setOverlayMousePassthrough(true, true);
      }
    };

    const onMouseMove = (ev: MouseEvent) => {
      if (Date.now() < postClickCooldownUntilRef.current) {
        if (capturingMouseRef.current) setCapturing(false);
        return;
      }
      const inside = isInsideBar(ev.clientX, ev.clientY, 4);
      setCapturing(inside);
    };

    const onPointerDown = (ev: PointerEvent) => {
      // Safety net: if a click ever lands outside the bar while capture was active, drop capture instantly
      if (!isInsideBar(ev.clientX, ev.clientY, 4)) {
        logUiAction('vendorBar:pointerOutsideRecovery', { x: ev.clientX, y: ev.clientY }, 'warn');
        setCapturing(false);
      }
    };

    const onWindowBlur = () => {
      if (capturingMouseRef.current) {
        setCapturing(false);
      }
    };

    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', onWindowBlur);
      if (
        capturingMouseRef.current &&
        useToolkitStore.getState().overlayStatus.mode === 'hud-passthrough'
      ) {
        capturingMouseRef.current = false;
        void window.poetoolkit.setOverlayMousePassthrough(true, true);
      }
    };
  }, [visible]);

  if (!visible) return null;

  const handleApplyAndSend = async (preset: SavedRegexPreset) => {
    logUiAction('vendorBar:presetClick', {
      presetId: preset.id,
      name: preset.name,
      target: preset.target,
      regex: preset.regex,
      zone: currentZone,
    });
    // Lock passthrough immediately so mouse clicks go straight back to PoE 2
    postClickCooldownUntilRef.current = Date.now() + 450;
    capturingMouseRef.current = false;
    await window.poetoolkit.setOverlayMousePassthrough(true, true);

    updateRegexDraft({
      target: preset.target === 'stash' ? 'stash' : 'vendor',
      category: preset.category,
      baseItems: preset.baseItems ?? [],
      selectedStats: preset.selectedStats ?? [],
      customIncludes: preset.customIncludes,
      customExcludes: preset.customExcludes,
      includeMode: preset.includeMode,
      manualRegex: preset.regex,
    });
    if (stashSnapshot && stashSnapshot.items.length > 0 && preset.target !== 'vendor') {
      setActiveStashRegex(preset.regex);
    }

    const res = await window.poetoolkit.sendRegexToGame(preset.regex);
    showToast(
      res.ok ? `Highlighted "${preset.name}" in PoE 2!` : res.error || 'Failed to highlight',
      res.ok ? 'success' : 'warn',
    );
  };

  const handleOpenFullRegex = async () => {
    logUiAction('vendorBar:openEditor', { zone: currentZone });
    capturingMouseRef.current = false;
    updateRegexDraft({ target: 'vendor', category: 'vendor-stash' });
    setActiveTab('regex-builder');
    await setOverlayMode('interactive');
  };

  return (
    <div
      ref={barRef}
      className="pointer-events-auto mt-1.5 inline-flex max-w-[92vw] flex-wrap items-center gap-1 rounded-full border border-emerald-500/35 bg-obsidian-950/88 px-2.5 py-1 text-[10px] shadow-xl backdrop-blur-md"
    >
      <span className="inline-flex items-center gap-1 pr-1 font-bold text-emerald-300">
        <Store className="h-3 w-3" />
        Vendor / Stash
      </span>

      {quickPresets.map((preset) => (
        <button
          key={preset.id}
          onClick={() => void handleApplyAndSend(preset)}
          className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 font-semibold text-amber-100 transition hover:border-amber-400 hover:bg-amber-500/25"
        >
          <Zap className="h-2.5 w-2.5 text-amber-400" />
          <span className="max-w-[140px] truncate">{preset.name.replace(/^Vendor:\s*/i, '')}</span>
        </button>
      ))}

      <button
        onClick={() => void handleOpenFullRegex()}
        className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-obsidian-900 px-2 py-0.5 text-zinc-300 hover:border-amber-500/45 hover:text-amber-200"
      >
        <SlidersHorizontal className="h-2.5 w-2.5" />
        Edit
      </button>

      <button
        onClick={() => {
          logUiAction('vendorBar:dismissForZone', { zone: currentZone });
          postClickCooldownUntilRef.current = Date.now() + 450;
          capturingMouseRef.current = false;
          void window.poetoolkit.setOverlayMousePassthrough(true, true);
          setDismissedZone(currentZone ?? '__dismissed__');
        }}
        aria-label="Hide bar in this hub"
        className="rounded-full p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}
