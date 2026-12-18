import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, GitBranch, Sparkles, X } from 'lucide-react';
import {
  buildTreeGraphIndex,
  computeNextPassiveNodes,
  POB_PLUGIN,
  selectPluginConfig,
  type PobNextPassiveNodeEntry,
} from '@poetoolkit/core';
import { useToolkitStore } from '../../store/useToolkitStore.js';
import { logUiAction } from '../../lib/debug-log.js';
import { cn } from '../../lib/utils.js';

const CORNER_POSITION_CLASSES = {
  'bottom-left': 'bottom-4 left-4',
  'top-left': 'top-14 left-4',
  'bottom-right': 'bottom-4 right-4',
  'top-right': 'top-14 right-4',
} as const;

/**
 * Compact corner "Next Passive Nodes" HUD widget rendered in `hud-passthrough` mode.
 *
 * - Reacts to `Client.txt` `level-up` events with a "+1 Passive Point" pulse.
 * - Shows the next unallocated passive nodes in progression order with 1-click Copy Name
 *   for PoE 2's native `Ctrl+F` search bar (or optional 0-server-action paste) and 1-click
 *   "Mark Allocated".
 * - Follows `TownVendorPresetBar`'s exact global `mousemove` + 80 ms OS cursor watchdog +
 *   450 ms post-click cooldown contract so game clicks can never be trapped.
 */
export function NextPassiveNodesHud() {
  const {
    plugins,
    pobActiveBuild,
    pobTreeGraph,
    pobTreeLoading,
    pobTreeError,
    pobItemDelta,
    pobLevelUpPulse,
    characterLevel,
    pobLoadTreeGraph,
    pobEditPassiveTree,
    clearPobLevelUpPulse,
    setPobTreeOverlayOpen,
    setActiveTab,
    setOverlayMode,
    showToast,
  } = useToolkitStore();

  const [dismissed, setDismissed] = useState(false);
  const widgetRef = useRef<HTMLDivElement | null>(null);
  const capturingMouseRef = useRef(false);
  const postClickCooldownUntilRef = useRef(0);

  const cfg = selectPluginConfig(plugins, POB_PLUGIN);
  const activeSpec =
    pobActiveBuild?.treeSpecs[pobActiveBuild.activeSpecIndex] ?? pobActiveBuild?.treeSpecs[0];
  const allocatedNodes = activeSpec?.nodes ?? [];
  const plannedNodes = activeSpec?.plannedNodes ?? [];
  const nextSpecNodes =
    pobActiveBuild && pobActiveBuild.treeSpecs.length > pobActiveBuild.activeSpecIndex + 1
      ? pobActiveBuild.treeSpecs[pobActiveBuild.activeSpecIndex + 1]?.nodes
      : undefined;

  const hasPlanData = plannedNodes.length > 0 || (nextSpecNodes?.length ?? 0) > 0;

  // Re-open HUD automatically on level-up even if previously collapsed
  useEffect(() => {
    if (pobLevelUpPulse) {
      setDismissed(false);
    }
  }, [pobLevelUpPulse]);

  // Lazily load passive tree graph once when HUD wants to display planned nodes
  useEffect(() => {
    if (cfg.showNextPassivesHud && hasPlanData && !pobTreeGraph && !pobTreeLoading && !pobTreeError) {
      void pobLoadTreeGraph(activeSpec?.treeVersion);
    }
  }, [
    activeSpec?.treeVersion,
    cfg.showNextPassivesHud,
    hasPlanData,
    pobLoadTreeGraph,
    pobTreeError,
    pobTreeGraph,
    pobTreeLoading,
  ]);

  const graphIndex = useMemo(
    () => (pobTreeGraph ? buildTreeGraphIndex(pobTreeGraph, 420) : null),
    [pobTreeGraph],
  );

  const nextEntries = useMemo(() => {
    if (!graphIndex || !hasPlanData) return [];
    return computeNextPassiveNodes({
      index: graphIndex,
      allocatedNodes,
      plannedNodes,
      targetSpecNodes: nextSpecNodes,
      limit: cfg.nextPassivesCount,
    });
  }, [allocatedNodes, cfg.nextPassivesCount, graphIndex, hasPlanData, nextSpecNodes, plannedNodes]);

  const visible =
    cfg.showNextPassivesHud &&
    !dismissed &&
    Boolean(pobActiveBuild) &&
    (nextEntries.length > 0 || Boolean(pobLevelUpPulse));

  // Strict TownVendorPresetBar hover-capture + 80ms watchdog + outside-click recovery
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
      const el = widgetRef.current;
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
      if (useToolkitStore.getState().overlayStatus.mode !== 'hud-passthrough') {
        capturingMouseRef.current = false;
        return;
      }
      if (capturingMouseRef.current === capture) return;
      capturingMouseRef.current = capture;
      if (capture && widgetRef.current) {
        const r = widgetRef.current.getBoundingClientRect();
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
      if (capturingMouseRef.current) setCapturing(false);
    };
    const onMouseLeave = () => {
      if (capturingMouseRef.current) setCapturing(false);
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

  if (!visible || !pobActiveBuild) return null;

  const releasePassthroughBriefly = async () => {
    postClickCooldownUntilRef.current = Date.now() + 450;
    capturingMouseRef.current = false;
    await window.poetoolkit.setOverlayMousePassthrough(true, true);
  };

  const handleCopyNode = async (entry: PobNextPassiveNodeEntry) => {
    logUiAction('pobHud:copyNode', { nodeId: entry.nodeId, name: entry.name });
    await releasePassthroughBriefly();
    if (cfg.autoPasteNodeSearchToGame) {
      const res = await window.poetoolkit.sendRegexToGame(entry.name);
      showToast(
        res.ok ? `Searched "${entry.name}" in PoE 2!` : res.error || `Copied "${entry.name}"`,
        res.ok ? 'success' : 'warn',
      );
    } else {
      await window.poetoolkit.copyText(entry.name);
      showToast(`Copied "${entry.name}" — press Ctrl+F in PoE 2's passive tree`, 'success');
    }
  };

  const handleMarkAllocated = async (entry: PobNextPassiveNodeEntry) => {
    logUiAction('pobHud:markAllocated', { nodeId: entry.nodeId });
    await releasePassthroughBriefly();
    clearPobLevelUpPulse();
    await pobEditPassiveTree(pobActiveBuild.id, { allocate: [entry.nodeId] });
    showToast(`Marked "${entry.name}" allocated`, 'success');
  };

  const handleOpenTreeOverlay = async () => {
    capturingMouseRef.current = false;
    setActiveTab('pob');
    setPobTreeOverlayOpen(true);
    await setOverlayMode('interactive');
  };

  // Avoid colliding with the top-right ItemUpgradeDeltaCard when both are visible simultaneously.
  const cornerClass =
    cfg.nextPassivesCorner === 'top-right' && pobItemDelta
      ? 'top-[21rem] right-4'
      : (CORNER_POSITION_CLASSES[cfg.nextPassivesCorner] ?? CORNER_POSITION_CLASSES['bottom-left']);

  return (
    <div
      ref={widgetRef}
      className={cn(
        'pointer-events-auto fixed z-30 w-72 rounded-xl border bg-obsidian-950/90 p-2.5 text-[11px] shadow-2xl backdrop-blur-md transition',
        pobLevelUpPulse ? 'border-amber-400/75 ring-1 ring-amber-400/35' : 'border-zinc-700/80',
        cornerClass,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-zinc-800/80 pb-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <GitBranch className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span className="truncate font-bold text-amber-200">Next Passive Nodes</span>
          {(pobLevelUpPulse || characterLevel) && (
            <span
              className={cn(
                'shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold',
                pobLevelUpPulse
                  ? 'animate-pulse bg-amber-500/25 text-amber-200'
                  : 'bg-zinc-800 text-zinc-400',
              )}
            >
              {pobLevelUpPulse
                ? `+1 pt · Lv ${pobLevelUpPulse.level}`
                : `Lv ${characterLevel?.level}`}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handleOpenTreeOverlay()}
            title="Open Translucent Passive Tree Overlay"
            className="rounded border border-zinc-700 bg-obsidian-900 px-1.5 py-0.5 text-[9px] font-semibold text-zinc-300 hover:border-amber-500/50 hover:text-amber-200"
          >
            Tree
          </button>
          <button
            type="button"
            onClick={() => {
              void releasePassthroughBriefly();
              clearPobLevelUpPulse();
              setDismissed(true);
            }}
            aria-label="Hide Next Passive Nodes HUD"
            className="rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      {nextEntries.length === 0 ? (
        <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-zinc-400">
          <span className="inline-flex items-center gap-1">
            <Sparkles className="h-3 w-3 text-amber-400" />
            Level up detected! Shift-click nodes in the tree to queue next passives.
          </span>
        </div>
      ) : (
        <div className="mt-1.5 space-y-1">
          {nextEntries.map((entry) => (
            <div
              key={entry.nodeId}
              className="flex items-center justify-between gap-1.5 rounded-lg border border-zinc-800/80 bg-obsidian-900/85 px-2 py-1"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[9px] font-bold text-sky-400">
                    #{entry.stepIndex}
                  </span>
                  <span
                    className={cn(
                      'h-1.5 w-1.5 shrink-0 rounded-full',
                      entry.reachableNow ? 'bg-emerald-400' : 'bg-zinc-600',
                    )}
                    title={entry.reachableNow ? 'Adjacent — ready to allocate' : 'Follows previous planned node'}
                  />
                  <span
                    className={cn(
                      'truncate font-semibold',
                      entry.kind === 'keystone'
                        ? 'text-purple-200'
                        : entry.kind === 'notable'
                          ? 'text-amber-200'
                          : 'text-zinc-200',
                    )}
                  >
                    {entry.name}
                  </span>
                </div>
                {entry.stats[0] && (
                  <div className="truncate pl-5 text-[9px] text-zinc-400">{entry.stats[0]}</div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleCopyNode(entry)}
                  title="Copy node name for PoE 2 Ctrl+F passive search"
                  className="rounded border border-zinc-700 bg-obsidian-950 p-1 text-zinc-300 hover:border-amber-500/50 hover:text-amber-200"
                >
                  <Copy className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleMarkAllocated(entry)}
                  title="Mark node allocated in active PoB build"
                  className="rounded border border-emerald-500/40 bg-emerald-500/15 p-1 text-emerald-300 hover:bg-emerald-500/25"
                >
                  <Check className="h-3 w-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
