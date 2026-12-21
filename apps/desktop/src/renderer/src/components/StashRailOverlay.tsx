import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Globe,
  Loader2,
  Lock,
  Move,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  buildTabRowMapFromPublicSlots,
  DEFAULT_STASH_RAIL_CALIBRATION,
  evaluateRegexAgainstStash,
  mergePublicTabOrder,
  REGEX_SEARCH_PLUGIN,
  selectPluginConfig,
  type StashRailCalibration,
} from '@poetoolkit/core';
import { useToolkitStore } from '../store/useToolkitStore.js';
import { cn } from '../lib/utils.js';

/**
 * Click-through overlay rendered directly over PoE 2's pinned right-side Stash Tab list.
 *
 * Behavior:
 * - Accounts for BOTH non-public and public tabs via `publicRowIndices` + `publicTabOrder`
 *   (and optional full `tabOrder` / `tabRowMap`), never assuming public tabs start at Row 1.
 * - If matching items exist in mapped tabs: renders a glowing outline + pulsing
 *   arrow badge (`◀ N`) right beside each matching tab's exact row.
 * - If a matching public tab hasn't been mapped to a Public row yet: shows a compact
 *   note below the rail instead of pointing at the wrong row.
 * - If 0 items match (or search is empty): renders `null` (displays nothing on screen).
 */
export function StashRailIndicators() {
  const { settings, plugins, stashSnapshot, activeStashRegex, stashRailScrollOffset } =
    useToolkitStore();
  const showArrows = selectPluginConfig(plugins, REGEX_SEARCH_PLUGIN).showStashOverlayArrows;
  const rail = settings.stashSearch.rail;

  const evaluation = useMemo(() => {
    if (!showArrows || !stashSnapshot || !activeStashRegex.trim()) {
      return null;
    }
    return evaluateRegexAgainstStash(
      activeStashRegex,
      stashSnapshot.items,
      settings.stashSearch.tabOrder,
      {
        scrollOffset: stashRailScrollOffset,
        maxVisibleRows: rail.maxVisibleRows,
        tabRowMap: settings.stashSearch.tabRowMap,
        publicRowIndices: settings.stashSearch.publicRowIndices,
        publicTabOrder: settings.stashSearch.publicTabOrder,
      },
    );
  }, [
    showArrows,
    settings.stashSearch.tabOrder,
    settings.stashSearch.tabRowMap,
    settings.stashSearch.publicRowIndices,
    settings.stashSearch.publicTabOrder,
    stashSnapshot,
    activeStashRegex,
    stashRailScrollOffset,
    rail.maxVisibleRows,
  ]);

  // Crucial UX rule: if nothing matches, display NOTHING at all.
  if (!evaluation || evaluation.totalMatches === 0) {
    return null;
  }

  const visibleMatches = evaluation.matchingTabs.filter((m) => m.visibleRowIndex !== null);
  const offscreenMatches = evaluation.matchingTabs.filter((m) => m.visibleRowIndex === null);
  const unmappedMatches = evaluation.unmappedMatchingTabs;

  const isRightArrow = rail.arrowSide === 'right';
  const bottomPct = Math.min(92, (rail.yPct + rail.maxVisibleRows * rail.rowHeightPct) * 100);

  return (
    <div className="pointer-events-none fixed inset-0 z-30 overflow-hidden">
      {visibleMatches.map((match) => {
        const rowIdx = match.visibleRowIndex!;
        const topPct = (rail.yPct + rowIdx * rail.rowHeightPct) * 100;
        const heightPct = rail.rowHeightPct * 100;
        const leftPct = rail.xPct * 100;
        const widthPct = rail.widthPct * 100;

        return (
          <motion.div
            key={`${match.tabName}-${rowIdx}`}
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            style={{
              left: `${leftPct}%`,
              top: `${topPct}%`,
              width: `${widthPct}%`,
              height: `${heightPct}%`,
            }}
            className="absolute rounded-[3px] border-2 border-amber-400 bg-amber-400/12 shadow-[0_0_14px_rgba(251,191,36,0.55)]"
          >
            {/* Glowing Arrow + Match Count Pill positioned immediately outside the tab row */}
            <motion.div
              animate={{ x: isRightArrow ? [0, -4, 0] : [0, 4, 0] }}
              transition={{ duration: 1.25, repeat: Infinity, ease: 'easeInOut' }}
              className={cn(
                'absolute top-1/2 flex -translate-y-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-amber-300/90 bg-obsidian-950/92 px-2 py-0.5 text-[11px] font-bold text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.45)]',
                isRightArrow ? 'left-[calc(100%+6px)]' : 'right-[calc(100%+6px)]',
              )}
            >
              {isRightArrow ? (
                <>
                  <ArrowLeft className="h-3.5 w-3.5 text-amber-400" />
                  <span>{match.matchCount}</span>
                </>
              ) : (
                <>
                  <span>{match.matchCount}</span>
                  <ArrowRight className="h-3.5 w-3.5 text-amber-400" />
                </>
              )}
            </motion.div>
          </motion.div>
        );
      })}

      {/* Off-screen or unplaced matching tabs indicator tucked cleanly under the stash rail */}
      {(offscreenMatches.length > 0 || unmappedMatches.length > 0) && (
        <div
          style={{
            left: `${rail.xPct * 100}%`,
            top: `${bottomPct + 0.8}%`,
          }}
          className="absolute flex max-w-[300px] flex-wrap items-center gap-1 rounded-lg border border-amber-400/70 bg-obsidian-950/92 px-2.5 py-1.5 text-[10px] text-amber-200 shadow-lg"
        >
          {offscreenMatches.length > 0 && (
            <>
              <span className="font-bold text-amber-300">Scrolled tabs:</span>
              {offscreenMatches.slice(0, 4).map((m) => (
                <span
                  key={`off_${m.tabName}`}
                  className="rounded bg-amber-500/20 px-1.5 py-0.5 font-semibold text-amber-100"
                >
                  {m.tabName} (R{m.tabIndex + 1} · {m.matchCount})
                </span>
              ))}
            </>
          )}
          {unmappedMatches.length > 0 && (
            <>
              <span className="font-bold text-sky-300">Mark Public row in Align Rail:</span>
              {unmappedMatches.slice(0, 4).map((m) => (
                <span
                  key={`unm_${m.tabName}`}
                  className="rounded bg-sky-500/20 px-1.5 py-0.5 font-semibold text-sky-100"
                >
                  {m.tabName} ({m.matchCount})
                </span>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Interactive visual alignment & Public/Non-Public row selector over live PoE 2.
 *
 * Workflow:
 * 1. Drag the top handle & resize corner so grid lines align over your right-side Stash dropdown.
 * 2. Click (or click-and-drag across rows) to mark which rows are **Public** vs **Non-Public**.
 * 3. Order your Public tabs top-to-bottom (`↑` / `↓`) — they automatically pair 1-to-1 with
 *    the rows marked **Public** in order of placement!
 */
export function StashRailCalibrator() {
  const {
    settings,
    stashSnapshot,
    stashSyncing,
    stashRailScrollOffset,
    syncPublicStash,
    updateStashSearchConfig,
    setStashCalibrating,
    showToast,
  } = useToolkitStore();

  const [draft, setDraft] = useState<StashRailCalibration>(() => ({
    ...settings.stashSearch.rail,
  }));

  // Initial Public rows (seed from publicRowIndices or fall back to any previously saved tabRowMap values)
  const [draftPublicRows, setDraftPublicRows] = useState<number[]>(() => {
    if (settings.stashSearch.publicRowIndices.length > 0) {
      return [...settings.stashSearch.publicRowIndices].sort((a, b) => a - b);
    }
    const fromLegacyMap = Object.values(settings.stashSearch.tabRowMap).filter(
      (n) => Number.isInteger(n) && n >= 0,
    );
    return Array.from(new Set(fromLegacyMap)).sort((a, b) => a - b);
  });

  // Public tab names in top-to-bottom order of placement
  const [draftPublicTabs, setDraftPublicTabs] = useState<string[]>(() =>
    mergePublicTabOrder(settings.stashSearch.publicTabOrder, stashSnapshot?.tabs ?? []),
  );
  const [newPublicTabName, setNewPublicTabName] = useState('');

  // Keep draftPublicTabs updated when user clicks "Sync Now" inside Align Rail
  useEffect(() => {
    if (stashSnapshot?.tabs?.length) {
      setDraftPublicTabs((prev) => mergePublicTabOrder(prev, stashSnapshot.tabs));
    }
  }, [stashSnapshot?.tabs]);

  // Drag/resize interaction ref for box geometry + swipe-painting Public/Non-Public rows
  const interactionRef = useRef<{
    mode: 'drag' | 'resize' | 'paint';
    startX: number;
    startY: number;
    orig: StashRailCalibration;
    paintValue?: boolean;
  } | null>(null);

  const publicRowSet = useMemo(() => new Set(draftPublicRows), [draftPublicRows]);

  // 1-to-1 live zip: sorted Public rows <-> ordered Public tabs
  const rowToPublicTab = useMemo(() => {
    const sortedRows = [...draftPublicRows].sort((a, b) => a - b);
    const map = new Map<number, { name: string | null; slotNumber: number }>();
    sortedRows.forEach((rowIdx, slotIdx) => {
      map.set(rowIdx, {
        name: draftPublicTabs[slotIdx] ?? null,
        slotNumber: slotIdx + 1,
      });
    });
    return map;
  }, [draftPublicRows, draftPublicTabs]);

  const setRowPublicState = (absRow: number, makePublic: boolean) => {
    setDraftPublicRows((prev) => {
      const has = prev.includes(absRow);
      if (makePublic && !has) {
        return [...prev, absRow].sort((a, b) => a - b);
      }
      if (!makePublic && has) {
        return prev.filter((r) => r !== absRow);
      }
      return prev;
    });
  };

  const startDrag = (ev: React.PointerEvent) => {
    ev.stopPropagation();
    ev.currentTarget.setPointerCapture(ev.pointerId);
    interactionRef.current = {
      mode: 'drag',
      startX: ev.clientX,
      startY: ev.clientY,
      orig: { ...draft },
    };
  };

  const startResize = (ev: React.PointerEvent) => {
    ev.stopPropagation();
    ev.currentTarget.setPointerCapture(ev.pointerId);
    interactionRef.current = {
      mode: 'resize',
      startX: ev.clientX,
      startY: ev.clientY,
      orig: { ...draft },
    };
  };

  const startPaintRow = (ev: React.PointerEvent, absRow: number) => {
    ev.stopPropagation();
    const makePublic = !publicRowSet.has(absRow);
    setRowPublicState(absRow, makePublic);
    interactionRef.current = {
      mode: 'paint',
      startX: ev.clientX,
      startY: ev.clientY,
      orig: { ...draft },
      paintValue: makePublic,
    };
  };

  const onRowPointerEnter = (absRow: number) => {
    const state = interactionRef.current;
    if (state?.mode === 'paint' && typeof state.paintValue === 'boolean') {
      setRowPublicState(absRow, state.paintValue);
    }
  };

  const onPointerMove = (ev: React.PointerEvent) => {
    const state = interactionRef.current;
    if (!state || state.mode === 'paint') return;
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    const dxPct = (ev.clientX - state.startX) / vw;
    const dyPct = (ev.clientY - state.startY) / vh;

    if (state.mode === 'drag') {
      setDraft({
        ...state.orig,
        xPct: Math.max(0.01, Math.min(0.92 - state.orig.widthPct, state.orig.xPct + dxPct)),
        yPct: Math.max(0.01, Math.min(0.85, state.orig.yPct + dyPct)),
      });
    } else if (state.mode === 'resize') {
      const nextWidth = Math.max(0.04, Math.min(0.28, state.orig.widthPct + dxPct));
      const totalOrigH = state.orig.rowHeightPct * state.orig.maxVisibleRows;
      const nextTotalH = Math.max(0.15, Math.min(0.88, totalOrigH + dyPct));
      const nextRowH = Math.max(0.012, Math.min(0.065, nextTotalH / state.orig.maxVisibleRows));
      setDraft({
        ...state.orig,
        widthPct: Number(nextWidth.toFixed(4)),
        rowHeightPct: Number(nextRowH.toFixed(4)),
      });
    }
  };

  const onPointerUp = () => {
    interactionRef.current = null;
  };

  const movePublicTab = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draftPublicTabs.length) return;
    setDraftPublicTabs((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const removePublicTab = (index: number) => {
    setDraftPublicTabs((prev) => prev.filter((_, i) => i !== index));
  };

  const addPublicTab = () => {
    const clean = newPublicTabName.trim();
    if (!clean) return;
    if (!draftPublicTabs.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setDraftPublicTabs((prev) => [...prev, clean]);
    }
    setNewPublicTabName('');
  };

  const handleSave = async () => {
    const sortedRows = [...draftPublicRows].sort((a, b) => a - b);
    const computedMap = buildTabRowMapFromPublicSlots(sortedRows, draftPublicTabs);

    // Clear stale auto-merged public-only tabOrder if present so slots are the single source of truth
    const publicSet = new Set(draftPublicTabs.map((t) => t.toLowerCase()));
    const oldOrderWasPublicOnly =
      settings.stashSearch.tabOrder.length > 0 &&
      publicSet.size > 0 &&
      settings.stashSearch.tabOrder.every((t) => publicSet.has(t.toLowerCase()));

    await updateStashSearchConfig({
      rail: draft,
      publicRowIndices: sortedRows,
      publicTabOrder: draftPublicTabs,
      tabRowMap: computedMap,
      ...(oldOrderWasPublicOnly ? { tabOrder: [] } : {}),
    });
    setStashCalibrating(false);
    showToast(
      `Saved ${sortedRows.length} Public row(s) mapped in placement order!`,
      'success',
    );
  };

  const totalHeightPct = Math.min(92, draft.rowHeightPct * draft.maxVisibleRows * 100);
  const isRightArrow = draft.arrowSide === 'right';
  const sortedPublicRows = useMemo(
    () => [...draftPublicRows].sort((a, b) => a - b),
    [draftPublicRows],
  );

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      className="fixed inset-0 z-50 bg-black/20"
    >
      {/* Draggable / Resizable Public vs Non-Public Grid Box */}
      <div
        style={{
          left: `${draft.xPct * 100}%`,
          top: `${draft.yPct * 100}%`,
          width: `${draft.widthPct * 100}%`,
          height: `${totalHeightPct}%`,
        }}
        className="absolute select-none rounded-md border-2 border-amber-400 bg-obsidian-950/15 shadow-[0_0_24px_rgba(251,191,36,0.35)]"
      >
        {/* Drag Handle Header floating above row 0 */}
        <div
          onPointerDown={startDrag}
          className="absolute -top-7 left-0 flex cursor-grab items-center gap-1 whitespace-nowrap rounded-t-md border border-b-0 border-amber-400 bg-amber-500 px-2 py-1 text-[10px] font-bold text-obsidian-950 active:cursor-grabbing"
        >
          <Move className="h-3 w-3" />
          Drag Grid onto Stash Menu
        </div>

        {/* Click or Drag-to-Toggle Public vs Non-Public Rows */}
        <div className="flex h-full flex-col overflow-hidden">
          {Array.from({ length: draft.maxVisibleRows }).map((_, idx) => {
            const absRow = idx + stashRailScrollOffset;
            const slot = rowToPublicTab.get(absRow);
            const isPublic = Boolean(slot);

            return (
              <div
                key={idx}
                onPointerDown={(e) => startPaintRow(e, absRow)}
                onPointerEnter={() => onRowPointerEnter(absRow)}
                title={
                  isPublic
                    ? `Row ${absRow + 1}: Public (${slot?.name ?? `Public #${slot?.slotNumber}`}) — click to mark Non-Public`
                    : `Row ${absRow + 1}: Non-Public — click or drag to mark Public`
                }
                className={cn(
                  'box-border relative flex min-h-0 flex-1 cursor-pointer items-center justify-between border-b px-1.5 text-[10px] leading-none transition',
                  isPublic
                    ? 'border-emerald-400/60 bg-emerald-500/28 font-bold text-emerald-100 hover:bg-emerald-500/38'
                    : 'border-amber-400/25 bg-obsidian-950/20 text-zinc-300/70 hover:bg-amber-400/15',
                )}
              >
                <span className="inline-flex items-center gap-1 font-mono text-[9px]">
                  {isPublic ? (
                    <Globe className="h-2.5 w-2.5 text-emerald-300" />
                  ) : (
                    <Lock className="h-2.5 w-2.5 text-zinc-500" />
                  )}
                  <span className={isPublic ? 'text-emerald-200' : 'text-zinc-400'}>
                    #{absRow + 1}
                  </span>
                </span>

                <span className="truncate pl-1 drop-shadow">
                  {isPublic ? (
                    slot?.name ?? `Public #${slot?.slotNumber}`
                  ) : (
                    <span className="text-[9px] text-zinc-400/75">Non-Public</span>
                  )}
                </span>

                {isPublic && (
                  <span
                    className={cn(
                      'pointer-events-none absolute top-1/2 flex -translate-y-1/2 items-center gap-0.5 whitespace-nowrap rounded-full border border-emerald-300 bg-obsidian-950/95 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200 shadow-md',
                      isRightArrow ? 'left-[calc(100%+6px)]' : 'right-[calc(100%+6px)]',
                    )}
                  >
                    {isRightArrow ? (
                      <>
                        <ArrowLeft className="h-3 w-3 text-emerald-400" />
                        {slot?.name ?? `Public #${slot?.slotNumber}`}
                      </>
                    ) : (
                      <>
                        {slot?.name ?? `Public #${slot?.slotNumber}`}
                        <ArrowRight className="h-3 w-3 text-emerald-400" />
                      </>
                    )}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* Bottom-Right Resize Handle (adjusts column width & row height) */}
        <div
          onPointerDown={startResize}
          title="Drag to match stash column width & row height"
          className="absolute -right-2 -bottom-2 flex h-5 w-5 cursor-nwse-resize items-center justify-center rounded-full border-2 border-obsidian-950 bg-amber-400 text-[9px] font-black text-obsidian-950 shadow-lg"
        >
          ⤢
        </div>
      </div>

      {/* Floating Public / Non-Public Selector & Ordered Public Tabs Card */}
      <div
        style={{
          left: `${Math.min(62, (draft.xPct + draft.widthPct) * 100 + 8)}%`,
          top: `${Math.max(5, draft.yPct * 100)}%`,
        }}
        className="absolute w-[340px] rounded-xl border border-amber-500/50 bg-obsidian-950/96 p-3.5 text-xs shadow-2xl backdrop-blur-md"
      >
        <h3 className="font-bold text-amber-300">Public vs Non-Public Stash Rows</h3>
        <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
          1. Align the box over your right-side Stash menu.
          <br />
          2. <strong className="text-emerald-300">Click or drag rows</strong> to toggle{' '}
          <strong className="text-emerald-200">Public</strong> vs{' '}
          <strong className="text-zinc-300">Non-Public</strong>. Your Public tabs map top-to-bottom onto the marked Public rows!
        </p>

        {/* Ordered Public Tabs List */}
        <div className="mt-2.5 rounded-lg border border-zinc-800 bg-obsidian-900/90 p-2">
          <div className="mb-1.5 flex items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            <span>Public Tabs (Placement Order)</span>
            <div className="flex items-center gap-1.5">
              {settings.stashSearch.accountName && (
                <button
                  disabled={stashSyncing}
                  onClick={() => void syncPublicStash()}
                  className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/12 px-1.5 py-0.5 text-[9px] font-semibold normal-case text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
                >
                  {stashSyncing ? (
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-2.5 w-2.5" />
                  )}
                  Sync
                </button>
              )}
              <span className="text-emerald-300">
                {sortedPublicRows.length} row{sortedPublicRows.length === 1 ? '' : 's'}
              </span>
            </div>
          </div>

          <div className="max-h-40 space-y-1 overflow-y-auto pr-0.5">
            {draftPublicTabs.length === 0 ? (
              <div className="rounded border border-dashed border-zinc-700 p-2 text-center text-[10px] text-zinc-500">
                Sync Public Tabs or add your Public tab names below in top-to-bottom order.
              </div>
            ) : (
              draftPublicTabs.map((tabName, idx) => {
                const assignedRow = sortedPublicRows[idx];
                return (
                  <div
                    key={tabName}
                    className="flex items-center justify-between gap-1.5 rounded-md border border-zinc-800 bg-obsidian-950/80 px-2 py-1"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="font-mono text-[10px] text-zinc-500">{idx + 1}.</span>
                      <span className="truncate text-[11px] font-semibold text-amber-200">
                        {tabName}
                      </span>
                      {assignedRow !== undefined ? (
                        <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-emerald-300">
                          Row #{assignedRow + 1}
                        </span>
                      ) : (
                        <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] text-zinc-400">
                          mark a row
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        disabled={idx === 0}
                        onClick={() => movePublicTab(idx, -1)}
                        title="Move up"
                        className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-30"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        disabled={idx === draftPublicTabs.length - 1}
                        onClick={() => movePublicTab(idx, 1)}
                        title="Move down"
                        className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-30"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => removePublicTab(idx)}
                        title="Remove from Public list"
                        className="rounded p-0.5 text-zinc-500 hover:bg-red-500/15 hover:text-red-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Add an empty or additional Public tab name so placement order stays exact */}
          <div className="mt-1.5 flex gap-1">
            <input
              aria-label="New public tab name"
              type="text"
              value={newPublicTabName}
              onChange={(e) => setNewPublicTabName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addPublicTab();
              }}
              placeholder="Add public tab name (if empty)..."
              className="min-w-0 flex-1 rounded border border-zinc-700 bg-obsidian-950 px-2 py-0.5 text-[11px] text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500/50 focus:outline-none"
            />
            <button
              onClick={addPublicTab}
              disabled={!newPublicTabName.trim()}
              className="inline-flex items-center gap-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
            >
              <Plus className="h-3 w-3" />
              Add
            </button>
          </div>
        </div>

        <div className="mt-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-300">Visible Tab Rows</span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() =>
                  setDraft((d) => ({ ...d, maxVisibleRows: Math.max(6, d.maxVisibleRows - 1) }))
                }
                className="rounded border border-zinc-700 bg-obsidian-900 px-2 py-0.5 text-xs text-zinc-200 hover:border-amber-500/50"
              >
                −
              </button>
              <span className="w-6 text-center font-mono text-amber-200">
                {draft.maxVisibleRows}
              </span>
              <button
                onClick={() =>
                  setDraft((d) => ({ ...d, maxVisibleRows: Math.min(45, d.maxVisibleRows + 1) }))
                }
                className="rounded border border-zinc-700 bg-obsidian-900 px-2 py-0.5 text-xs text-zinc-200 hover:border-amber-500/50"
              >
                +
              </button>
            </div>
          </div>

          {/* Fine-tune Row Height & Nudge Position for exact 1-pixel alignment across all 28 rows */}
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-300">Fine-Tune Row Height</span>
            <div className="flex items-center gap-1">
              <button
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    rowHeightPct: Number(Math.max(0.012, d.rowHeightPct - 0.0003).toFixed(4)),
                  }))
                }
                className="rounded border border-zinc-700 bg-obsidian-900 px-2 py-0.5 text-xs text-zinc-200 hover:border-amber-500/50"
                title="Shrink each row slightly"
              >
                −
              </button>
              <span className="w-12 text-center font-mono text-[10px] text-amber-200">
                {(draft.rowHeightPct * 100).toFixed(2)}%
              </span>
              <button
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    rowHeightPct: Number(Math.min(0.06, d.rowHeightPct + 0.0003).toFixed(4)),
                  }))
                }
                className="rounded border border-zinc-700 bg-obsidian-900 px-2 py-0.5 text-xs text-zinc-200 hover:border-amber-500/50"
                title="Expand each row slightly"
              >
                +
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-300">Nudge Box (X / Y)</span>
            <div className="flex items-center gap-1">
              <button
                onClick={() =>
                  setDraft((d) => ({ ...d, xPct: Number(Math.max(0.01, d.xPct - 0.002).toFixed(4)) }))
                }
                className="rounded border border-zinc-700 bg-obsidian-900 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:border-amber-500/50"
                title="Nudge left"
              >
                ◀
              </button>
              <button
                onClick={() =>
                  setDraft((d) => ({ ...d, xPct: Number(Math.min(0.9, d.xPct + 0.002).toFixed(4)) }))
                }
                className="rounded border border-zinc-700 bg-obsidian-900 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:border-amber-500/50"
                title="Nudge right"
              >
                ▶
              </button>
              <button
                onClick={() =>
                  setDraft((d) => ({ ...d, yPct: Number(Math.max(0.01, d.yPct - 0.0015).toFixed(4)) }))
                }
                className="rounded border border-zinc-700 bg-obsidian-900 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:border-amber-500/50"
                title="Nudge up"
              >
                ▲
              </button>
              <button
                onClick={() =>
                  setDraft((d) => ({ ...d, yPct: Number(Math.min(0.85, d.yPct + 0.0015).toFixed(4)) }))
                }
                className="rounded border border-zinc-700 bg-obsidian-900 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:border-amber-500/50"
                title="Nudge down"
              >
                ▼
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-[11px] text-zinc-300">Arrow Indicator Side</span>
            <button
              onClick={() =>
                setDraft((d) => ({ ...d, arrowSide: d.arrowSide === 'right' ? 'left' : 'right' }))
              }
              className="rounded-lg border border-zinc-700 bg-obsidian-900 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:border-amber-500/50"
            >
              {draft.arrowSide === 'right' ? 'Right Edge (◀ N)' : 'Left Edge (N ▶)'}
            </button>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between gap-1.5 border-t border-zinc-800 pt-2.5">
          <div className="flex items-center gap-1">
            <button
              onClick={() => setDraft({ ...DEFAULT_STASH_RAIL_CALIBRATION })}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-obsidian-900 px-2 py-1 text-[10px] text-zinc-400 hover:text-zinc-200"
              title="Snap box to default 28-row PoE 2 Stash proportions"
            >
              <RotateCcw className="h-3 w-3" />
              28-Row Fit
            </button>
            <button
              onClick={() => setDraftPublicRows([])}
              className="rounded-lg border border-zinc-700 bg-obsidian-900 px-2 py-1 text-[10px] text-zinc-400 hover:text-red-300"
              title="Mark all rows Non-Public"
            >
              Clear Rows
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setStashCalibrating(false)}
              className="rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-obsidian-950 hover:bg-emerald-400"
            >
              <Check className="h-3.5 w-3.5" />
              Save Alignment
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
