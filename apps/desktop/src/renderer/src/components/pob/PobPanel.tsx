import { desktopOnly } from '../../desktopOnly.js';
import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Compass,
  Copy,
  Download,
  FileJson,
  FileUp,
  Flame,
  FolderSync,
  GitBranch,
  History,
  Layers,
  Loader2,
  Maximize2,
  Plus,
  RefreshCw,
  Share2,
  Shield,
  Sliders,
  Sparkles,
  Swords,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  buildTreeGraphIndex,
  computeNextPassiveNodes,
  parsePobItemDetails,
  POB_EQUIPMENT_SLOTS,
  type PobBuildDocument,
  type PobBuildSnapshotRecord,
  type PobParsedItemDetails,
  type PobSkillGroup,
} from '@poetoolkit/core';
import { useToolkitStore } from '../../store/useToolkitStore.js';
import { cn, getRarityStyles } from '../../lib/utils.js';
import type { RendererPluginPanelProps } from '../../plugins/types.js';
import { PassiveTreeCanvas } from './PassiveTreeCanvas.js';
import { PobItemStatsBody } from './PobItemStatsBody.js';
import { PobMigrationGuide } from './PobMigrationGuide.js';
import { formatPobNumber, toItemRarity } from './pob-format.js';

type PobSubTab = 'gear' | 'tree' | 'skills' | 'migrate' | 'snapshots';

const POE2_CLASSES = [
  'Ranger',
  'Sorceress',
  'Monk',
  'Warrior',
  'Witch',
  'Mercenary',
  'Huntress',
  'Druid',
] as const;

const COMMON_CONFIG_TOGGLES: Array<{ key: string; label: string }> = [
  { key: 'usePowerCharges', label: 'Power Charges' },
  { key: 'useFrenzyCharges', label: 'Frenzy Charges' },
  { key: 'useEnduranceCharges', label: 'Endurance Charges' },
  { key: 'conditionEnemyShocked', label: 'Enemy is Shocked' },
  { key: 'conditionEnemyIgnited', label: 'Enemy is Ignited' },
  { key: 'conditionEnemyChilled', label: 'Enemy is Chilled' },
  { key: 'conditionOnslaught', label: 'Onslaught Active' },
  { key: 'conditionFullLife', label: 'On Full Life' },
];

/**
 * Primary Path of Building (PoE 2) panel rendered in Companion Mode and in the `Ctrl+B`
 * floating overlay card.
 */
export function PobPanel({ compactOverlay }: RendererPluginPanelProps) {
  const {
    pobRuntimeStatus,
    pobBuilds,
    pobActiveBuild,
    pobActiveSummary,
    pobTreeGraph,
    pobTreeLoading,
    pobTreeError,
    pobBusy,
    characterLevel,
    setPobTreeOverlayOpen,
    pobLoadTreeGraph,
    pobCreateBuild,
    pobSaveBuild,
    pobSelectBuild,
    pobCloneBuild,
    pobDeleteBuild,
    pobImportBuild,
    pobImportBuildFile,
    pobImportInGameBuildFile,
    pobExportBuild,
    pobExportBuildFile,
    pobExportInGameBuildFile,
    pobSyncToBuildPlanner,
    pobCalculateBuild,
    pobEquipItem,
    pobEquipClipboardItem,
    pobUpdatePassives,
    pobEditPassiveTree,
    showToast,
  } = useToolkitStore();

  const [subTab, setSubTab] = useState<PobSubTab>('gear');
  const [showImportBox, setShowImportBox] = useState(false);
  const [importInput, setImportInput] = useState('');
  const [importName, setImportName] = useState('');
  const [showNewBuildBox, setShowNewBuildBox] = useState(false);
  const [newBuildName, setNewBuildName] = useState('');
  const [newBuildClass, setNewBuildClass] = useState<string>('Ranger');
  const [newBuildLevel, setNewBuildLevel] = useState<number>(1);
  const [showExportMenu, setShowExportMenu] = useState(false);

  // Gear paste modal & stats display state
  const [pasteItemSlot, setPasteItemSlot] = useState<string | null>(null);
  const [pasteItemText, setPasteItemText] = useState('');
  const [expandAllGearStats, setExpandAllGearStats] = useState(true);
  const [gearSlotExpansionOverride, setGearSlotExpansionOverride] = useState<Record<string, boolean>>({});

  // Tree subtab state
  const [treeSearch, setTreeSearch] = useState('');
  const [treeFocus, setTreeFocus] = useState<{ nodeId: number; nonce: number } | null>(null);

  // Skills subtab state
  const [newGemName, setNewGemName] = useState('');

  // Snapshots subtab state
  const [snapshots, setSnapshots] = useState<PobBuildSnapshotRecord[]>([]);
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [notesDraft, setNotesDraft] = useState('');

  useEffect(() => {
    setNotesDraft(pobActiveBuild?.notes ?? '');
  }, [pobActiveBuild?.id, pobActiveBuild?.notes]);

  useEffect(() => {
    if ((subTab === 'tree' || subTab === 'migrate') && !pobTreeGraph && !pobTreeLoading && !pobTreeError) {
      void pobLoadTreeGraph();
    }
  }, [pobLoadTreeGraph, pobTreeError, pobTreeGraph, pobTreeLoading, subTab]);

  useEffect(() => {
    if (subTab === 'snapshots' && pobActiveBuild) {
      void window.poetoolkit.pobListSnapshots(pobActiveBuild.id).then(setSnapshots).catch(() => {});
    }
  }, [pobActiveBuild, subTab]);

  const activeSpec =
    pobActiveBuild?.treeSpecs[pobActiveBuild.activeSpecIndex] ?? pobActiveBuild?.treeSpecs[0];
  const activeItemSet = useMemo(() => {
    if (!pobActiveBuild) return null;
    return (
      pobActiveBuild.itemSets.find((s) => s.id === pobActiveBuild.activeItemSetId) ??
      pobActiveBuild.itemSets[0] ??
      null
    );
  }, [pobActiveBuild]);

  const itemsById = useMemo(() => {
    const map = new Map<number, PobBuildDocument['items'][number]>();
    for (const item of pobActiveBuild?.items ?? []) {
      map.set(item.id, item);
    }
    return map;
  }, [pobActiveBuild?.items]);

  const parsedItemsById = useMemo(() => {
    const map = new Map<number, PobParsedItemDetails>();
    for (const item of pobActiveBuild?.items ?? []) {
      map.set(item.id, parsePobItemDetails(item.rawText, { variant: item.variant }));
    }
    return map;
  }, [pobActiveBuild?.items]);

  const rootNodeIds = useMemo(() => {
    if (!pobTreeGraph || !activeSpec) return [];
    const cls = pobTreeGraph.classes.find((c) => c.id === activeSpec.classId);
    const roots: number[] = [];
    if (cls?.startNodeId) roots.push(cls.startNodeId);
    const asc = cls?.ascendancies.find((a) => a.id === activeSpec.ascendClassId);
    if (asc?.startNodeId) roots.push(asc.startNodeId);
    return roots;
  }, [activeSpec, pobTreeGraph]);

  const treeGraphIndex = useMemo(
    () => (pobTreeGraph ? buildTreeGraphIndex(pobTreeGraph, 420) : null),
    [pobTreeGraph],
  );

  const nextPlannedPreview = useMemo(() => {
    if (!treeGraphIndex || !activeSpec) return [];
    return computeNextPassiveNodes({
      index: treeGraphIndex,
      allocatedNodes: activeSpec.nodes,
      plannedNodes: activeSpec.plannedNodes,
      limit: 12,
    });
  }, [activeSpec, treeGraphIndex]);

  const handleImportSubmit = async () => {
    if (!importInput.trim()) return;
    const trimmed = importInput.trim();
    const mode = trimmed.startsWith('{')
      ? 'ingame-json'
      : trimmed.startsWith('<')
        ? 'xml'
        : /pobb\.in/i.test(trimmed)
          ? 'pobbin'
          : 'code';
    const ok = await pobImportBuild({
      mode,
      input: trimmed,
      name: importName.trim() || undefined,
      activate: true,
    });
    if (ok) {
      setImportInput('');
      setImportName('');
      setShowImportBox(false);
    }
  };

  const handleCreateBuildSubmit = async () => {
    await pobCreateBuild({
      name: newBuildName.trim() || `${newBuildClass} Build`,
      className: newBuildClass,
      level: newBuildLevel,
      activate: true,
    });
    setNewBuildName('');
    setShowNewBuildBox(false);
  };

  const handleUnequipSlot = async (slot: string) => {
    if (!pobActiveBuild || !activeItemSet) return;
    const nextSlots = { ...activeItemSet.slots };
    delete nextSlots[slot];
    const nextDoc: PobBuildDocument = {
      ...pobActiveBuild,
      itemSets: pobActiveBuild.itemSets.map((s) =>
        s.id === activeItemSet.id ? { ...s, slots: nextSlots } : s,
      ),
    };
    await pobSaveBuild(nextDoc, { recalculate: true });
    showToast(`Cleared ${slot}`, 'info');
  };

  const handleAddSkillGroup = async () => {
    if (!pobActiveBuild || !newGemName.trim()) return;
    const nextGroup: PobSkillGroup = {
      label: newGemName.trim(),
      slot: '',
      enabled: true,
      includeInFullDps: true,
      mainActiveSkill: 1,
      gems: [
        {
          nameSpec: newGemName.trim(),
          level: Math.min(20, Math.max(1, Math.ceil(pobActiveBuild.level / 4))),
          quality: 0,
          enabled: true,
          count: 1,
        },
      ],
    };
    const nextGroups = [...pobActiveBuild.skillGroups, nextGroup];
    await pobSaveBuild(
      {
        ...pobActiveBuild,
        skillGroups: nextGroups,
        mainSocketGroup: pobActiveBuild.skillGroups.length === 0 ? 1 : pobActiveBuild.mainSocketGroup,
      },
      { recalculate: true },
    );
    setNewGemName('');
  };

  const handleAddSupportGem = async (groupIdx: number, gemName: string) => {
    if (!pobActiveBuild || !gemName.trim()) return;
    const nextGroups = pobActiveBuild.skillGroups.map((g, idx) =>
      idx === groupIdx
        ? {
            ...g,
            gems: [
              ...g.gems,
              {
                nameSpec: gemName.trim(),
                level: 20,
                quality: 0,
                enabled: true,
                count: 1,
              },
            ],
          }
        : g,
    );
    await pobSaveBuild({ ...pobActiveBuild, skillGroups: nextGroups }, { recalculate: true });
  };

  const handleToggleConfigFlag = async (key: string, value: boolean) => {
    if (!pobActiveBuild) return;
    const nextEntries = { ...pobActiveBuild.config.entries };
    if (value) nextEntries[key] = true;
    else delete nextEntries[key];
    await pobSaveBuild(
      { ...pobActiveBuild, config: { ...pobActiveBuild.config, entries: nextEntries } },
      { recalculate: true },
    );
  };

  const handleSaveSnapshot = async () => {
    if (!pobActiveBuild) return;
    const snap = await window.poetoolkit.pobSaveSnapshot(
      pobActiveBuild.id,
      snapshotLabel.trim() || undefined,
    );
    setSnapshotLabel('');
    setSnapshots((prev) => [snap, ...prev]);
    showToast(`Saved snapshot "${snap.label}"`, 'success');
  };

  const handleRestoreSnapshot = async (snapshotId: string) => {
    if (!pobActiveBuild) return;
    await window.poetoolkit.pobRestoreSnapshot(pobActiveBuild.id, snapshotId);
    showToast('Restored build snapshot', 'success');
  };

  const handleDeleteSnapshot = async (snapshotId: string) => {
    await window.poetoolkit.pobDeleteSnapshot(snapshotId);
    setSnapshots((prev) => prev.filter((s) => s.id !== snapshotId));
  };

  return (
    <div className="tool-workspace flex h-full flex-col gap-2.5 overflow-hidden text-xs">
      {/* TOP BUILD MANAGEMENT BAR */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800/90 bg-obsidian-900/92 px-2.5 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <select
            aria-label="Select saved PoB 2 build"
            value={pobActiveBuild?.id ?? ''}
            onChange={(e) => {
              if (e.target.value) void pobSelectBuild(e.target.value);
            }}
            className="max-w-[220px] truncate rounded-lg border border-amber-500/35 bg-obsidian-950 px-2 py-1 text-xs font-semibold text-amber-200 focus:outline-none"
          >
            {pobBuilds.length === 0 ? (
              <option value="">No saved builds yet</option>
            ) : (
              pobBuilds.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} (Lv {b.level} {b.ascendancyName !== 'None' ? b.ascendancyName : b.className})
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            onClick={() => {
              setShowNewBuildBox((v) => !v);
              setShowImportBox(false);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-obsidian-950 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:border-amber-500/50 hover:text-amber-200"
          >
            <Plus className="h-3 w-3" />
            New
          </button>

          <button
            type="button"
            onClick={() => {
              setShowImportBox((v) => !v);
              setShowNewBuildBox(false);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
          >
            <Download className="h-3 w-3" />
            Import
          </button>

          {pobActiveBuild && (
            <button
              type="button"
              disabled={pobBusy}
              onClick={() =>
                void pobSyncToBuildPlanner({
                  buildId: pobActiveBuild.id,
                  allSpecs: pobActiveBuild.treeSpecs.length > 1,
                })
              }
              title={
                pobActiveBuild.treeSpecs.length > 1
                  ? `Export all ${pobActiveBuild.treeSpecs.length} stages as .build files directly into PoE 2's BuildPlanner folder`
                  : "Export this build as a .build file directly into PoE 2's BuildPlanner folder"
              }
              className="inline-flex items-center gap-1 rounded-lg border border-sky-500/45 bg-sky-500/15 px-2 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50" {...desktopOnly}
            >
              <FolderSync className="h-3 w-3" />
              {pobActiveBuild.treeSpecs.length > 1
                ? `Sync ${pobActiveBuild.treeSpecs.length} Stages to Game`
                : 'Sync to Game'}
            </button>
          )}

          {pobActiveBuild && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowExportMenu((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-2 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/22"
              >
                <Upload className="h-3 w-3" />
                Export
              </button>
              {showExportMenu && (
                <div className="absolute left-0 z-30 mt-1 w-60 rounded-xl border border-zinc-700 bg-obsidian-950 p-1 shadow-2xl">
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      void pobSyncToBuildPlanner({
                        buildId: pobActiveBuild.id,
                        specIndex: pobActiveBuild.activeSpecIndex,
                      });
                    }}
                    className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] font-semibold text-sky-200 hover:bg-obsidian-850" {...desktopOnly}
                  >
                    <FolderSync className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    <span className="truncate">
                      Sync Stage ({activeSpec?.title ?? 'Default'}) to Game
                    </span>
                  </button>
                  {pobActiveBuild.treeSpecs.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowExportMenu(false);
                        void pobSyncToBuildPlanner({
                          buildId: pobActiveBuild.id,
                          allSpecs: true,
                        });
                      }}
                      className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] font-semibold text-sky-200 hover:bg-obsidian-850" {...desktopOnly}
                    >
                      <Layers className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                      Sync All {pobActiveBuild.treeSpecs.length} Stages to Game
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      void pobExportInGameBuildFile(pobActiveBuild.id, {
                        specIndex: pobActiveBuild.activeSpecIndex,
                      });
                    }}
                    className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] text-zinc-200 hover:bg-obsidian-850" {...desktopOnly}
                  >
                    <FileJson className="h-3 w-3 shrink-0 text-sky-400" />
                    Save .build File...
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      void pobExportBuild(
                        pobActiveBuild.id,
                        'ingame-json',
                        pobActiveBuild.activeSpecIndex,
                      );
                    }}
                    className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] text-zinc-200 hover:bg-obsidian-850"
                  >
                    <Copy className="h-3 w-3 shrink-0 text-sky-300" />
                    Copy .build JSON
                  </button>
                  <div className="my-1 border-t border-zinc-800" />
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      void pobExportBuild(pobActiveBuild.id, 'code');
                    }}
                    className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] text-zinc-200 hover:bg-obsidian-850"
                  >
                    <Copy className="h-3 w-3 shrink-0 text-amber-400" />
                    Copy PoB 2 Code
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      void pobExportBuild(pobActiveBuild.id, 'xml');
                    }}
                    className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] text-zinc-200 hover:bg-obsidian-850"
                  >
                    <Copy className="h-3 w-3 shrink-0 text-sky-400" />
                    Copy Raw XML
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      void pobExportBuildFile(pobActiveBuild.id);
                    }}
                    className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] text-zinc-200 hover:bg-obsidian-850" {...desktopOnly}
                  >
                    <FileUp className="h-3 w-3 shrink-0 text-zinc-400" />
                    Save .xml File...
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      void pobExportBuild(pobActiveBuild.id, 'pobbin');
                    }}
                    className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] text-emerald-200 hover:bg-obsidian-850" {...desktopOnly}
                  >
                    <Share2 className="h-3 w-3 shrink-0 text-emerald-400" />
                    Upload to pobb.in
                  </button>
                </div>
              )}
            </div>
          )}

          {pobActiveBuild && (
            <>
              <button
                type="button"
                title="Clone active build"
                onClick={() => void pobCloneBuild(pobActiveBuild.id)}
                className="rounded-lg border border-zinc-800 bg-obsidian-950 p-1 text-zinc-400 hover:border-zinc-600 hover:text-zinc-100"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Recalculate build with upstream Lua engine"
                disabled={pobBusy}
                onClick={() => void pobCalculateBuild(pobActiveBuild.id)}
                className="rounded-lg border border-zinc-800 bg-obsidian-950 p-1 text-zinc-400 hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-50"
              >
                {pobBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                title="Delete active build and remove its synced .build files"
                onClick={() => void pobDeleteBuild(pobActiveBuild.id)}
                className="rounded-lg border border-zinc-800 bg-obsidian-950 p-1 text-zinc-500 hover:border-red-500/40 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              'rounded-md border px-2 py-0.5 font-mono text-[10px]',
              pobRuntimeStatus.activeVersion
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-zinc-700 bg-obsidian-950 text-zinc-400',
            )}
            title={`Upstream PathOfBuilding-PoE2 runtime (${pobRuntimeStatus.workerState})`}
          >
            PoB {pobRuntimeStatus.activeVersion ? `v${pobRuntimeStatus.activeVersion}` : 'init'}
            {pobRuntimeStatus.activeTreeVersion ? ` · Tree ${pobRuntimeStatus.activeTreeVersion}` : ''}
          </span>

          <button
            type="button"
            onClick={() => setPobTreeOverlayOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25"
            title="Launch full-viewport translucent Passive Tree Overlay (Ctrl+Shift+T)" {...desktopOnly}
          >
            <Maximize2 className="h-3 w-3" />
            Tree Overlay
          </button>
        </div>
      </div>

      {/* INLINE IMPORT DRAWER */}
      {showImportBox && (
        <div className="space-y-2 rounded-xl border border-amber-500/35 bg-obsidian-900/95 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
              Import PoB 2 Build (Share Code, Raw XML, pobb.in Link, or .build JSON)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  void pobImportInGameBuildFile().then((ok) => ok && setShowImportBox(false))
                }
                className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/12 px-2 py-1 text-[10px] font-semibold text-sky-200 hover:bg-sky-500/22" {...desktopOnly}
              >
                <FileJson className="h-3 w-3" />
                Open .build File
              </button>
              <button
                type="button"
                onClick={() => void pobImportBuildFile().then((ok) => ok && setShowImportBox(false))}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-obsidian-950 px-2 py-1 text-[10px] text-zinc-200 hover:border-amber-500/50" {...desktopOnly}
              >
                <FileUp className="h-3 w-3" />
                Open .xml File
              </button>
            </div>
          </div>
          <div className="flex gap-2">
            <input
              aria-label="Imported build name"
              value={importName}
              onChange={(e) => setImportName(e.target.value)}
              placeholder="Optional build name..."
              className="w-52 rounded-lg border border-zinc-800 bg-obsidian-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-amber-500/50 focus:outline-none"
            />
            <input
              aria-label="Build import code or link"
              value={importInput}
              onChange={(e) => setImportInput(e.target.value)}
              placeholder="Paste https://pobb.in/..., PoB share code, <PathOfBuilding2> XML, or .build JSON..."
              className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-obsidian-950 px-2.5 py-1.5 font-mono text-[11px] text-zinc-100 focus:border-amber-500/50 focus:outline-none"
            />
            <button
              type="button"
              disabled={pobBusy || !importInput.trim()}
              onClick={() => void handleImportSubmit()}
              className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-obsidian-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {pobBusy ? 'Importing...' : 'Import'}
            </button>
          </div>
        </div>
      )}

      {/* INLINE CREATE NEW BUILD DRAWER */}
      {showNewBuildBox && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-700 bg-obsidian-900/95 p-3">
          <input
            aria-label="New build name"
            value={newBuildName}
            onChange={(e) => setNewBuildName(e.target.value)}
            placeholder="Build name (e.g. Lightning Arrow Deadeye)"
            className="min-w-[180px] flex-1 rounded-lg border border-zinc-800 bg-obsidian-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-amber-500/50 focus:outline-none"
          />
          <select
            aria-label="New build class"
            value={newBuildClass}
            onChange={(e) => setNewBuildClass(e.target.value)}
            className="rounded-lg border border-zinc-800 bg-obsidian-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none"
          >
            {POE2_CLASSES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1 text-[11px] text-zinc-400">
            Lv
            <input
              type="number"
              min={1}
              max={100}
              value={newBuildLevel}
              onChange={(e) => setNewBuildLevel(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
              className="w-14 rounded-lg border border-zinc-800 bg-obsidian-950 px-2 py-1 text-center font-mono text-xs text-zinc-100"
            />
          </label>
          <button
            type="button"
            disabled={pobBusy}
            onClick={() => void handleCreateBuildSubmit()}
            className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-obsidian-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            Create Build
          </button>
        </div>
      )}

      {/* EMPTY STATE */}
      {!pobActiveBuild ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-obsidian-900/45 p-8 text-center">
          <Sparkles className="h-9 w-9 text-amber-400/80" />
          <h3 className="mt-3 text-sm font-bold text-zinc-100">
            Built-In Path of Building (PoE 2)
          </h3>
          <p className="mt-1 max-w-md text-xs text-zinc-400">
            {desktopOnly.disabled ? 'Create a build or import XML or a share code. Demo estimates use level and skill group count.' : <>Import any PoB 2 share code, XML, or <span className="font-mono text-amber-300">pobb.in</span>{' '}
            link — or create a fresh build and assemble it from in-game copied items (Ctrl+C).
            Calculations run directly on upstream PathOfBuilding-PoE2 Lua scripts.</>}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => setShowImportBox(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-obsidian-950 hover:bg-amber-400"
            >
              <Download className="h-3.5 w-3.5" />
              Import Code / pobb.in
            </button>
            <button
              type="button"
              onClick={() => setShowNewBuildBox(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-obsidian-900 px-3.5 py-2 text-xs font-semibold text-zinc-100 hover:border-amber-500/50"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Blank Build
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* LIVE UPSTREAM LUA CALCULATION SUMMARY HEADER */}
          <div className="grid grid-cols-2 gap-1.5 @min-[34rem]/tool:grid-cols-5">
            <div className="rounded-xl border border-amber-500/25 bg-obsidian-900/90 px-2.5 py-1.5">
              <div className="flex items-center justify-between text-[9px] uppercase text-zinc-500">
                <span>Combined DPS</span>
                <Swords className="h-3 w-3 text-amber-400" />
              </div>
              <div className="font-mono text-sm font-extrabold text-amber-300">
                {pobActiveSummary
                  ? formatPobNumber(pobActiveSummary.combinedDps || pobActiveSummary.totalDps)
                  : '—'}
              </div>
              <div className="truncate text-[9px] text-zinc-400">
                {pobActiveSummary?.activeSkillName || 'No active skill'}
                {pobActiveSummary?.speed ? ` · ${pobActiveSummary.speed.toFixed(2)}/s` : ''}
              </div>
            </div>

            <div className="rounded-xl border border-emerald-500/25 bg-obsidian-900/90 px-2.5 py-1.5">
              <div className="flex items-center justify-between text-[9px] uppercase text-zinc-500">
                <span>Effective HP</span>
                <Shield className="h-3 w-3 text-emerald-400" />
              </div>
              <div className="font-mono text-sm font-extrabold text-emerald-300">
                {pobActiveSummary ? formatPobNumber(pobActiveSummary.ehp) : '—'}
              </div>
              <div className="font-mono text-[9px] text-zinc-400">
                {pobActiveSummary
                  ? `Life ${formatPobNumber(pobActiveSummary.life, 0)} · ES ${formatPobNumber(pobActiveSummary.energyShield, 0)}`
                  : '—'}
              </div>
            </div>

            <div className="rounded-xl border border-sky-500/25 bg-obsidian-900/90 px-2.5 py-1.5">
              <div className="flex items-center justify-between text-[9px] uppercase text-zinc-500">
                <span>Spirit (PoE 2)</span>
                <Sparkles className="h-3 w-3 text-sky-400" />
              </div>
              <div className="font-mono text-sm font-extrabold text-sky-300">
                {pobActiveSummary
                  ? `${pobActiveSummary.spiritUnreserved} / ${pobActiveSummary.spirit}`
                  : '—'}
              </div>
              <div className="font-mono text-[9px] text-zinc-400">
                {pobActiveSummary
                  ? `Arm ${formatPobNumber(pobActiveSummary.armour, 0)} · Eva ${formatPobNumber(pobActiveSummary.evasion, 0)}`
                  : '—'}
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800/90 bg-obsidian-900/90 px-2.5 py-1.5">
              <div className="text-[9px] uppercase text-zinc-500">Attributes</div>
              <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] font-bold">
                <span className="text-rose-300">{pobActiveSummary?.str ?? 0}</span>
                <span className="text-zinc-600">/</span>
                <span className="text-emerald-300">{pobActiveSummary?.dex ?? 0}</span>
                <span className="text-zinc-600">/</span>
                <span className="text-sky-300">{pobActiveSummary?.int ?? 0}</span>
              </div>
              <div className="text-[9px] text-zinc-500">Str / Dex / Int</div>
            </div>

            <div className="col-span-2 rounded-xl border border-zinc-800/90 bg-obsidian-900/90 px-2.5 py-1.5 @min-[34rem]/tool:col-span-1">
              <div className="flex items-center justify-between text-[9px] uppercase text-zinc-500">
                <span>Resistances</span>
                <Flame className="h-3 w-3 text-orange-400" />
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] font-bold">
                <span className="text-orange-300">{pobActiveSummary?.fireRes ?? 0}%</span>
                <span className="text-sky-300">{pobActiveSummary?.coldRes ?? 0}%</span>
                <span className="text-yellow-300">{pobActiveSummary?.lightningRes ?? 0}%</span>
                <span className="text-fuchsia-300">{pobActiveSummary?.chaosRes ?? 0}%</span>
              </div>
              <div className="text-[9px] text-zinc-500">Fire / Cold / Light / Chaos</div>
            </div>
          </div>

          {pobActiveSummary && pobActiveSummary.unmetRequirements.length > 0 && (
            <div className="flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1 text-[10px] text-red-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
              <span>Unmet requirements: {pobActiveSummary.unmetRequirements.join(', ')}</span>
            </div>
          )}

          {/* SUB-TABS NAVIGATION */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-1.5">
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'gear', label: `Gear (${Object.keys(activeItemSet?.slots ?? {}).length})`, icon: Shield },
                  {
                    id: 'tree',
                    label: `Passives (${activeSpec?.nodes.length ?? 0})`,
                    icon: GitBranch,
                  },
                  {
                    id: 'skills',
                    label: `Skills & Config (${pobActiveBuild.skillGroups.length})`,
                    icon: Sliders,
                  },
                  { id: 'migrate', label: 'Migrate Guide', icon: Compass },
                  { id: 'snapshots', label: 'Snapshots & Notes', icon: History },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = subTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSubTab(tab.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
                      active
                        ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
                        : 'text-zinc-400 hover:bg-obsidian-850 hover:text-zinc-100',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {pobActiveBuild.treeSpecs.length > 1 && (
                <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-obsidian-950 px-1.5 py-0.5">
                  <span className="text-[10px] text-zinc-400">Stage:</span>
                  <select
                    aria-label="Select build stage"
                    value={pobActiveBuild.activeSpecIndex}
                    onChange={(e) => {
                      const nextIdx = Number(e.target.value);
                      if (Number.isInteger(nextIdx) && nextIdx >= 0) {
                        void pobSaveBuild(
                          { ...pobActiveBuild, activeSpecIndex: nextIdx },
                          { recalculate: true },
                        );
                      }
                    }}
                    className="max-w-[140px] truncate bg-transparent text-[10px] font-semibold text-sky-200 focus:outline-none"
                  >
                    {pobActiveBuild.treeSpecs.map((spec, idx) => (
                      <option key={`${spec.title}-${idx}`} value={idx} className="bg-obsidian-950 text-zinc-100">
                        {spec.title || `Stage ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={pobBusy}
                    title={`Sync stage "${activeSpec?.title ?? 'Default'}" as a .build file to PoE 2`}
                    onClick={() =>
                      void pobSyncToBuildPlanner({
                        buildId: pobActiveBuild.id,
                        specIndex: pobActiveBuild.activeSpecIndex,
                      })
                    }
                    className="rounded border border-sky-500/40 bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50" {...desktopOnly}
                  >
                    Sync Stage
                  </button>
                </div>
              )}

              {characterLevel && characterLevel.level !== pobActiveBuild.level && (
                <button
                  type="button"
                  onClick={() =>
                    void pobUpdatePassives({
                      buildId: pobActiveBuild.id,
                      level: characterLevel.level,
                    })
                  }
                  className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/20"
                >
                  Sync Level → {characterLevel.level} ({characterLevel.className})
                </button>
              )}
            </div>
          </div>

          {/* SUB-TAB BODY */}
          <div className="min-h-0 flex-1 overflow-hidden">
            {/* 1. GEAR & ITEMS */}
            {subTab === 'gear' && (
              <div className="tool-workspace flex h-full flex-col gap-2 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-400">
                    Copy any item in PoE 2 (<kbd className="rounded bg-zinc-800 px-1 font-mono text-[10px] text-amber-300">Ctrl+C</kbd>) for live HUD deltas, or inspect prefixes &amp; suffixes below.
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setExpandAllGearStats((v) => !v);
                        setGearSlotExpansionOverride({});
                      }}
                      className="rounded-lg border border-zinc-700 bg-obsidian-950 px-2 py-1 text-[10px] font-semibold text-zinc-300 hover:border-amber-500/50 hover:text-amber-200"
                    >
                      {expandAllGearStats ? 'Compact View' : 'Show All Stats'}
                    </button>
                    <button
                      type="button"
                      disabled={pobBusy}
                      onClick={() => void pobEquipClipboardItem()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50" {...desktopOnly}
                    >
                      <ClipboardPaste className="h-3.5 w-3.5" />
                      Equip Copied Item (Auto-Slot)
                    </button>
                  </div>
                </div>

                {pasteItemSlot && (
                  <div className="space-y-1.5 rounded-xl border border-amber-500/40 bg-obsidian-900 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-amber-300">
                        Paste PoE 2 Item Text → {pasteItemSlot}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPasteItemSlot(null);
                          setPasteItemText('');
                        }}
                        className="text-[10px] text-zinc-400 hover:text-zinc-200"
                      >
                        Cancel
                      </button>
                    </div>
                    <textarea
                      aria-label="Copied item text"
                      rows={4}
                      value={pasteItemText}
                      onChange={(e) => setPasteItemText(e.target.value)}
                      placeholder="Paste Ctrl+C or Ctrl+Alt+C item text here..."
                      className="w-full rounded-lg border border-zinc-800 bg-obsidian-950 p-2 font-mono text-[10px] text-zinc-200 focus:border-amber-500/50 focus:outline-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={!pasteItemText.trim() || pobBusy}
                        onClick={() =>
                          void pobEquipItem({
                            buildId: pobActiveBuild.id,
                            slot: pasteItemSlot,
                            rawOrPobItemText: pasteItemText,
                          }).then(() => {
                            setPasteItemSlot(null);
                            setPasteItemText('');
                          })
                        }
                        className="rounded-lg bg-emerald-500 px-3 py-1 text-[11px] font-bold text-obsidian-950 hover:bg-emerald-400 disabled:opacity-50"
                      >
                        Equip &amp; Recalculate
                      </button>
                    </div>
                  </div>
                )}

                <div
                  className={cn(
                    'grid min-h-0 flex-1 gap-1.5 overflow-y-auto pr-1',
                    compactOverlay ? 'grid-cols-1' : 'grid-cols-1 @min-[42rem]/tool:grid-cols-2',
                  )}
                >
                  {POB_EQUIPMENT_SLOTS.map((slot) => {
                    const itemId = activeItemSet?.slots[slot];
                    const item = itemId ? itemsById.get(itemId) : undefined;
                    const parsed = item ? parsedItemsById.get(item.id) : undefined;
                    const rarityStyle = getRarityStyles(toItemRarity(parsed?.rarity ?? item?.rarity ?? 'Normal'));
                    const isExpanded = gearSlotExpansionOverride[slot] ?? expandAllGearStats;

                    return (
                      <div
                        key={slot}
                        className="flex flex-col rounded-xl border border-zinc-800/85 bg-obsidian-900/75 px-2.5 py-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
                                {slot}
                              </span>
                              {parsed?.itemLevel && (
                                <span className="rounded bg-obsidian-950 px-1 py-px font-mono text-[9px] text-zinc-400">
                                  iLvl {parsed.itemLevel}
                                </span>
                              )}
                              {parsed?.quality && parsed.quality > 0 && (
                                <span className="rounded bg-obsidian-950 px-1 py-px font-mono text-[9px] text-sky-300">
                                  Q{parsed.quality}%
                                </span>
                              )}
                              {parsed?.corrupted && (
                                <span className="rounded border border-rose-500/40 bg-rose-500/15 px-1 py-px text-[8.5px] font-bold uppercase text-rose-300">
                                  Corrupted
                                </span>
                              )}
                              {parsed && parsed.prefixes.length > 0 && (
                                <span
                                  title={`${parsed.prefixes.length} Prefix modifier(s)`}
                                  className="rounded border border-amber-500/35 bg-amber-500/12 px-1 py-px font-mono text-[8.5px] font-bold text-amber-300"
                                >
                                  {parsed.prefixes.length}P
                                </span>
                              )}
                              {parsed && parsed.suffixes.length > 0 && (
                                <span
                                  title={`${parsed.suffixes.length} Suffix modifier(s)`}
                                  className="rounded border border-purple-500/35 bg-purple-500/12 px-1 py-px font-mono text-[8.5px] font-bold text-purple-300"
                                >
                                  {parsed.suffixes.length}S
                                </span>
                              )}
                              {parsed && parsed.implicits.length > 0 && (
                                <span className="rounded border border-sky-500/35 bg-sky-500/12 px-1 py-px font-mono text-[8.5px] font-bold text-sky-300">
                                  {parsed.implicits.length} Imp
                                </span>
                              )}
                              {parsed && parsed.runes.length > 0 && (
                                <span className="rounded border border-emerald-500/35 bg-emerald-500/12 px-1 py-px font-mono text-[8.5px] font-bold text-emerald-300">
                                  {parsed.runes.length} Rune
                                </span>
                              )}
                            </div>
                            {item ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setGearSlotExpansionOverride((prev) => ({
                                    ...prev,
                                    [slot]: !isExpanded,
                                  }))
                                }
                                className="mt-0.5 flex w-full items-center gap-1 text-left"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-3 w-3 shrink-0 text-zinc-500" />
                                ) : (
                                  <ChevronRight className="h-3 w-3 shrink-0 text-zinc-500" />
                                )}
                                <div className="min-w-0">
                                  <div className={cn('truncate text-xs font-semibold', rarityStyle.text)}>
                                    {parsed?.name || item.name}
                                  </div>
                                  {(parsed?.baseType || item.baseType) &&
                                    (parsed?.baseType || item.baseType) !== (parsed?.name || item.name) && (
                                      <div className="truncate text-[10px] text-zinc-400">
                                        {parsed?.baseType || item.baseType}
                                      </div>
                                    )}
                                </div>
                              </button>
                            ) : (
                              <div className="text-[11px] italic text-zinc-600">Empty slot</div>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {item && (
                              <button
                                type="button"
                                onClick={() =>
                                  void window.poetoolkit
                                    .copyText(item.rawText)
                                    .then(() => showToast(`Copied ${item.name} text`, 'success'))
                                }
                                title={`Copy ${item.name} item text`}
                                className="rounded-md border border-zinc-800 bg-obsidian-950 p-1 text-zinc-400 hover:border-amber-500/50 hover:text-amber-200"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void pobEquipClipboardItem(slot)}
                              title={`Equip clipboard item directly into ${slot}`}
                              className="rounded-md border border-zinc-700 bg-obsidian-950 px-1.5 py-1 text-[10px] text-zinc-300 hover:border-emerald-500/50 hover:text-emerald-200" {...desktopOnly}
                            >
                              Clip
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPasteItemSlot(slot);
                                setPasteItemText('');
                              }}
                              title={`Paste item text into ${slot}`}
                              className="rounded-md border border-zinc-700 bg-obsidian-950 px-1.5 py-1 text-[10px] text-zinc-300 hover:border-amber-500/50 hover:text-amber-200"
                            >
                              Paste
                            </button>
                            {item && (
                              <button
                                type="button"
                                onClick={() => void handleUnequipSlot(slot)}
                                title={`Clear ${slot}`}
                                className="rounded-md border border-zinc-800 bg-obsidian-950 p-1 text-zinc-500 hover:border-red-500/40 hover:text-red-300"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        {item && parsed && isExpanded && <PobItemStatsBody details={parsed} />}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 2. EMBEDDED PASSIVE TREE + PLANNED PROGRESSION QUEUE */}
            {subTab === 'tree' && (
              <div className="tool-tree grid h-full grid-cols-12 gap-2 overflow-hidden">
                <div className="col-span-12 flex min-h-0 flex-col overflow-hidden rounded-xl border border-zinc-800 bg-obsidian-950/90 @min-[50rem]/tool:col-span-8">
                  <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-2.5 py-1.5">
                    <input
                      aria-label="Find passive skills"
                      value={treeSearch}
                      onChange={(e) => setTreeSearch(e.target.value)}
                      placeholder="Filter passive nodes or stats..."
                      className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-obsidian-900 px-2 py-1 text-[11px] text-zinc-100 focus:border-amber-500/50 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setPobTreeOverlayOpen(true)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[10px] font-semibold text-sky-200 hover:bg-sky-500/25" {...desktopOnly}
                    >
                      <Layers className="h-3 w-3" />
                      Full Overlay
                    </button>
                  </div>
                  <div className="min-h-0 flex-1">
                    {pobTreeLoading || !pobTreeGraph ? (
                      <div className="flex h-full items-center justify-center gap-2 text-xs text-zinc-400">
                        <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                        Loading upstream TreeData...
                      </div>
                    ) : (
                      <PassiveTreeCanvas
                        graph={pobTreeGraph}
                        ascendancyName={pobActiveBuild.ascendancyName}
                        allocatedNodes={activeSpec?.nodes ?? []}
                        plannedNodes={activeSpec?.plannedNodes ?? []}
                        weaponSet1Nodes={activeSpec?.weaponSet1Nodes ?? []}
                        weaponSet2Nodes={activeSpec?.weaponSet2Nodes ?? []}
                        rootNodeIds={rootNodeIds}
                        buildId={pobActiveBuild.id}
                        searchQuery={treeSearch}
                        focusTarget={treeFocus}
                        onCopyNodeName={(name) =>
                          void window.poetoolkit
                            .copyText(name)
                            .then(() => showToast(`Copied "${name}" for Ctrl+F`, 'success'))
                        }
                        onEditTree={(edit) => void pobEditPassiveTree(pobActiveBuild.id, edit)}
                      />
                    )}
                  </div>
                </div>

                {/* Planned Progression Queue Sidebar */}
                <div className="col-span-12 flex min-h-0 flex-col rounded-xl border border-zinc-800 bg-obsidian-900/80 p-2.5 @min-[50rem]/tool:col-span-4">
                  <div className="flex items-center justify-between border-b border-zinc-800 pb-1.5">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                      Next Passive Queue ({nextPlannedPreview.length})
                    </span>
                    {(activeSpec?.plannedNodes.length ?? 0) > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          void pobUpdatePassives({
                            buildId: pobActiveBuild.id,
                            plannedNodes: [],
                          })
                        }
                        className="text-[10px] text-zinc-500 hover:text-red-300"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-[10px] text-zinc-400">
                    Shift-click or right-click any node on the tree to queue it. The corner HUD
                    tracks these automatically on level-up.
                  </p>
                  <div className="mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
                    {nextPlannedPreview.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-zinc-800 p-3 text-center text-[10px] text-zinc-500">
                        No planned passives queued yet.
                      </div>
                    ) : (
                      nextPlannedPreview.map((entry) => (
                        <div
                          key={entry.nodeId}
                          className="flex items-center justify-between gap-1 rounded-lg border border-zinc-800 bg-obsidian-950/80 px-2 py-1.5"
                        >
                          <button
                            type="button"
                            onClick={() => setTreeFocus({ nodeId: entry.nodeId, nonce: Date.now() })}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-1">
                              <span className="font-mono text-[9px] font-bold text-sky-400">
                                #{entry.stepIndex}
                              </span>
                              <span className="truncate font-semibold text-zinc-200 hover:text-amber-200">
                                {entry.name}
                              </span>
                            </div>
                            {entry.stats[0] && (
                              <div className="truncate pl-4 text-[9px] text-zinc-500">
                                {entry.stats[0]}
                              </div>
                            )}
                          </button>
                          <button
                            type="button"
                            title="Copy node name for Ctrl+F"
                            onClick={() =>
                              void window.poetoolkit
                                .copyText(entry.name)
                                .then(() => showToast(`Copied "${entry.name}"`, 'success'))
                            }
                            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-amber-300"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Mark allocated"
                            onClick={() =>
                              void pobEditPassiveTree(pobActiveBuild.id, { allocate: [entry.nodeId] })
                            }
                            className="rounded p-1 text-emerald-400 hover:bg-emerald-500/20"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 3. SKILLS & CONFIG */}
            {subTab === 'skills' && (
              <div className="grid h-full grid-cols-12 gap-2.5 overflow-y-auto pr-1">
                <div className="col-span-12 space-y-2 @min-[50rem]/tool:col-span-7">
                  <div className="flex items-center gap-1.5">
                    <input
                      aria-label="Skill gem name"
                      value={newGemName}
                      onChange={(e) => setNewGemName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleAddSkillGroup();
                      }}
                      placeholder="Add active skill gem (e.g. Lightning Arrow, Spark)..."
                      className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-obsidian-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-amber-500/50 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={!newGemName.trim() || pobBusy}
                      onClick={() => void handleAddSkillGroup()}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Skill
                    </button>
                  </div>

                  {pobActiveBuild.skillGroups.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
                      No skills configured yet. Add a PoE 2 active skill gem above to calculate DPS.
                    </div>
                  ) : (
                    pobActiveBuild.skillGroups.map((group, gIdx) => {
                      const isMain = pobActiveBuild.mainSocketGroup === gIdx + 1;
                      return (
                        <div
                          key={gIdx}
                          className={cn(
                            'rounded-xl border p-2.5',
                            isMain
                              ? 'border-amber-500/45 bg-obsidian-900/95'
                              : 'border-zinc-800/80 bg-obsidian-900/65',
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <input
                                aria-label={`Enable skill group ${gIdx + 1}`}
                                type="checkbox"
                                checked={group.enabled}
                                onChange={(e) => {
                                  const next = pobActiveBuild.skillGroups.map((sg, i) =>
                                    i === gIdx ? { ...sg, enabled: e.target.checked } : sg,
                                  );
                                  void pobSaveBuild(
                                    { ...pobActiveBuild, skillGroups: next },
                                    { recalculate: true },
                                  );
                                }}
                                className="h-3.5 w-3.5 accent-amber-500"
                              />
                              <span className="font-bold text-zinc-100">
                                {group.label || group.gems[0]?.nameSpec || `Skill Group ${gIdx + 1}`}
                              </span>
                              {isMain && (
                                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">
                                  Main DPS
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1">
                              {!isMain && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void pobSaveBuild(
                                      { ...pobActiveBuild, mainSocketGroup: gIdx + 1 },
                                      { recalculate: true },
                                    )
                                  }
                                  className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-amber-500/50 hover:text-amber-200"
                                >
                                  Set Main
                                </button>
                              )}
                              <button
                                aria-label={`Remove skill group ${gIdx + 1}`}
                                type="button"
                                onClick={() => {
                                  const next = pobActiveBuild.skillGroups.filter((_, i) => i !== gIdx);
                                  void pobSaveBuild(
                                    {
                                      ...pobActiveBuild,
                                      skillGroups: next,
                                      mainSocketGroup: Math.max(
                                        1,
                                        Math.min(pobActiveBuild.mainSocketGroup, next.length || 1),
                                      ),
                                    },
                                    { recalculate: true },
                                  );
                                }}
                                className="rounded p-1 text-zinc-500 hover:text-red-300"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>

                          <div className="mt-2 space-y-1">
                            {group.gems.map((gem, gemIdx) => (
                              <div
                                key={gemIdx}
                                className="flex items-center justify-between gap-2 rounded-lg bg-obsidian-950/75 px-2 py-1 text-[11px]"
                              >
                                <label className="flex min-w-0 items-center gap-1.5">
                                  <input
                                    type="checkbox"
                                    checked={gem.enabled}
                                    onChange={(e) => {
                                      const next = pobActiveBuild.skillGroups.map((sg, i) =>
                                        i === gIdx
                                          ? {
                                              ...sg,
                                              gems: sg.gems.map((gm, j) =>
                                                j === gemIdx ? { ...gm, enabled: e.target.checked } : gm,
                                              ),
                                            }
                                          : sg,
                                      );
                                      void pobSaveBuild(
                                        { ...pobActiveBuild, skillGroups: next },
                                        { recalculate: true },
                                      );
                                    }}
                                    className="h-3 w-3 accent-amber-500"
                                  />
                                  <span className="truncate text-zinc-200">{gem.nameSpec}</span>
                                </label>
                                <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-zinc-400">
                                  <span>Lv {gem.level}</span>
                                  <span>Q{gem.quality}%</span>
                                </div>
                              </div>
                            ))}
                            <SupportGemAdder onAdd={(name) => void handleAddSupportGem(gIdx, name)} />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Combat & Environment Configuration */}
                <div className="col-span-12 space-y-2.5 rounded-xl border border-zinc-800 bg-obsidian-900/80 p-3 @min-[50rem]/tool:col-span-5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                    Combat &amp; Boss Configuration
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] text-zinc-400">Enemy Preset</label>
                    <select
                      aria-label="Enemy boss type"
                      value={pobActiveBuild.config.enemyIsBoss}
                      onChange={(e) =>
                        void pobSaveBuild(
                          {
                            ...pobActiveBuild,
                            config: {
                              ...pobActiveBuild.config,
                              enemyIsBoss: e.target.value as 'None' | 'Boss' | 'Pinnacle',
                            },
                          },
                          { recalculate: true },
                        )
                      }
                      className="w-full rounded-lg border border-zinc-700 bg-obsidian-950 px-2.5 py-1.5 text-xs text-zinc-100"
                    >
                      <option value="None">Standard Monster</option>
                      <option value="Boss">Map / Act Boss</option>
                      <option value="Pinnacle">Pinnacle Boss</option>
                    </select>
                  </div>

                  <div className="space-y-1.5 border-t border-zinc-800 pt-2">
                    {COMMON_CONFIG_TOGGLES.map((item) => (
                      <label
                        key={item.key}
                        className="flex cursor-pointer items-center justify-between rounded-lg bg-obsidian-950/60 px-2.5 py-1.5 text-[11px] text-zinc-200"
                      >
                        <span>{item.label}</span>
                        <input
                          type="checkbox"
                          checked={Boolean(pobActiveBuild.config.entries[item.key])}
                          onChange={(e) => void handleToggleConfigFlag(item.key, e.target.checked)}
                          className="h-3.5 w-3.5 accent-amber-500"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 4. STEP-BY-STEP BUILD MIGRATION GUIDE */}
            {subTab === 'migrate' && (
              <PobMigrationGuide
                targetBuild={pobActiveBuild}
                targetSummary={pobActiveSummary}
              />
            )}

            {/* 5. SNAPSHOTS & NOTES */}
            {subTab === 'snapshots' && (
              <div className="grid h-full grid-cols-12 gap-2.5 overflow-y-auto pr-1">
                <div className="col-span-12 space-y-2 rounded-xl border border-zinc-800 bg-obsidian-900/80 p-3 @min-[50rem]/tool:col-span-6">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                      Progression Snapshots
                    </span>
                    <span className="font-mono text-[10px] text-zinc-500">
                      {snapshots.length} saved
                    </span>
                  </div>

                  <div className="flex gap-1.5">
                    <input
                      aria-label="Snapshot name"
                      value={snapshotLabel}
                      onChange={(e) => setSnapshotLabel(e.target.value)}
                      placeholder={`Label (e.g. Act 3 - Lv ${pobActiveBuild.level})`}
                      className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-obsidian-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-amber-500/50 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveSnapshot()}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      Snapshot
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {snapshots.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-500">
                        Freeze checkpoints of your gear &amp; passive tree as you level.
                      </div>
                    ) : (
                      snapshots.map((snap) => (
                        <div
                          key={snap.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-obsidian-950/75 px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-zinc-200">{snap.label}</div>
                            <div className="font-mono text-[10px] text-zinc-500">
                              Lv {snap.level}
                              {snap.summary
                                ? ` · DPS ${formatPobNumber(snap.summary.combinedDps || snap.summary.totalDps)} · EHP ${formatPobNumber(snap.summary.ehp)}`
                                : ''}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={pobBusy}
                              title={`Export snapshot "${snap.label}" as a .build file directly into PoE 2's BuildPlanner folder`}
                              onClick={() =>
                                void pobSyncToBuildPlanner({
                                  buildId: pobActiveBuild.id,
                                  snapshotId: snap.id,
                                })
                              }
                              className="rounded border border-sky-500/40 bg-sky-500/12 px-2 py-0.5 text-[10px] font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50" {...desktopOnly}
                            >
                              Sync .build
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRestoreSnapshot(snap.id)}
                              className="rounded border border-emerald-500/40 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                            >
                              Restore
                            </button>
                            <button
                              aria-label={`Delete snapshot ${snap.label}`}
                              type="button"
                              onClick={() => void handleDeleteSnapshot(snap.id)}
                              className="rounded p-1 text-zinc-500 hover:text-red-300"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Build Identity & Notes */}
                <div className="col-span-12 flex flex-col gap-2 rounded-xl border border-zinc-800 bg-obsidian-900/80 p-3 @min-[50rem]/tool:col-span-6">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                    Character &amp; Build Notes
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <select
                      aria-label="Character class"
                      value={pobActiveBuild.className}
                      onChange={(e) =>
                        void pobUpdatePassives({
                          buildId: pobActiveBuild.id,
                          className: e.target.value,
                        })
                      }
                      className="rounded-lg border border-zinc-800 bg-obsidian-950 px-2 py-1 text-xs text-zinc-100"
                    >
                      {POE2_CLASSES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <input
                      aria-label="Ascendancy"
                      value={pobActiveBuild.ascendancyName}
                      onChange={(e) =>
                        void pobUpdatePassives({
                          buildId: pobActiveBuild.id,
                          ascendancyName: e.target.value || 'None',
                        })
                      }
                      placeholder="Ascendancy"
                      className="rounded-lg border border-zinc-800 bg-obsidian-950 px-2 py-1 text-xs text-zinc-100"
                    />
                    <input
                      aria-label="Character level"
                      type="number"
                      min={1}
                      max={100}
                      value={pobActiveBuild.level}
                      onChange={(e) =>
                        void pobUpdatePassives({
                          buildId: pobActiveBuild.id,
                          level: Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                        })
                      }
                      className="rounded-lg border border-zinc-800 bg-obsidian-950 px-2 py-1 font-mono text-xs text-zinc-100"
                    />
                  </div>
                  <textarea
                    aria-label="Build notes"
                    rows={8}
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    onBlur={() => {
                      if (notesDraft !== pobActiveBuild.notes) {
                        void pobSaveBuild(
                          { ...pobActiveBuild, notes: notesDraft },
                          { recalculate: false },
                        );
                      }
                    }}
                    placeholder="Leveling notes, gem swap reminders, crafting goals..."
                    className="min-h-[140px] flex-1 rounded-lg border border-zinc-800 bg-obsidian-950 p-2 text-xs text-zinc-200 focus:border-amber-500/50 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function SupportGemAdder({ onAdd }: { onAdd: (name: string) => void }) {
  const [val, setVal] = useState('');
  return (
    <div className="flex gap-1 pt-1">
      <input
        aria-label="Support gem name"
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && val.trim()) {
            onAdd(val.trim());
            setVal('');
          }
        }}
        placeholder="+ Add support gem..."
        className="min-w-0 flex-1 rounded-md border border-zinc-800 bg-obsidian-950 px-2 py-0.5 text-[10px] text-zinc-200 focus:border-amber-500/50 focus:outline-none"
      />
      <button
        type="button"
        disabled={!val.trim()}
        onClick={() => {
          if (!val.trim()) return;
          onAdd(val.trim());
          setVal('');
        }}
        className="rounded-md border border-zinc-700 bg-obsidian-950 px-2 py-0.5 text-[10px] text-zinc-300 hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-40"
      >
        Add
      </button>
    </div>
  );
}
