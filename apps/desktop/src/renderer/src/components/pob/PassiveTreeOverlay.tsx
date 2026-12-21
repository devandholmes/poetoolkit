import { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Crosshair,
  GitBranch,
  Layers,
  Loader2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  buildTreeGraphIndex,
  computeNextPassiveNodes,
  POB_PLUGIN,
  searchTreeNodes,
  selectPluginConfig,
} from '@poetoolkit/core';
import { useToolkitStore } from '../../store/useToolkitStore.js';
import { cn } from '../../lib/utils.js';
import { PassiveTreeCanvas } from './PassiveTreeCanvas.js';
import { formatPobNumber } from './pob-format.js';

/**
 * Full-viewport translucent Passive Skill Tree Overlay (`Ctrl+Shift+T`).
 *
 * Driven strictly by PoEToolkit's own interactive overlay canvas and upstream `TreeData`
 * (zero game-canvas hooking, zero memory reading).
 */
export function PassiveTreeOverlay() {
  const {
    plugins,
    overlayStatus,
    pobBuilds,
    pobActiveBuild,
    pobActiveSummary,
    pobTreeGraph,
    pobTreeLoading,
    pobTreeError,
    pobTreeCompareOverride,
    setPobTreeOverlayOpen,
    setPobTreeCompareOverride,
    pobLoadTreeGraph,
    pobSelectBuild,
    pobEditPassiveTree,
    updatePluginConfig,
    dismissOverlayToGame,
    showToast,
  } = useToolkitStore();

  const pobConfig = selectPluginConfig(plugins, POB_PLUGIN);
  const [searchQuery, setSearchQuery] = useState('');
  const [compareSpecIdx, setCompareSpecIdx] = useState<number | null>(null);
  const [weaponSetMode, setWeaponSetMode] = useState<'main' | 'set1' | 'set2'>('main');
  const [focusTarget, setFocusTarget] = useState<{ nodeId: number; nonce: number } | null>(null);
  const [matchCursor, setMatchCursor] = useState(0);

  useEffect(() => {
    if (!pobTreeGraph && !pobTreeLoading && !pobTreeError) {
      void pobLoadTreeGraph();
    }
  }, [pobLoadTreeGraph, pobTreeError, pobTreeGraph, pobTreeLoading]);

  const activeSpec =
    pobActiveBuild?.treeSpecs[pobActiveBuild.activeSpecIndex] ?? pobActiveBuild?.treeSpecs[0];
  const allocatedNodes = activeSpec?.nodes ?? [];
  const plannedNodes = activeSpec?.plannedNodes ?? [];
  const weaponSet1Nodes = activeSpec?.weaponSet1Nodes ?? [];
  const weaponSet2Nodes = activeSpec?.weaponSet2Nodes ?? [];

  const rootNodeIds = useMemo(() => {
    if (!pobTreeGraph || !activeSpec) return [];
    const cls = pobTreeGraph.classes.find((c) => c.id === activeSpec.classId);
    const roots: number[] = [];
    if (cls?.startNodeId) roots.push(cls.startNodeId);
    const asc = cls?.ascendancies.find((a) => a.id === activeSpec.ascendClassId);
    if (asc?.startNodeId) roots.push(asc.startNodeId);
    return roots;
  }, [activeSpec, pobTreeGraph]);

  const graphIndex = useMemo(
    () => (pobTreeGraph ? buildTreeGraphIndex(pobTreeGraph, 420) : null),
    [pobTreeGraph],
  );

  const nextNodes = useMemo(() => {
    if (!graphIndex) return [];
    return computeNextPassiveNodes({
      index: graphIndex,
      allocatedNodes,
      plannedNodes,
      limit: 6,
    });
  }, [allocatedNodes, graphIndex, plannedNodes]);

  const searchMatchList = useMemo(() => {
    if (!pobTreeGraph || !searchQuery.trim()) return [];
    return Array.from(searchTreeNodes(pobTreeGraph, searchQuery));
  }, [pobTreeGraph, searchQuery]);

  const handleClose = () => {
    setPobTreeOverlayOpen(false);
    if (overlayStatus.gameAttached) {
      void dismissOverlayToGame();
    }
  };

  const handleCenterOnNext = () => {
    const next = nextNodes[0];
    if (next) {
      setFocusTarget({ nodeId: next.nodeId, nonce: Date.now() });
    } else if (rootNodeIds[0]) {
      setFocusTarget({ nodeId: rootNodeIds[0], nonce: Date.now() });
    }
  };

  const handleCycleSearchMatch = () => {
    if (searchMatchList.length === 0) return;
    const idx = matchCursor % searchMatchList.length;
    setMatchCursor(idx + 1);
    setFocusTarget({ nodeId: searchMatchList[idx], nonce: Date.now() });
  };

  const handleCopyNodeName = async (name: string) => {
    await window.poetoolkit.copyText(name);
    showToast(`Copied "${name}" — press Ctrl+F in PoE 2's passive tree to highlight`, 'success');
  };

  return (
    <div
      onClick={(ev) => ev.stopPropagation()}
      style={{ backgroundColor: `rgba(8, 10, 16, ${pobConfig.treeOverlayOpacity})` }}
      className="fixed inset-0 z-50 flex flex-col backdrop-blur-[2px]"
    >
      {/* Floating Top HUD Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-obsidian-950/92 px-3 py-2 shadow-xl">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
            <GitBranch className="h-4 w-4" />
            PoB Passive Tree Overlay
          </div>

          {pobBuilds.length > 0 && (
            <select
              aria-label="Active PoB Build"
              value={pobActiveBuild?.id ?? ''}
              onChange={(e) => void pobSelectBuild(e.target.value)}
              className="rounded-lg border border-zinc-700 bg-obsidian-900 px-2 py-1 text-[11px] font-medium text-zinc-100 focus:border-amber-500/60 focus:outline-none"
            >
              {pobBuilds.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} (Lv {b.level})
                </option>
              ))}
            </select>
          )}

          {pobTreeCompareOverride && (
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-500/45 bg-fuchsia-500/15 px-2 py-1 text-[10px] font-semibold text-fuchsia-200">
              <span>Diff: {pobTreeCompareOverride.label}</span>
              <button
                type="button"
                onClick={() => setPobTreeCompareOverride(null)}
                title="Clear migration diff"
                className="rounded p-0.5 text-fuchsia-300 hover:bg-fuchsia-500/25 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {pobActiveBuild && pobActiveBuild.treeSpecs.length > 1 && (
            <select
              aria-label="Compare against spec"
              value={compareSpecIdx === null ? '' : String(compareSpecIdx)}
              onChange={(e) => {
                setPobTreeCompareOverride(null);
                setCompareSpecIdx(e.target.value === '' ? null : Number(e.target.value));
              }}
              className="rounded-lg border border-zinc-700 bg-obsidian-900 px-2 py-1 text-[11px] text-zinc-200 focus:outline-none"
            >
              <option value="">Diff Spec: None</option>
              {pobActiveBuild.treeSpecs.map((spec, idx) =>
                idx === pobActiveBuild.activeSpecIndex ? null : (
                  <option key={idx} value={idx}>
                    Compare: {spec.title}
                  </option>
                ),
              )}
            </select>
          )}

          {/* Weapon Set Selector */}
          <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-obsidian-900 p-0.5 text-[10px]">
            {(
              [
                { id: 'main', label: 'Main', activeCls: 'bg-amber-500/25 text-amber-200' },
                { id: 'set1', label: 'Set I', activeCls: 'bg-rose-500/25 text-rose-200' },
                { id: 'set2', label: 'Set II', activeCls: 'bg-emerald-500/25 text-emerald-200' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setWeaponSetMode(mode.id)}
                className={cn(
                  'rounded-md px-2 py-0.5 font-semibold transition',
                  weaponSetMode === mode.id ? mode.activeCls : 'text-zinc-400 hover:text-zinc-200',
                )}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>

        {/* Search, Next Node, Opacity & Close */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-zinc-500" />
            <input
              aria-label="Search passive skills"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setMatchCursor(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCycleSearchMatch();
              }}
              placeholder="Search node or stat..."
              className="w-44 rounded-lg border border-zinc-700 bg-obsidian-900 py-1 pr-2 pl-7 text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500/60 focus:outline-none"
            />
            {searchMatchList.length > 0 && (
              <button
                type="button"
                onClick={handleCycleSearchMatch}
                className="ml-1 rounded-md border border-fuchsia-500/40 bg-fuchsia-500/15 px-1.5 py-0.5 font-mono text-[10px] text-fuchsia-200 hover:bg-fuchsia-500/25"
              >
                {searchMatchList.length} hit{searchMatchList.length === 1 ? '' : 's'}
              </button>
            )}
          </div>

          {nextNodes[0] && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleCenterOnNext}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-500/45 bg-sky-500/15 px-2 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25"
              >
                <Crosshair className="h-3 w-3" />
                Next: {nextNodes[0].name}
              </button>
              <button
                type="button"
                onClick={() => void handleCopyNodeName(nextNodes[0].name)}
                title="Copy next passive node name for PoE 2's Ctrl+F search bar"
                className="rounded-lg border border-zinc-700 bg-obsidian-900 p-1 text-zinc-300 hover:border-amber-500/50 hover:text-amber-200"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <label className="flex items-center gap-1.5 text-[10px] text-zinc-400">
            <Layers className="h-3 w-3 text-amber-400" />
            <span>{Math.round(pobConfig.treeOverlayOpacity * 100)}%</span>
            <input
              type="range"
              min={0.2}
              max={0.92}
              step={0.04}
              value={pobConfig.treeOverlayOpacity}
              onChange={(e) =>
                void updatePluginConfig('pob', { treeOverlayOpacity: Number(e.target.value) })
              }
              className="w-16 accent-amber-500"
            />
          </label>

          <button
            type="button"
            onClick={handleClose}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-obsidian-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 hover:border-red-500/50 hover:text-red-200"
          >
            <X className="h-3.5 w-3.5" />
            Close (Esc)
          </button>
        </div>
      </div>

      {/* Main Full-Viewport Canvas */}
      <div className="relative min-h-0 flex-1">
        {pobTreeLoading || !pobTreeGraph ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-zinc-300">
            <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
            <span>Loading upstream PathOfBuilding-PoE2 passive skill tree...</span>
          </div>
        ) : (
          <PassiveTreeCanvas
            graph={pobTreeGraph}
            ascendancyName={pobActiveBuild?.ascendancyName}
            allocatedNodes={allocatedNodes}
            plannedNodes={plannedNodes}
            weaponSet1Nodes={weaponSet1Nodes}
            weaponSet2Nodes={weaponSet2Nodes}
            compareSpecNodes={
              pobTreeCompareOverride
                ? pobTreeCompareOverride.nodes
                : compareSpecIdx !== null
                  ? pobActiveBuild?.treeSpecs[compareSpecIdx]?.nodes
                  : undefined
            }
            rootNodeIds={rootNodeIds}
            buildId={pobActiveBuild?.id}
            searchQuery={searchQuery}
            weaponSetMode={weaponSetMode}
            focusTarget={focusTarget}
            onCopyNodeName={(name) => void handleCopyNodeName(name)}
            onEditTree={
              pobActiveBuild ? (edit) => void pobEditPassiveTree(pobActiveBuild.id, edit) : undefined
            }
          />
        )}

        {/* Compact Bottom-Left Legend + Live Build Stats Pill */}
        <div className="pointer-events-none absolute bottom-3 left-3 flex flex-col gap-1.5">
          {pobActiveSummary && (
            <div className="inline-flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/30 bg-obsidian-950/90 px-3 py-1.5 text-[11px] shadow-xl backdrop-blur-md">
              <span className="inline-flex items-center gap-1 font-bold text-amber-300">
                <Sparkles className="h-3 w-3" />
                DPS {formatPobNumber(pobActiveSummary.combinedDps || pobActiveSummary.totalDps)}
              </span>
              <span className="text-emerald-300">EHP {formatPobNumber(pobActiveSummary.ehp)}</span>
              <span className="text-rose-300">Life {formatPobNumber(pobActiveSummary.life, 0)}</span>
              <span className="text-sky-300">
                Spirit {pobActiveSummary.spiritUnreserved}/{pobActiveSummary.spirit}
              </span>
              <span className="font-mono text-zinc-400">
                {allocatedNodes.length} alloc · {plannedNodes.length} planned
              </span>
            </div>
          )}

          <div className="inline-flex flex-wrap items-center gap-2.5 rounded-lg border border-zinc-800/80 bg-obsidian-950/85 px-2.5 py-1 text-[10px] text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-amber-400" /> Allocated
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full border border-dashed border-sky-400 bg-sky-500/30" />{' '}
              Planned Queue
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-rose-400" /> Set I
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-400" /> Set II
            </span>
            <span>Shift/Right-Click = Plan · Left-Click = Allocate/Refund</span>
          </div>
        </div>
      </div>
    </div>
  );
}
