import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Shield, Sparkles, X } from 'lucide-react';
import { POB_PLUGIN, selectPluginConfig } from '@poetoolkit/core';
import { useToolkitStore } from '../../store/useToolkitStore.js';
import { cn, getRarityStyles } from '../../lib/utils.js';
import {
  deltaToneClass,
  formatSignedDelta,
  formatSignedPct,
  toItemRarity,
} from './pob-format.js';

/**
 * Translucent HUD Upgrade Delta Card triggered automatically whenever the player copies an
 * equippable PoE 2 item (`Ctrl+C` / `Ctrl+Alt+C`) while an active PoB build is loaded.
 *
 * Follows `TownVendorPresetBar`'s exact global `mousemove` + 80 ms OS cursor watchdog +
 * 450 ms post-click cooldown contract so game input is never blocked.
 */
export function ItemUpgradeDeltaCard() {
  const {
    plugins,
    pobItemDelta,
    dismissPobItemDelta,
    pobEquipItem,
    showToast,
  } = useToolkitStore();

  const [selectedSlot, setSelectedSlot] = useState<string>('');
  const [hovered, setHovered] = useState(false);
  const [equipping, setEquipping] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const capturingMouseRef = useRef(false);
  const postClickCooldownUntilRef = useRef(0);

  const cfg = selectPluginConfig(plugins, POB_PLUGIN);

  useEffect(() => {
    if (pobItemDelta) {
      setSelectedSlot(pobItemDelta.bestSlot);
    }
  }, [pobItemDelta]);

  // Auto-hide countdown paused while hovered
  useEffect(() => {
    if (!pobItemDelta || cfg.deltaCardAutoHideSeconds <= 0 || hovered) return;
    const timer = setTimeout(() => {
      dismissPobItemDelta();
    }, cfg.deltaCardAutoHideSeconds * 1000);
    return () => clearTimeout(timer);
  }, [cfg.deltaCardAutoHideSeconds, dismissPobItemDelta, hovered, pobItemDelta]);

  const visible = Boolean(pobItemDelta);

  // Strict TownVendorPresetBar hover-capture contract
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

    const isInside = (clientX: number, clientY: number, pad = 4): boolean => {
      const el = cardRef.current;
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return (
        clientX >= r.left - pad &&
        clientX <= r.right + pad &&
        clientY >= r.top - pad &&
        clientY <= r.bottom + pad
      );
    };

    const setCapturing = (capture: boolean) => {
      setHovered(capture);
      if (useToolkitStore.getState().overlayStatus.mode !== 'hud-passthrough') {
        capturingMouseRef.current = false;
        return;
      }
      if (capturingMouseRef.current === capture) return;
      capturingMouseRef.current = capture;
      if (capture && cardRef.current) {
        const r = cardRef.current.getBoundingClientRect();
        void window.poetoolkit.setOverlayMousePassthrough(false, true, {
          x: Math.round(r.left),
          y: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
        });
      } else {
        void window.poetoolkit.setOverlayMousePassthrough(true, true);
      }
    };

    const onMouseMove = (ev: MouseEvent) => {
      if (Date.now() < postClickCooldownUntilRef.current) {
        if (capturingMouseRef.current) setCapturing(false);
        return;
      }
      setCapturing(isInside(ev.clientX, ev.clientY, 4));
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (!isInside(ev.clientX, ev.clientY, 4)) {
        setCapturing(false);
      }
    };

    const onBlur = () => {
      setCapturing(false);
    };
    const onMouseLeave = () => {
      setCapturing(false);
    };

    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onBlur);
    document.addEventListener('mouseleave', onMouseLeave);
    return () => {
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('mouseleave', onMouseLeave);
      if (
        capturingMouseRef.current &&
        useToolkitStore.getState().overlayStatus.mode === 'hud-passthrough'
      ) {
        capturingMouseRef.current = false;
        void window.poetoolkit.setOverlayMousePassthrough(true, true);
      }
    };
  }, [visible]);

  if (!pobItemDelta) return null;

  const activeComparison =
    pobItemDelta.comparisons.find((c) => c.slot === selectedSlot) ??
    pobItemDelta.comparisons[0];
  if (!activeComparison) return null;

  const { delta } = activeComparison;
  const rarityStyle = getRarityStyles(toItemRarity(pobItemDelta.itemRarity));

  const releasePassthrough = async () => {
    postClickCooldownUntilRef.current = Date.now() + 450;
    capturingMouseRef.current = false;
    await window.poetoolkit.setOverlayMousePassthrough(true, true);
  };

  const handleEquip = async () => {
    setEquipping(true);
    try {
      await releasePassthrough();
      const ok = await pobEquipItem({
        buildId: pobItemDelta.buildId,
        slot: activeComparison.slot,
        rawOrPobItemText: pobItemDelta.pobItemText,
        name: pobItemDelta.itemName,
        baseType: pobItemDelta.itemBaseType,
        rarity: pobItemDelta.itemRarity,
        itemClass: pobItemDelta.itemClass,
      });
      if (ok) {
        dismissPobItemDelta();
      }
    } finally {
      setEquipping(false);
    }
  };

  const resistChips = [
    { label: 'Fire', val: delta.fireResDelta, cls: 'text-orange-300' },
    { label: 'Cold', val: delta.coldResDelta, cls: 'text-sky-300' },
    { label: 'Light', val: delta.lightningResDelta, cls: 'text-yellow-300' },
    { label: 'Chaos', val: delta.chaosResDelta, cls: 'text-fuchsia-300' },
  ].filter((c) => Math.abs(c.val) >= 0.5);

  const attrChips = [
    { label: 'Str', val: delta.strDelta },
    { label: 'Dex', val: delta.dexDelta },
    { label: 'Int', val: delta.intDelta },
  ].filter((c) => Math.abs(c.val) >= 0.5);

  return (
    <div
      ref={cardRef}
      className="pointer-events-auto fixed top-14 right-4 z-40 w-80 rounded-xl border border-amber-500/40 bg-obsidian-950/94 p-3 text-xs shadow-2xl backdrop-blur-md"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-400">
            <Sparkles className="h-3 w-3" />
            PoB Upgrade Delta · {pobItemDelta.buildName}
          </div>
          <div className={cn('mt-0.5 truncate text-xs font-bold', rarityStyle.text)}>
            {pobItemDelta.itemName}
          </div>
          {pobItemDelta.itemBaseType && pobItemDelta.itemBaseType !== pobItemDelta.itemName && (
            <div className="truncate text-[10px] text-zinc-400">{pobItemDelta.itemBaseType}</div>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            void releasePassthrough();
            dismissPobItemDelta();
          }}
          aria-label="Dismiss Upgrade Delta Card"
          className="rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Multi-slot selector (e.g. Ring 1 vs Ring 2) */}
      {pobItemDelta.comparisons.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {pobItemDelta.comparisons.map((comp) => (
            <button
              key={comp.slot}
              type="button"
              onClick={() => setSelectedSlot(comp.slot)}
              className={cn(
                'rounded-md border px-2 py-0.5 text-[10px] font-semibold transition',
                comp.slot === activeComparison.slot
                  ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                  : 'border-zinc-800 bg-obsidian-900 text-zinc-400 hover:text-zinc-200',
              )}
            >
              {comp.slot}
            </button>
          ))}
        </div>
      )}

      {/* Primary DPS / EHP / Spirit Grid */}
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        <div className="rounded-lg border border-zinc-800/90 bg-obsidian-900/90 p-1.5">
          <div className="text-[9px] uppercase text-zinc-500">DPS Delta</div>
          <div className={cn('font-mono text-xs font-bold', deltaToneClass(delta.dpsDelta))}>
            {formatSignedPct(delta.dpsDeltaPct)}
          </div>
          <div className="font-mono text-[9px] text-zinc-400">
            {formatSignedDelta(delta.dpsDelta)}
          </div>
        </div>

        <div className="rounded-lg border border-zinc-800/90 bg-obsidian-900/90 p-1.5">
          <div className="text-[9px] uppercase text-zinc-500">EHP Delta</div>
          <div className={cn('font-mono text-xs font-bold', deltaToneClass(delta.ehpDelta))}>
            {formatSignedPct(delta.ehpDeltaPct)}
          </div>
          <div className="font-mono text-[9px] text-zinc-400">
            {formatSignedDelta(delta.ehpDelta)}
          </div>
        </div>

        <div className="rounded-lg border border-zinc-800/90 bg-obsidian-900/90 p-1.5">
          <div className="text-[9px] uppercase text-zinc-500">Spirit</div>
          <div className={cn('font-mono text-xs font-bold', deltaToneClass(delta.spiritDelta))}>
            {formatSignedDelta(delta.spiritDelta)}
          </div>
          <div className="font-mono text-[9px] text-zinc-400">
            Life {formatSignedDelta(delta.lifeDelta)}
          </div>
        </div>
      </div>

      {/* Secondary Life / ES / Attributes / Resists */}
      {(attrChips.length > 0 || resistChips.length > 0 || Math.abs(delta.energyShieldDelta) >= 0.5) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
          {Math.abs(delta.energyShieldDelta) >= 0.5 && (
            <span className={cn('rounded bg-obsidian-900 px-1.5 py-0.5 font-mono', deltaToneClass(delta.energyShieldDelta))}>
              ES {formatSignedDelta(delta.energyShieldDelta)}
            </span>
          )}
          {attrChips.map((a) => (
            <span
              key={a.label}
              className={cn('rounded bg-obsidian-900 px-1.5 py-0.5 font-mono', deltaToneClass(a.val))}
            >
              {a.label} {formatSignedDelta(a.val)}
            </span>
          ))}
          {resistChips.map((r) => (
            <span
              key={r.label}
              className={cn('rounded bg-obsidian-900 px-1.5 py-0.5 font-mono', r.val > 0 ? r.cls : 'text-red-300')}
            >
              {r.label} {formatSignedDelta(r.val, '%')}
            </span>
          ))}
        </div>
      )}

      {/* Unmet Requirement Warnings */}
      {delta.unmetRequirements.length > 0 && (
        <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-2 py-1 text-[10px] text-red-200">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-red-400" />
          <span>Unmet req: {delta.unmetRequirements.join(', ')}</span>
        </div>
      )}

      {/* Footer: Replacing info + 1-click Equip */}
      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-zinc-800/80 pt-2">
        <div className="min-w-0 truncate text-[10px] text-zinc-400">
          <Shield className="mr-1 inline h-3 w-3 text-zinc-500" />
          {activeComparison.slot}
          {activeComparison.replacedItemName ? ` (vs ${activeComparison.replacedItemName})` : ' (Empty)'}
        </div>
        <button
          type="button"
          disabled={equipping}
          onClick={() => void handleEquip()}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-500/45 bg-emerald-500/18 px-2.5 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/28 disabled:opacity-50"
        >
          <CheckCircle2 className="h-3 w-3" />
          Equip
        </button>
      </div>
    </div>
  );
}
