import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  GitCompare,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  buildPobMigrationPlan,
  type PobBuildDocument,
  type PobCalculationSummary,
  type PobMigrationGearStep,
  type PobMigrationMode,
  type PobMigrationStep,
} from '@poetoolkit/core';
import { useToolkitStore } from '../../store/useToolkitStore.js';
import { cn, getRarityStyles } from '../../lib/utils.js';
import { PobItemStatsBody } from './PobItemStatsBody.js';
import { toItemRarity } from './pob-format.js';

interface PobMigrationGuideProps {
  /** Target PoB 2 build currently selected in the panel. */
  targetBuild: PobBuildDocument;
  /** Optional cached calculation summary for the target build. */
  targetSummary: PobCalculationSummary | null;
}

const TONE_BADGE_CLASSES: Record<PobMigrationStep['tone'], string> = {
  info: 'border-zinc-700 bg-zinc-800/80 text-zinc-200',
  amber: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
  emerald: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
  rose: 'border-rose-500/40 bg-rose-500/15 text-rose-200',
  sky: 'border-sky-500/40 bg-sky-500/15 text-sky-200',
  purple: 'border-purple-500/40 bg-purple-500/15 text-purple-200',
};

/**
 * Interactive step-by-step Build Migration Guide inside the PoB panel.
 *
 * Helps players transition safely from their current character progress (current level/ascendancy,
 * an earlier stage of the same guide, or another saved build) into the active target build with
 * connectivity-safe passive respec order, priority-ordered gear swaps showing target prefixes and
 * suffixes, gem changes, and persisted checklist tracking.
 */
export function PobMigrationGuide({ targetBuild, targetSummary }: PobMigrationGuideProps) {
  const {
    pobBuilds,
    pobTreeGraph,
    pobTreeLoading,
    pobBusy,
    characterLevel,
    pobCreateBuild,
    pobUpdatePassives,
    setPobTreeCompareOverride,
    setPobTreeOverlayOpen,
    showToast,
  } = useToolkitStore();

  const otherBuilds = useMemo(
    () => pobBuilds.filter((b) => b.id !== targetBuild.id),
    [pobBuilds, targetBuild.id],
  );
  const hasMultipleSpecs = targetBuild.treeSpecs.length > 1;

  // Choose the most helpful default baseline mode for this build
  const defaultMode: PobMigrationMode =
    hasMultipleSpecs && targetBuild.activeSpecIndex > 0
      ? 'stage-to-stage'
      : otherBuilds.length > 0
        ? 'build-to-build'
        : 'from-progress';

  const [mode, setMode] = useState<PobMigrationMode>(defaultMode);
  const [sourceBuildId, setSourceBuildId] = useState<string>(otherBuilds[0]?.id ?? '');
  const [sourceBuildRecord, setSourceBuildRecord] = useState<{
    doc: PobBuildDocument;
    summary: PobCalculationSummary | null;
  } | null>(null);
  const [loadingSourceBuild, setLoadingSourceBuild] = useState(false);

  const [sourceSpecIdx, setSourceSpecIdx] = useState<number>(
    Math.max(0, targetBuild.activeSpecIndex - 1),
  );
  const [targetSpecIdx, setTargetSpecIdx] = useState<number>(targetBuild.activeSpecIndex);

  const [progressLevel, setProgressLevel] = useState<number>(
    () => characterLevel?.level ?? Math.max(1, Math.min(targetBuild.level, targetBuild.level > 20 ? targetBuild.level - 15 : 1)),
  );
  const [progressAscendancy, setProgressAscendancy] = useState<string>('None');

  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());
  const [collapsedPhases, setCollapsedPhases] = useState<Set<string>>(new Set());
  const [expandedGearSlots, setExpandedGearSlots] = useState<Set<string>>(new Set());

  // Re-sync defaults when switching active target build
  useEffect(() => {
    setTargetSpecIdx(targetBuild.activeSpecIndex);
    setSourceSpecIdx(Math.max(0, targetBuild.activeSpecIndex - 1));
    if (mode === 'stage-to-stage' && targetBuild.treeSpecs.length <= 1) {
      setMode(otherBuilds.length > 0 ? 'build-to-build' : 'from-progress');
    }
    if (mode === 'build-to-build' && !otherBuilds.some((b) => b.id === sourceBuildId)) {
      if (otherBuilds[0]) {
        setSourceBuildId(otherBuilds[0].id);
      } else {
        setMode(targetBuild.treeSpecs.length > 1 ? 'stage-to-stage' : 'from-progress');
      }
    }
  }, [targetBuild.id, targetBuild.activeSpecIndex, targetBuild.treeSpecs.length, otherBuilds, mode, sourceBuildId]);

  // Keep progress level synced when a fresh Client.txt level-up arrives
  useEffect(() => {
    if (characterLevel?.level) {
      setProgressLevel(characterLevel.level);
    }
  }, [characterLevel?.level]);

  // Load selected source saved build from SQLite when in build-to-build mode
  useEffect(() => {
    if (mode !== 'build-to-build' || !sourceBuildId) {
      setSourceBuildRecord(null);
      return;
    }
    let cancelled = false;
    setLoadingSourceBuild(true);
    void window.poetoolkit
      .pobGetBuild(sourceBuildId)
      .then((rec) => {
        if (cancelled) return;
        setSourceBuildRecord(rec ? { doc: rec.doc, summary: rec.summary } : null);
      })
      .catch(() => {
        if (!cancelled) setSourceBuildRecord(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingSourceBuild(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, sourceBuildId]);

  // Ascendancy options for the target class (from upstream TreeData when loaded)
  const ascendancyOptions = useMemo(() => {
    const names = new Set<string>(['None']);
    if (targetBuild.ascendancyName && targetBuild.ascendancyName !== 'None') {
      names.add(targetBuild.ascendancyName);
    }
    const cls = pobTreeGraph?.classes.find(
      (c) => c.name.toLowerCase() === targetBuild.className.toLowerCase(),
    );
    for (const asc of cls?.ascendancies ?? []) {
      if (asc.name) names.add(asc.name);
    }
    return [...names];
  }, [pobTreeGraph, targetBuild.ascendancyName, targetBuild.className]);

  // Build deterministic migration plan
  const plan = useMemo(() => {
    if (mode === 'stage-to-stage' && hasMultipleSpecs) {
      return buildPobMigrationPlan({
        targetBuild,
        targetSpecIndex: targetSpecIdx,
        sourceBuild: targetBuild,
        sourceSpecIndex: sourceSpecIdx,
        treeGraph: pobTreeGraph,
        targetSummary,
      });
    }
    if (mode === 'build-to-build' && sourceBuildRecord) {
      return buildPobMigrationPlan({
        targetBuild,
        targetSpecIndex: targetSpecIdx,
        sourceBuild: sourceBuildRecord.doc,
        sourceSummary: sourceBuildRecord.summary,
        targetSummary,
        treeGraph: pobTreeGraph,
      });
    }
    return buildPobMigrationPlan({
      targetBuild,
      targetSpecIndex: targetSpecIdx,
      sourceBuild: null,
      currentLevelOverride: progressLevel,
      currentAscendancyOverride: progressAscendancy,
      targetSummary,
      treeGraph: pobTreeGraph,
    });
  }, [
    hasMultipleSpecs,
    mode,
    pobTreeGraph,
    progressAscendancy,
    progressLevel,
    sourceBuildRecord,
    sourceSpecIdx,
    targetBuild,
    targetSpecIdx,
    targetSummary,
  ]);

  // Load persisted checklist progress for this planKey
  useEffect(() => {
    let cancelled = false;
    void window.poetoolkit
      .pobGetMigrationProgress(plan.planKey)
      .then((ids) => {
        if (!cancelled) setCompletedIds(new Set(ids));
      })
      .catch(() => {
        if (!cancelled) setCompletedIds(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [plan.planKey]);

  const gearStepBySlot = useMemo(() => {
    const map = new Map<string, PobMigrationGearStep>();
    for (const g of plan.gearSteps) {
      map.set(g.slot, g);
    }
    return map;
  }, [plan.gearSteps]);

  const allStepIds = useMemo(
    () => plan.phases.flatMap((phase) => phase.steps.map((s) => s.id)),
    [plan.phases],
  );
  const completedCount = useMemo(
    () => allStepIds.filter((id) => completedIds.has(id)).length,
    [allStepIds, completedIds],
  );
  const progressPct = allStepIds.length > 0 ? Math.round((completedCount / allStepIds.length) * 100) : 100;

  const toggleStep = (stepId: string) => {
    setCompletedIds((prev) => {
      const next = new Set(prev);
      if (next.has(stepId)) next.delete(stepId);
      else next.add(stepId);
      void window.poetoolkit.pobSaveMigrationProgress(plan.planKey, [...next]).catch(() => {});
      return next;
    });
  };

  const handleResetChecklist = () => {
    setCompletedIds(new Set());
    void window.poetoolkit.pobSaveMigrationProgress(plan.planKey, []).catch(() => {});
    showToast('Reset migration checklist', 'info');
  };

  const handlePushToHud = async () => {
    if (plan.allocateOrderNodeIds.length === 0) {
      showToast('No new passive nodes to queue for this migration.', 'info');
      return;
    }
    await pobUpdatePassives({
      buildId: targetBuild.id,
      specIndex: targetSpecIdx,
      plannedNodes: plan.allocateOrderNodeIds,
    });
    showToast(
      `Queued ${plan.allocateOrderNodeIds.length} migration passives into Next Passive Nodes HUD`,
      'success',
    );
  };

  const sourceNodesForOverlay = useMemo(() => {
    if (mode === 'stage-to-stage' && hasMultipleSpecs) {
      return targetBuild.treeSpecs[sourceSpecIdx]?.nodes ?? [];
    }
    if (mode === 'build-to-build' && sourceBuildRecord) {
      const srcSpec =
        sourceBuildRecord.doc.treeSpecs[sourceBuildRecord.doc.activeSpecIndex] ??
        sourceBuildRecord.doc.treeSpecs[0];
      return srcSpec?.nodes ?? [];
    }
    return [];
  }, [hasMultipleSpecs, mode, sourceBuildRecord, sourceSpecIdx, targetBuild.treeSpecs]);

  const handleDiffOnOverlay = () => {
    if (sourceNodesForOverlay.length > 0) {
      setPobTreeCompareOverride({
        label: plan.sourceLabel,
        nodes: sourceNodesForOverlay,
      });
    } else {
      setPobTreeCompareOverride(null);
    }
    setPobTreeOverlayOpen(true);
  };

  const handleCreateCurrentProfile = async () => {
    await pobCreateBuild({
      name: `My Current ${targetBuild.className}`,
      className: targetBuild.className,
      ascendancyName: progressAscendancy,
      level: progressLevel,
      activate: false,
    });
    showToast(
      `Created "My Current ${targetBuild.className}" — equip your in-game items via Ctrl+C, then select it here to diff!`,
      'success',
    );
  };

  const togglePhaseCollapsed = (phaseId: string) => {
    setCollapsedPhases((prev) => {
      const next = new Set(prev);
      if (next.has(phaseId)) next.delete(phaseId);
      else next.add(phaseId);
      return next;
    });
  };

  const toggleGearPreview = (slot: string) => {
    setExpandedGearSlots((prev) => {
      const next = new Set(prev);
      if (next.has(slot)) next.delete(slot);
      else next.add(slot);
      return next;
    });
  };

  return (
    <div className="flex h-full flex-col gap-2 overflow-hidden">
      {/* BASELINE SELECTOR BAR */}
      <div className="space-y-2 rounded-xl border border-zinc-800/90 bg-obsidian-900/90 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
              <Compass className="h-3.5 w-3.5" />
              Migrate From:
            </span>
            <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-obsidian-950 p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => setMode('from-progress')}
                className={cn(
                  'rounded-md px-2 py-0.5 font-semibold transition',
                  mode === 'from-progress'
                    ? 'bg-amber-500/20 text-amber-200'
                    : 'text-zinc-400 hover:text-zinc-200',
                )}
              >
                Current Progress
              </button>
              {hasMultipleSpecs && (
                <button
                  type="button"
                  onClick={() => setMode('stage-to-stage')}
                  className={cn(
                    'rounded-md px-2 py-0.5 font-semibold transition',
                    mode === 'stage-to-stage'
                      ? 'bg-sky-500/20 text-sky-200'
                      : 'text-zinc-400 hover:text-zinc-200',
                  )}
                >
                  Earlier Stage ({targetBuild.treeSpecs.length})
                </button>
              )}
              <button
                type="button"
                disabled={otherBuilds.length === 0}
                onClick={() => {
                  if (otherBuilds[0] && !sourceBuildId) setSourceBuildId(otherBuilds[0].id);
                  setMode('build-to-build');
                }}
                title={
                  otherBuilds.length === 0
                    ? 'Save or import your current character build to compare two full builds'
                    : 'Compare another saved build against this target build'
                }
                className={cn(
                  'rounded-md px-2 py-0.5 font-semibold transition disabled:opacity-40',
                  mode === 'build-to-build'
                    ? 'bg-emerald-500/20 text-emerald-200'
                    : 'text-zinc-400 hover:text-zinc-200',
                )}
              >
                Saved Build ({otherBuilds.length})
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {plan.allocateOrderNodeIds.length > 0 && (
              <button
                type="button"
                disabled={pobBusy}
                onClick={() => void handlePushToHud()}
                title="Load this migration's ordered passive allocations into the Next Passive Nodes HUD"
                className="inline-flex items-center gap-1 rounded-lg border border-sky-500/45 bg-sky-500/15 px-2 py-1 text-[10px] font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
              >
                <Sparkles className="h-3 w-3" />
                Queue {plan.allocateOrderNodeIds.length} Nodes to HUD
              </button>
            )}
            <button
              type="button"
              onClick={handleDiffOnOverlay}
              title="Open the Passive Tree Overlay highlighting nodes to refund and allocate"
              className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/12 px-2 py-1 text-[10px] font-semibold text-fuchsia-200 hover:bg-fuchsia-500/25"
            >
              <GitCompare className="h-3 w-3" />
              Tree Diff
            </button>
            {completedCount > 0 && (
              <button
                type="button"
                onClick={handleResetChecklist}
                title="Clear checkmarks for this migration plan"
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-obsidian-950 px-2 py-1 text-[10px] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Mode-specific controls */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {mode === 'from-progress' && (
            <>
              <label className="flex items-center gap-1.5 text-zinc-400">
                Current Lv
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={progressLevel}
                  onChange={(e) =>
                    setProgressLevel(Math.max(1, Math.min(100, Number(e.target.value) || 1)))
                  }
                  className="w-14 rounded-lg border border-zinc-800 bg-obsidian-950 px-2 py-0.5 text-center font-mono text-xs text-zinc-100 focus:border-amber-500/50 focus:outline-none"
                />
              </label>
              <label className="flex items-center gap-1.5 text-zinc-400">
                Current Ascendancy
                <select
                  value={progressAscendancy}
                  onChange={(e) => setProgressAscendancy(e.target.value)}
                  className="rounded-lg border border-zinc-800 bg-obsidian-950 px-2 py-0.5 text-xs text-zinc-100 focus:outline-none"
                >
                  {ascendancyOptions.map((asc) => (
                    <option key={asc} value={asc}>
                      {asc === 'None' ? 'Unascended (None)' : asc}
                    </option>
                  ))}
                </select>
              </label>
              <ArrowRight className="h-3.5 w-3.5 text-zinc-500" />
              <span className="truncate font-semibold text-amber-200">{plan.targetLabel}</span>
              <button
                type="button"
                disabled={pobBusy}
                onClick={() => void handleCreateCurrentProfile()}
                title="Create a separate build slot for your live character so you can equip your current gear and get exact slot-by-slot diffs"
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-obsidian-950 px-2 py-0.5 text-[10px] text-zinc-300 hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-50"
              >
                <Plus className="h-3 w-3" />
                Snapshot My Character Build
              </button>
            </>
          )}

          {mode === 'stage-to-stage' && hasMultipleSpecs && (
            <>
              <label className="flex items-center gap-1.5 text-zinc-400">
                From Stage
                <select
                  value={sourceSpecIdx}
                  onChange={(e) => setSourceSpecIdx(Number(e.target.value))}
                  className="max-w-[180px] truncate rounded-lg border border-zinc-800 bg-obsidian-950 px-2 py-0.5 text-xs text-zinc-100 focus:outline-none"
                >
                  {targetBuild.treeSpecs.map((spec, idx) => (
                    <option key={`src-${idx}`} value={idx}>
                      {spec.title || `Stage ${idx + 1}`} ({spec.nodes.length} pts)
                    </option>
                  ))}
                </select>
              </label>
              <ArrowRight className="h-3.5 w-3.5 text-zinc-500" />
              <label className="flex items-center gap-1.5 text-zinc-400">
                To Stage
                <select
                  value={targetSpecIdx}
                  onChange={(e) => setTargetSpecIdx(Number(e.target.value))}
                  className="max-w-[180px] truncate rounded-lg border border-amber-500/40 bg-obsidian-950 px-2 py-0.5 text-xs text-amber-200 focus:outline-none"
                >
                  {targetBuild.treeSpecs.map((spec, idx) => (
                    <option key={`tgt-${idx}`} value={idx}>
                      {spec.title || `Stage ${idx + 1}`} ({spec.nodes.length} pts)
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}

          {mode === 'build-to-build' && (
            <>
              <label className="flex items-center gap-1.5 text-zinc-400">
                Current Build
                <select
                  value={sourceBuildId}
                  onChange={(e) => setSourceBuildId(e.target.value)}
                  className="max-w-[210px] truncate rounded-lg border border-zinc-800 bg-obsidian-950 px-2 py-0.5 text-xs text-zinc-100 focus:outline-none"
                >
                  {otherBuilds.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} (Lv {b.level} {b.ascendancyName !== 'None' ? b.ascendancyName : b.className})
                    </option>
                  ))}
                </select>
              </label>
              {loadingSourceBuild && <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />}
              <ArrowRight className="h-3.5 w-3.5 text-zinc-500" />
              <span className="truncate font-semibold text-amber-200">{plan.targetLabel}</span>
            </>
          )}
        </div>
      </div>

      {/* READINESS SUMMARY STRIP */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
        <div className="rounded-xl border border-zinc-800/90 bg-obsidian-900/80 px-2.5 py-1.5">
          <div className="text-[9px] uppercase text-zinc-500">Level Readiness</div>
          <div
            className={cn(
              'font-mono text-xs font-bold',
              plan.readiness.levelGap > 0 ? 'text-amber-300' : 'text-emerald-300',
            )}
          >
            {plan.readiness.levelGap > 0
              ? `+${plan.readiness.levelGap} lvls needed`
              : `Ready (Lv ${plan.readiness.currentLevel})`}
          </div>
          <div className="text-[9px] text-zinc-500">
            Lv {plan.readiness.currentLevel} → {plan.readiness.targetLevel}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800/90 bg-obsidian-900/80 px-2.5 py-1.5">
          <div className="text-[9px] uppercase text-zinc-500">Passive Respec</div>
          <div className="font-mono text-xs font-bold text-sky-300">
            -{plan.readiness.passiveRefundCount} / +{plan.readiness.passiveAllocateCount}
          </div>
          <div className="text-[9px] text-zinc-500">
            Net {plan.readiness.passiveNetDelta >= 0 ? `+${plan.readiness.passiveNetDelta}` : plan.readiness.passiveNetDelta} pts
            {plan.readiness.ascendancyNodesCount > 0
              ? ` · ${plan.readiness.ascendancyNodesCount} Asc`
              : ''}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800/90 bg-obsidian-900/80 px-2.5 py-1.5">
          <div className="text-[9px] uppercase text-zinc-500">Gear Swaps</div>
          <div className="font-mono text-xs font-bold text-amber-200">
            {plan.readiness.gearSwapCount} slot{plan.readiness.gearSwapCount === 1 ? '' : 's'}
          </div>
          <div className="text-[9px] text-zinc-500">
            {plan.readiness.levelGatedGearCount > 0
              ? `${plan.readiness.levelGatedGearCount} level-gated`
              : 'All equippable now'}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800/90 bg-obsidian-900/80 px-2.5 py-1.5">
          <div className="text-[9px] uppercase text-zinc-500">Gems</div>
          <div className="font-mono text-xs font-bold text-purple-300">
            +{plan.readiness.gemAddCount} / ↑{plan.readiness.gemUpgradeCount}
            {plan.readiness.gemRemoveCount > 0 ? ` / -${plan.readiness.gemRemoveCount}` : ''}
          </div>
          <div className="text-[9px] text-zinc-500">Add / Upgrade / Drop</div>
        </div>

        <div className="col-span-2 rounded-xl border border-zinc-800/90 bg-obsidian-900/80 px-2.5 py-1.5 sm:col-span-1">
          <div className="flex items-center justify-between text-[9px] uppercase text-zinc-500">
            <span>Progress</span>
            <span className="font-mono font-bold text-emerald-300">{progressPct}%</span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-obsidian-950">
            <div
              className="h-full rounded-full bg-emerald-400 transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="mt-1 font-mono text-[9px] text-zinc-500">
            {completedCount} / {allStepIds.length} steps done
          </div>
        </div>
      </div>

      {/* WARNINGS / BLOCKERS BANNER */}
      {plan.readiness.warnings.length > 0 && (
        <div className="space-y-1 rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-[10.5px] text-amber-200">
          {plan.readiness.warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {pobTreeLoading && !pobTreeGraph && (
        <div className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-obsidian-900/70 px-2.5 py-1.5 text-[10.5px] text-zinc-400">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
          Loading upstream passive tree graph to resolve node names and safe respec ordering...
        </div>
      )}

      {/* ORDERED STEP-BY-STEP PHASES */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {plan.phases.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/8 p-6 text-center">
            <CheckCircle2 className="h-7 w-7 text-emerald-400" />
            <div className="mt-2 text-xs font-bold text-emerald-200">
              Already Aligned With Target Build
            </div>
            <p className="mt-1 max-w-sm text-[11px] text-zinc-400">
              No passive, gear, or gem differences remain between {plan.sourceLabel} and{' '}
              {plan.targetLabel}.
            </p>
          </div>
        ) : (
          plan.phases.map((phase) => {
            const isCollapsed = collapsedPhases.has(phase.id);
            const phaseDone = phase.steps.filter((s) => completedIds.has(s.id)).length;
            const allPhaseDone = phase.steps.length > 0 && phaseDone === phase.steps.length;

            return (
              <div
                key={phase.id}
                className={cn(
                  'rounded-xl border bg-obsidian-900/80',
                  allPhaseDone ? 'border-emerald-500/35' : 'border-zinc-800/90',
                )}
              >
                <button
                  aria-label={`${isCollapsed ? "Expand" : "Collapse"} migration guide`}
                  type="button"
                  onClick={() => togglePhaseCollapsed(phase.id)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-obsidian-850/60"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                    )}
                    <span
                      className={cn(
                        'shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold',
                        allPhaseDone
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/20 text-amber-300',
                      )}
                    >
                      Phase {phase.order}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-zinc-100">{phase.title}</div>
                      <div className="truncate text-[10px] text-zinc-400">{phase.summary}</div>
                    </div>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold',
                      allPhaseDone
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                        : 'border-zinc-700 bg-obsidian-950 text-zinc-400',
                    )}
                  >
                    {phaseDone}/{phase.steps.length}
                  </span>
                </button>

                {!isCollapsed && (
                  <div className="space-y-1.5 border-t border-zinc-800/80 p-2.5">
                    {phase.steps.map((step) => {
                      const done = completedIds.has(step.id);
                      const gearStep = step.slot ? gearStepBySlot.get(step.slot) : undefined;
                      const showGearDetails = step.slot ? expandedGearSlots.has(step.slot) : false;

                      return (
                        <div
                          key={step.id}
                          className={cn(
                            'rounded-lg border px-2.5 py-2 transition',
                            done
                              ? 'border-emerald-500/25 bg-emerald-500/5 opacity-70'
                              : 'border-zinc-800/90 bg-obsidian-950/75',
                          )}
                        >
                          <div className="flex items-start gap-2">
                            <input
                              type="checkbox"
                              checked={done}
                              onChange={() => toggleStep(step.id)}
                              aria-label={step.title}
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-emerald-500"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={cn(
                                    'rounded border px-1.5 py-px text-[9px] font-bold uppercase',
                                    TONE_BADGE_CLASSES[step.tone],
                                  )}
                                >
                                  {step.badge}
                                </span>
                                <span
                                  className={cn(
                                    'text-[11.5px] font-semibold',
                                    done ? 'text-zinc-400 line-through' : 'text-zinc-100',
                                  )}
                                >
                                  {step.title}
                                </span>
                                {step.blockedByLevel && (
                                  <span className="rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-px font-mono text-[9px] font-semibold text-rose-200">
                                    Level-Gated
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[10.5px] leading-snug text-zinc-400">
                                {step.detail}
                              </div>

                              {/* Optional target gear affix preview for gear swap steps */}
                              {gearStep?.targetItem && (
                                <div className="mt-1.5">
                                  <button
                                    type="button"
                                    onClick={() => toggleGearPreview(gearStep.slot)}
                                    className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-obsidian-900 px-1.5 py-0.5 text-[10px] font-medium text-amber-200 hover:border-amber-500/40"
                                  >
                                    {showGearDetails ? (
                                      <ChevronDown className="h-3 w-3" />
                                    ) : (
                                      <ChevronRight className="h-3 w-3" />
                                    )}
                                    Target Stats ({gearStep.targetItem.prefixes.length}P /{' '}
                                    {gearStep.targetItem.suffixes.length}S
                                    {gearStep.targetItem.uniqueMods.length > 0
                                      ? ` / ${gearStep.targetItem.uniqueMods.length}U`
                                      : ''}
                                    )
                                  </button>
                                  {showGearDetails && (
                                    <div className="mt-1.5 rounded-lg border border-zinc-800/80 bg-obsidian-900/75 p-2">
                                      <div className="flex flex-wrap items-center justify-between gap-1">
                                        <span
                                          className={cn(
                                            'text-[11px] font-bold',
                                            getRarityStyles(toItemRarity(gearStep.targetItem.rarity)).text,
                                          )}
                                        >
                                          {gearStep.targetItem.name}
                                          {gearStep.targetItem.baseType &&
                                          gearStep.targetItem.baseType !== gearStep.targetItem.name
                                            ? ` (${gearStep.targetItem.baseType})`
                                            : ''}
                                        </span>
                                        {gearStep.currentItem && (
                                          <span className="text-[10px] text-zinc-500">
                                            Replaces {gearStep.currentItem.name}
                                          </span>
                                        )}
                                      </div>
                                      <PobItemStatsBody details={gearStep.targetItem} compact />
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            {step.copyText && (
                              <button
                                type="button"
                                title={`Copy "${step.copyText}" for PoE 2 Ctrl+F search`}
                                onClick={() =>
                                  void window.poetoolkit
                                    .copyText(step.copyText!)
                                    .then(() =>
                                      showToast(
                                        `Copied "${step.copyText}" for PoE 2 Ctrl+F search`,
                                        'success',
                                      ),
                                    )
                                }
                                className="shrink-0 rounded-md border border-zinc-800 bg-obsidian-900 p-1 text-zinc-400 hover:border-amber-500/50 hover:text-amber-200"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
