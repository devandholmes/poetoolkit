import { desktopOnly } from '../desktopOnly.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  FolderOpen,
  Layers,
  Loader2,
  PackageSearch,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Store,
  Trash2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  buildTabRowMapFromPublicSlots,
  compileItemSearchRegex,
  evaluateRegexAgainstStash,
  getStatsForSelectedBases,
  mergePublicTabOrder,
  parseTabOrderInput,
  POE2_BASE_ITEMS_CATALOG,
  POE2_ITEM_STATS_CATALOG,
  POE2_REGEX_MAX_LENGTH,
  POE2_SAMPLE_ITEMS,
  REGEX_SEARCH_PLUGIN,
  selectPluginConfig,
  suggestItemPresetName,
  testPoE2RegexMatch,
  type PoE2BaseItemEntry,
  type RegexTargetMode,
  type SavedRegexPreset,
  type SelectedStatRule,
} from '@poetoolkit/core';
import { useToolkitStore } from '../store/useToolkitStore.js';
import { cn } from '../lib/utils.js';
import { logUiAction } from '../lib/debug-log.js';

const QUICK_BASE_SUGGESTIONS = [
  'Any Boots',
  'Rattling Sceptre',
  'Dualstring Bow',
  'Attuned Wand',
  'Gothic Quarterstaff',
  'Stellar Amulet',
  'Breach Ring',
  'Heavy Belt',
  'Waystone',
  'Precursor Tablet',
];

const STAT_BY_ID = new Map(POE2_ITEM_STATS_CATALOG.map((s) => [s.id, s]));

export function RegexBuilderPanel() {
  const {
    settings,
    plugins,
    stashSnapshot,
    stashSyncing,
    stashDetectingAccount,
    stashRailScrollOffset,
    regexDraft,
    setActiveStashRegex,
    clearActiveStashRegex,
    setStashRailScrollOffset,
    setStashCalibrating,
    syncPublicStash,
    detectStashAccount,
    importStashSnapshotFile,
    clearStashSnapshot,
    updateStashSearchConfig,
    updatePluginConfig,
    updateRegexDraft,
    loadStarterRegexPresets,
    showToast,
  } = useToolkitStore();
  const regexCfg = selectPluginConfig(plugins, REGEX_SEARCH_PLUGIN);

  // Persisted draft state in Zustand -> NEVER resets when opening/closing the overlay!
  const {
    target,
    baseItems,
    selectedStats,
    baseQuery,
    statQuery,
    customIncludes,
    customExcludes,
    includeMode,
    manualRegex,
    presetName,
    presetTarget,
    editingPresetId,
  } = regexDraft;

  const baseInputRef = useRef<HTMLInputElement | null>(null);

  // Ephemeral UI-only state
  const [baseSuggestions, setBaseSuggestions] = useState<PoE2BaseItemEntry[]>(() =>
    POE2_BASE_ITEMS_CATALOG.filter((b) => QUICK_BASE_SUGGESTIONS.includes(b.name)),
  );
  const [baseDropdownOpen, setBaseDropdownOpen] = useState(false);
  const [stashSetupOpen, setStashSetupOpen] = useState(false);
  const [regexTesterOpen, setRegexTesterOpen] = useState(false);
  const [accountDraft, setAccountDraft] = useState(settings.stashSearch.accountName);
  const [tabOrderDraft, setTabOrderDraft] = useState(settings.stashSearch.tabOrder.join(', '));
  const [testSample, setTestSample] = useState(
    POE2_SAMPLE_ITEMS.find((s) => s.id === 'magic-sceptre')?.clipboardText ?? '',
  );

  useEffect(() => {
    setAccountDraft(settings.stashSearch.accountName);
  }, [settings.stashSearch.accountName]);

  useEffect(() => {
    setTabOrderDraft(settings.stashSearch.tabOrder.join(', '));
  }, [settings.stashSearch.tabOrder]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const input = baseInputRef.current;
      if (input && document.activeElement === document.body &&
          input.getBoundingClientRect().bottom < window.innerHeight) {
        input.focus({ preventScroll: true });
      }
    }, 50);
    return () => clearTimeout(timer);
  }, []);

  // Search curated + live official GGG Trade2 ~3,500 base item types as the user types
  useEffect(() => {
    let active = true;
    if (!baseQuery.trim()) {
      setBaseSuggestions(
        POE2_BASE_ITEMS_CATALOG.filter((b) => QUICK_BASE_SUGGESTIONS.includes(b.name)),
      );
      return;
    }
    setBaseSuggestions([]);
    void window.poetoolkit.searchBaseItems(baseQuery).then((rows) => {
      if (active) setBaseSuggestions(rows);
    }).catch(() => {
      if (active) {
        const query = baseQuery.trim().toLowerCase();
        setBaseSuggestions(POE2_BASE_ITEMS_CATALOG.filter(item => item.name.toLowerCase().includes(query)).slice(0, 20));
      }
    });
    return () => {
      active = false;
    };
  }, [baseQuery]);

  // Compile the structured Item + Stats builder into a PoE 2 Stash/Vendor regex
  const autoCompiled = useMemo(
    () =>
      compileItemSearchRegex({
        baseItems,
        selectedStats,
        customIncludes,
        customExcludes,
        includeMode,
      }),
    [baseItems, selectedStats, customIncludes, customExcludes, includeMode],
  );

  const activeRegex = manualRegex !== null ? manualRegex : autoCompiled.regex;
  const activeLength = activeRegex.length;
  const activeStatus: 'ok' | 'warning' | 'overflow' =
    activeLength > POE2_REGEX_MAX_LENGTH
      ? 'overflow'
      : activeLength >= 210
        ? 'warning'
        : 'ok';

  const suggestedName = useMemo(
    () => suggestItemPresetName(baseItems, selectedStats, customIncludes),
    [baseItems, selectedStats, customIncludes],
  );

  const testResult = useMemo(
    () => testPoE2RegexMatch(activeRegex, testSample),
    [activeRegex, testSample],
  );

  // Context-smart stats: prioritizes stats relevant to the chosen Base Item(s)!
  const { recommended: recommendedStats, other: otherStats } = useMemo(
    () => getStatsForSelectedBases(baseItems, statQuery),
    [baseItems, statQuery],
  );

  // Instant (<1ms) evaluation across all synced stash tabs -> drives right-side Stash Rail arrows!
  const stashEvaluation = useMemo(() => {
    if (!stashSnapshot || stashSnapshot.items.length === 0) return null;
    return evaluateRegexAgainstStash(activeRegex, stashSnapshot.items, settings.stashSearch.tabOrder, {
      scrollOffset: stashRailScrollOffset,
      maxVisibleRows: settings.stashSearch.rail.maxVisibleRows,
      tabRowMap: settings.stashSearch.tabRowMap,
      publicRowIndices: settings.stashSearch.publicRowIndices,
      publicTabOrder: settings.stashSearch.publicTabOrder,
    });
  }, [
    stashSnapshot,
    activeRegex,
    settings.stashSearch.tabOrder,
    settings.stashSearch.tabRowMap,
    settings.stashSearch.publicRowIndices,
    settings.stashSearch.publicTabOrder,
    stashRailScrollOffset,
    settings.stashSearch.rail.maxVisibleRows,
  ]);

  const hasPublicOnlyTabOrder = useMemo(() => {
    if (!stashSnapshot || stashSnapshot.tabs.length === 0) return false;
    if (settings.stashSearch.publicRowIndices.length > 0) return false;
    if (Object.keys(settings.stashSearch.tabRowMap).length > 0) return false;
    if (settings.stashSearch.tabOrder.length === 0) return false;
    const pubSet = new Set(stashSnapshot.tabs.map((t) => t.toLowerCase()));
    return settings.stashSearch.tabOrder.every((t) => pubSet.has(t.toLowerCase()));
  }, [
    stashSnapshot,
    settings.stashSearch.publicRowIndices,
    settings.stashSearch.tabOrder,
    settings.stashSearch.tabRowMap,
  ]);

  const orderedPublicTabs = useMemo(
    () => mergePublicTabOrder(settings.stashSearch.publicTabOrder, stashSnapshot?.tabs ?? []),
    [settings.stashSearch.publicTabOrder, stashSnapshot?.tabs],
  );

  const mappedPublicRows = useMemo(
    () => buildTabRowMapFromPublicSlots(settings.stashSearch.publicRowIndices, orderedPublicTabs),
    [settings.stashSearch.publicRowIndices, orderedPublicTabs],
  );

  useEffect(() => {
    if (target === 'stash' && stashSnapshot && stashSnapshot.items.length > 0 && activeRegex.trim()) {
      setActiveStashRegex(activeRegex);
    } else if (target === 'vendor' || !activeRegex.trim()) {
      clearActiveStashRegex();
    }
  }, [target, activeRegex, stashSnapshot, setActiveStashRegex, clearActiveStashRegex]);

  const sortedPresets = useMemo(() => {
    return [...settings.savedRegexPresets].sort((a, b) => {
      const aMatch = a.target === target || a.target === 'both' ? 1 : 0;
      const bMatch = b.target === target || b.target === 'both' ? 1 : 0;
      return Number(b.pinned) - Number(a.pinned) || bMatch - aMatch || b.createdAtMs - a.createdAtMs;
    });
  }, [settings.savedRegexPresets, target]);

  // ---- Step 1 Actions: Base Item Selection ----
  const addBaseItem = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    if (!baseItems.some((b) => b.toLowerCase() === clean.toLowerCase())) {
      updateRegexDraft({
        manualRegex: null,
        baseItems: [...baseItems, clean],
        baseQuery: '',
      });
    } else {
      updateRegexDraft({ baseQuery: '' });
    }
    setBaseDropdownOpen(false);
  };

  const removeBaseItem = (name: string) => {
    updateRegexDraft({
      manualRegex: null,
      baseItems: baseItems.filter((b) => b !== name),
    });
  };

  // ---- Step 2 Actions: Desired Stats Selection ----
  const toggleStat = (statId: string, defaultIntent: 'include' | 'exclude') => {
    const existing = selectedStats.find((s) => s.statId === statId);
    if (existing) {
      updateRegexDraft({
        manualRegex: null,
        selectedStats: selectedStats.filter((s) => s.statId !== statId),
      });
      return;
    }
    updateRegexDraft({
      manualRegex: null,
      selectedStats: [...selectedStats, { statId, intent: defaultIntent }],
    });
  };

  const updateStatMinValue = (statId: string, rawVal: string) => {
    const parsed = rawVal.trim() === '' ? undefined : Number(rawVal);
    updateRegexDraft({
      manualRegex: null,
      selectedStats: selectedStats.map((s) =>
        s.statId === statId
          ? { ...s, minValue: parsed !== undefined && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined }
          : s,
      ),
    });
  };

  const toggleStatIntent = (statId: string) => {
    updateRegexDraft({
      manualRegex: null,
      selectedStats: selectedStats.map((s) =>
        s.statId === statId
          ? { ...s, intent: s.intent === 'include' ? 'exclude' : 'include' }
          : s,
      ),
    });
  };

  const addCustomStatKeyword = (intent: 'include' | 'exclude') => {
    const clean = statQuery.trim();
    if (!clean) return;
    if (intent === 'include') {
      updateRegexDraft({
        manualRegex: null,
        customIncludes: customIncludes.includes(clean) ? customIncludes : [...customIncludes, clean],
        statQuery: '',
      });
    } else {
      updateRegexDraft({
        manualRegex: null,
        customExcludes: customExcludes.includes(clean) ? customExcludes : [...customExcludes, clean],
        statQuery: '',
      });
    }
  };

  // ---- Step 3 Actions: Save, Edit, Apply & Highlight ----
  const handleSaveOrUpdatePreset = async () => {
    const name = presetName.trim() || suggestedName;
    if (!activeRegex.trim()) {
      showToast('Pick a Base Item, Stat, or custom keyword before saving.', 'warn');
      return;
    }

    const inferredCategory = baseItems.some((b) => b.toLowerCase().includes('waystone'))
      ? ('waystones' as const)
      : baseItems.some((b) => b.toLowerCase().includes('tablet') || b.toLowerCase().includes('precursor'))
        ? ('tablets' as const)
        : ('vendor-stash' as const);

    if (editingPresetId) {
      const existing = settings.savedRegexPresets.find((p) => p.id === editingPresetId);
      const updated = await window.poetoolkit.updateRegexPreset({
        id: editingPresetId,
        name,
        category: inferredCategory,
        target: presetTarget,
        regex: activeRegex,
        baseItems,
        selectedStats,
        customIncludes,
        customExcludes,
        includeMode,
        pinned: existing?.pinned ?? false,
        createdAtMs: existing?.createdAtMs ?? Date.now(),
      });
      useToolkitStore.setState({ settings: updated });
      updateRegexDraft({ editingPresetId: null, presetName: '' });
      showToast(`Updated preset "${name}"`, 'success');
      return;
    }

    const updated = await window.poetoolkit.saveRegexPreset({
      name,
      category: inferredCategory,
      target: presetTarget,
      regex: activeRegex,
      baseItems,
      selectedStats,
      customIncludes,
      customExcludes,
      includeMode,
      pinned: false,
    });
    useToolkitStore.setState({ settings: updated });
    updateRegexDraft({ presetName: '' });
    showToast(`Saved preset "${name}"`, 'success');
  };

  const applyPreset = (preset: SavedRegexPreset, forEdit = false) => {
    const hasStructured =
      (preset.baseItems && preset.baseItems.length > 0) ||
      (preset.selectedStats && preset.selectedStats.length > 0);
    updateRegexDraft({
      target: preset.target === 'vendor' ? 'vendor' : preset.target === 'stash' ? 'stash' : target,
      baseItems: preset.baseItems ?? [],
      selectedStats: preset.selectedStats ?? [],
      customIncludes: preset.customIncludes,
      customExcludes: preset.customExcludes,
      includeMode: preset.includeMode,
      manualRegex: hasStructured ? null : preset.regex,
      ...(forEdit
        ? {
            editingPresetId: preset.id,
            presetName: preset.name,
            presetTarget: preset.target ?? 'both',
          }
        : { editingPresetId: null }),
    });
    showToast(
      forEdit ? `Editing "${preset.name}" — adjust item/stats and click Update` : `Loaded "${preset.name}"`,
      'info',
    );
  };

  const applyAndSendPreset = async (preset: SavedRegexPreset) => {
    logUiAction('regexPanel:presetSendClick', {
      presetId: preset.id,
      name: preset.name,
      target: preset.target,
      regex: preset.regex,
    });
    applyPreset(preset, false);
    if (preset.target !== 'vendor' && stashSnapshot && stashSnapshot.items.length > 0) {
      setActiveStashRegex(preset.regex);
    }
    const res = await window.poetoolkit.sendRegexToGame(preset.regex);
    const dest = preset.target === 'vendor' || target === 'vendor' ? 'Vendor' : 'Stash';
    showToast(
      res.ok ? `Highlighted "${preset.name}" in PoE 2 ${dest}!` : res.error || 'Failed to send regex',
      res.ok ? 'success' : 'warn',
    );
  };

  const handleSaveTabOrder = async () => {
    const parsed = parseTabOrderInput(tabOrderDraft);
    await updateStashSearchConfig({ tabOrder: parsed });
    showToast(`Saved ${parsed.length} stash tab row(s) (non-public + public)`, 'success');
  };

  const progressPct = Math.min(100, Math.round((activeLength / POE2_REGEX_MAX_LENGTH) * 100));

  const renderStatButton = (stat: (typeof POE2_ITEM_STATS_CATALOG)[number]) => {
    const activeRule = selectedStats.find((s) => s.statId === stat.id);
    const isInc = activeRule?.intent === 'include';
    const isExc = activeRule?.intent === 'exclude';

    return (
      <button
        key={stat.id}
        onClick={() => toggleStat(stat.id, stat.defaultIntent)}
        title={stat.description}
        className={cn(
          'flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-1.5 text-left transition',
          isExc
            ? 'border-red-500/60 bg-red-500/15 text-red-100'
            : isInc
              ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-100'
              : 'border-zinc-800/90 bg-obsidian-950/65 text-zinc-300 hover:border-amber-500/45 hover:text-zinc-100',
        )}
      >
        <div className="min-w-0">
          <div className="truncate text-[11px] font-semibold">{stat.label}</div>
          <div className="truncate text-[9px] text-zinc-500">{stat.description}</div>
        </div>
        <span
          className={cn(
            'shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase',
            isExc
              ? 'bg-red-500/30 text-red-200'
              : isInc
                ? 'bg-emerald-500/30 text-emerald-200'
                : 'bg-zinc-800/90 text-zinc-400',
          )}
        >
          {isExc ? 'EXCL' : isInc ? 'ON' : stat.supportsMin ? '≥' : '+'}
        </span>
      </button>
    );
  };

  return (
    <div className="tool-workspace flex h-full flex-col gap-2 overflow-hidden">
      {/* TOP BAR: Dual Target + Active Regex Preview + Highlight Button */}
      <div className="rounded-xl border border-zinc-800/90 bg-obsidian-900/95 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-zinc-800 bg-obsidian-950 p-0.5 text-[11px]">
              <button
                aria-pressed={target === 'vendor'}
                onClick={() => updateRegexDraft({ target: 'vendor', presetTarget: 'vendor' })}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 font-semibold transition',
                  target === 'vendor'
                    ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/45'
                    : 'text-zinc-400 hover:text-zinc-200',
                )}
              >
                <Store className="h-3 w-3" />
                NPC Vendor
              </button>
              <button
                aria-pressed={target === 'stash'}
                onClick={() => updateRegexDraft({ target: 'stash', presetTarget: 'stash' })}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 font-semibold transition',
                  target === 'stash'
                    ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/45'
                    : 'text-zinc-400 hover:text-zinc-200',
                )}
              >
                <Archive className="h-3 w-3" />
                Stash
              </button>
            </div>

            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                activeStatus === 'overflow'
                  ? 'bg-red-500/20 text-red-300'
                  : activeStatus === 'warning'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-emerald-500/15 text-emerald-300',
              )}
            >
              {activeLength} / {POE2_REGEX_MAX_LENGTH}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => {
                updateRegexDraft({
                  baseItems: [],
                  selectedStats: [],
                  baseQuery: '',
                  statQuery: '',
                  customIncludes: [],
                  customExcludes: [],
                  manualRegex: null,
                  editingPresetId: null,
                  presetName: '',
                });
                clearActiveStashRegex();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-obsidian-850 px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200"
            >
              <RotateCcw className="h-3 w-3" />
              Clear
            </button>
            <button
              disabled={!activeRegex.trim() || activeStatus === 'overflow'}
              onClick={async () => {
                await window.poetoolkit.copyText(activeRegex);
                showToast('Copied regex! Press Ctrl+F then Ctrl+V in PoE 2.', 'success');
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy
            </button>
            <button
              disabled={!activeRegex.trim() || activeStatus === 'overflow'}
              onClick={async () => {
                logUiAction('regexPanel:sendToGameClick', { target, regex: activeRegex });
                if (target === 'stash' && stashSnapshot && stashSnapshot.items.length > 0) {
                  setActiveStashRegex(activeRegex);
                }
                const res = await window.poetoolkit.sendRegexToGame(activeRegex);
                const matchSuffix =
                  target === 'stash' && stashEvaluation && stashEvaluation.totalMatches > 0
                    ? ` · Highlighting ${stashEvaluation.matchingTabs.length + stashEvaluation.unmappedMatchingTabs.length} tab(s)`
                    : '';
                showToast(
                  res.ok
                    ? target === 'vendor'
                      ? 'Highlighted matching items in PoE 2 Vendor!'
                      : `Sent to PoE 2 Stash search${matchSuffix}`
                    : res.error || 'Failed to send regex',
                  res.ok ? 'success' : 'warn',
                );
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1 text-xs font-bold text-obsidian-950 hover:bg-emerald-400 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              {target === 'vendor' ? 'Highlight in Vendor' : 'Send to Stash'}
            </button>
          </div>
        </div>

        {/* Live Editable Regex Output + 250-char progress bar */}
        <div className="mt-2 flex items-center gap-2">
          <input
            aria-label="Stash search expression"
            type="text"
            value={activeRegex}
            onChange={(e) => updateRegexDraft({ manualRegex: e.target.value })}
            placeholder="Choose filters below or type a regex"
            className="min-w-0 flex-1 rounded-lg border border-zinc-700/80 bg-obsidian-950 px-2.5 py-1.5 font-mono text-xs text-amber-200 placeholder:text-zinc-600 focus:border-amber-500/60 focus:outline-none"
          />
        </div>
        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            style={{ width: `${progressPct}%` }}
            className={cn(
              'h-full transition-all duration-200',
              activeStatus === 'overflow'
                ? 'bg-red-500'
                : activeStatus === 'warning'
                  ? 'bg-amber-400'
                  : 'bg-emerald-400',
            )}
          />
        </div>

        {/* Context Bar: Vendor Auto-Bar vs Stash Tab Arrows */}
        {target === 'vendor' ? (
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-950/20 px-2.5 py-1 text-[10px]">
            <span className="text-emerald-200">
              <strong>1. Pick Base Item → 2. Click Stats → 3. Save Preset or Highlight in Vendor.</strong>{' '}
              Your search stays saved when closing/reopening!
            </span>
            <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 font-medium text-zinc-200">
              <input
                type="checkbox"
                checked={regexCfg.autoShowTownPresetBar}
                onChange={(e) =>
                  void updatePluginConfig(REGEX_SEARCH_PLUGIN.manifest.id, {
                    autoShowTownPresetBar: e.target.checked,
                  })
                }
                className="accent-emerald-500"
              />
              Auto-Show Town Quick Bar
            </label>
          </div>
        ) : (
          <>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800/90 bg-obsidian-950/80 px-2.5 py-1">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[10px]">
                <Layers className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                {!stashSnapshot || stashSnapshot.items.length === 0 ? (
                  <span className="text-zinc-400">
                    <strong className="text-zinc-200">Stash Tab Arrows:</strong> Sync Public tabs to highlight matching right-side tabs.
                  </span>
                ) : stashEvaluation && stashEvaluation.totalMatches > 0 ? (
                  <>
                    <span className="font-semibold text-emerald-300">
                      Found {stashEvaluation.totalMatches}:
                    </span>
                    {[...stashEvaluation.matchingTabs, ...stashEvaluation.unmappedMatchingTabs]
                      .slice(0, 6)
                      .map((tab) => {
                        const isMapped = tab.tabIndex >= 0;
                        return (
                          <button
                            key={tab.tabName}
                            onClick={() => {
                              if (!isMapped || hasPublicOnlyTabOrder) setStashCalibrating(true);
                            }}
                            title={
                              isMapped
                                ? `Row ${tab.tabIndex + 1}\n${tab.sampleItems.join('\n')}`
                                : `Click to mark "${tab.tabName}" Public row in Align Rail`
                            }
                            className={cn(
                              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold transition',
                              isMapped
                                ? 'border-amber-400/55 bg-amber-500/15 text-amber-200'
                                : 'border-sky-400/55 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25',
                            )}
                          >
                            <span>
                              {isMapped ? `◀ ${tab.tabName} (R${tab.tabIndex + 1})` : `${tab.tabName} (mark row)`}
                            </span>
                            <span className="rounded bg-obsidian-950/60 px-1 text-[9px] text-amber-100">
                              {tab.matchCount}
                            </span>
                          </button>
                        );
                      })}
                  </>
                ) : (
                  <span className="text-zinc-500">
                    No matching items in synced stash ({stashSnapshot.items.length} items) — arrows hidden
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {!settings.stashSearch.accountName && (
                  <button
                    disabled={stashDetectingAccount}
                    onClick={() => void detectStashAccount(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50" {...desktopOnly}
                  >
                    {stashDetectingAccount ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    Auto-Detect
                  </button>
                )}
                {stashSnapshot && stashSnapshot.items.length > 0 && (
                  <button
                    onClick={() =>
                      void updatePluginConfig(REGEX_SEARCH_PLUGIN.manifest.id, {
                        showStashOverlayArrows: !regexCfg.showStashOverlayArrows,
                      })
                    }
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold',
                      regexCfg.showStashOverlayArrows
                        ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                        : 'border-zinc-700 bg-obsidian-900 text-zinc-400',
                    )}
                  >
                    {regexCfg.showStashOverlayArrows ? (
                      <Eye className="h-3 w-3" />
                    ) : (
                      <EyeOff className="h-3 w-3" />
                    )}
                    Arrows
                  </button>
                )}
                <button
                  onClick={() => setStashCalibrating(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-obsidian-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:border-amber-500/45 hover:text-amber-200"
                >
                  <Crosshair className="h-3 w-3" />
                  Align Rail
                </button>
                <button
                  onClick={() => setStashSetupOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-obsidian-900 px-2 py-0.5 text-[10px] font-semibold text-zinc-200 hover:border-amber-500/40"
                >
                  {stashSetupOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  {stashSnapshot && stashSnapshot.items.length > 0 ? 'Stash Sync' : 'Setup'}
                </button>
              </div>
            </div>

            {stashSetupOpen && (
              <div className="mt-1.5 space-y-2 rounded-lg border border-amber-500/30 bg-obsidian-950/90 p-2.5 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    aria-label="Public stash account"
                    type="text"
                    value={accountDraft}
                    onChange={(e) => setAccountDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void syncPublicStash(accountDraft);
                    }}
                    placeholder="PoE 2 Account Name (e.g. ExileName#1234)"
                    className="min-w-[170px] flex-1 rounded-md border border-zinc-700 bg-obsidian-900 px-2.5 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500/50 focus:outline-none"
                  />
                  <button
                    disabled={stashDetectingAccount}
                    onClick={() => void detectStashAccount(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-500/45 bg-amber-500/12 px-2 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40" {...desktopOnly}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Auto-Detect
                  </button>
                  <button
                    disabled={stashSyncing || !accountDraft.trim()}
                    onClick={() => void syncPublicStash(accountDraft)}
                    className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-2.5 py-1 text-xs font-semibold text-amber-200 ring-1 ring-amber-500/40 hover:bg-amber-500/30 disabled:opacity-40"
                  >
                    {stashSyncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                    Sync ({settings.league})
                  </button>
                  <button
                    onClick={() => void importStashSnapshotFile()}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-obsidian-900 px-2 py-1 text-xs text-zinc-300" {...desktopOnly}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    JSON
                  </button>
                  {stashSnapshot && (
                    <button
                      onClick={() => void clearStashSnapshot()}
                      className="rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 hover:text-red-300"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {orderedPublicTabs.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800/90 bg-obsidian-900/70 p-1.5">
                    <div className="flex flex-wrap items-center gap-1 text-[10px]">
                      <span className="font-semibold text-zinc-300">Public Tabs:</span>
                      {orderedPublicTabs.map((tabName, idx) => {
                        const rowIdx = mappedPublicRows[tabName];
                        return (
                          <span
                            key={tabName}
                            className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-obsidian-950 px-1.5 py-0.5 text-zinc-200"
                          >
                            <span className="text-zinc-500">{idx + 1}.</span>
                            <span>{tabName}</span>
                            <span className="font-mono text-[9px] text-amber-300">
                              {rowIdx !== undefined ? `R${rowIdx + 1}` : 'unmarked'}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                    <button
                      onClick={() => setStashCalibrating(true)}
                      className="inline-flex items-center gap-1 rounded border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200"
                    >
                      <Crosshair className="h-3 w-3" />
                      Mark Public / Non-Public
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    aria-label="Stash tab order"
                    type="text"
                    value={tabOrderDraft}
                    onChange={(e) => setTabOrderDraft(e.target.value)}
                    placeholder="Optional full tab list (incl. non-public or '-'): Cur, Gem, Aug, ..., Trade1"
                    className="min-w-[200px] flex-1 rounded-md border border-zinc-700 bg-obsidian-900 px-2 py-1 font-mono text-[10px] text-zinc-200 focus:border-amber-500/50 focus:outline-none"
                  />
                  <button
                    onClick={() => void handleSaveTabOrder()}
                    className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-200"
                  >
                    Save List
                  </button>
                  <div className="flex items-center gap-1 rounded-md border border-zinc-800 bg-obsidian-900 px-2 py-0.5 text-[10px] text-zinc-400">
                    <span>Scroll:</span>
                    <button onClick={() => setStashRailScrollOffset(stashRailScrollOffset - 1)} className="px-1 text-zinc-200">−</button>
                    <span className="font-mono text-amber-200">{stashRailScrollOffset}</span>
                    <button onClick={() => setStashRailScrollOffset(stashRailScrollOffset + 1)} className="px-1 text-zinc-200">+</button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* MAIN 2-COLUMN BUILDER: Left = Step 1 Base Item + Step 2 Stats | Right = Step 3 Presets */}
      <div className="tool-split grid min-h-0 flex-1 grid-cols-12 gap-2.5">
        {/* LEFT COLUMN: 2-Step Visual Item & Stat Builder */}
        <div className="col-span-7 flex min-h-0 flex-col gap-2 overflow-hidden">
          {/* STEP 1: SEARCH & PICK BASE ITEM OR SLOT */}
          <div className="rounded-xl border border-zinc-800/90 bg-obsidian-900/92 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-amber-500/20 text-[10px] font-black text-amber-300">
                  1
                </span>
                <PackageSearch className="h-3.5 w-3.5 text-amber-400" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-200">
                  Base Item or Slot
                </span>
                <span className="text-[10px] text-zinc-500">(optional)</span>
              </div>
              {baseItems.length > 0 && (
                <button
                  onClick={() => updateRegexDraft({ manualRegex: null, baseItems: [] })}
                  className="text-[10px] text-zinc-500 hover:text-zinc-200"
                >
                  Clear item
                </button>
              )}
            </div>

            <div className="relative mt-1.5"
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setBaseDropdownOpen(false);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && baseDropdownOpen && baseQuery.trim()) {
                  event.stopPropagation();
                  baseInputRef.current?.focus();
                  setBaseDropdownOpen(false);
                }
              }}>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  aria-label="Find base items"
                  ref={baseInputRef}
                  type="text"
                  value={baseQuery}
                  onFocus={() => setBaseDropdownOpen(true)}
                  onChange={(e) => {
                    updateRegexDraft({ baseQuery: e.target.value });
                    setBaseDropdownOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (!e.nativeEvent.isComposing && e.key === 'Enter' && baseQuery.trim()) {
                      e.preventDefault();
                      addBaseItem(baseSuggestions[0]?.name ?? baseQuery.trim());
                    }
                  }}
                  placeholder="Search any PoE 2 base item (e.g. Rattling Sceptre, Boots, Dualstring Bow, Stellar Amulet)..."
                  className="w-full rounded-lg border border-zinc-700/80 bg-obsidian-950 py-1.5 pr-7 pl-8 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500/60 focus:outline-none"
                />
                {baseQuery && (
                  <button
                    aria-label="Clear base item search"
                    onClick={() => { updateRegexDraft({ baseQuery: '' }); baseInputRef.current?.focus(); }}
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Searchable Base Item Autocomplete Dropdown */}
              {baseDropdownOpen && baseQuery.trim().length > 0 && (
                <div className="relative z-30 mt-1 max-h-48 overflow-y-auto rounded-lg border border-amber-500/40 bg-obsidian-950/98 p-1 shadow-2xl">
                  {baseSuggestions.length > 0 ? (
                    baseSuggestions.map((entry) => (
                      <button
                        key={entry.name}
                        onClick={() => { baseInputRef.current?.focus(); addBaseItem(entry.name); }}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-amber-500/15"
                      >
                        <span className="font-semibold text-zinc-100">{entry.name}</span>
                        <span className="truncate text-[10px] text-zinc-400">
                          {entry.hint ?? entry.slot}
                        </span>
                      </button>
                    ))
                  ) : (
                    <button
                      onClick={() => { baseInputRef.current?.focus(); addBaseItem(baseQuery); }}
                      className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs text-amber-200 hover:bg-amber-500/15"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add “{baseQuery.trim()}” as base item
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Selected Base Items OR Quick Popular Base Chips */}
            <div className="mt-1.5 flex flex-wrap gap-1">
              {baseItems.map((name) => (
                <button
                  aria-label={`Remove ${name}`}
                  key={name}
                  onClick={() => removeBaseItem(name)}
                  className="inline-flex items-center gap-1 rounded-full border border-amber-400/60 bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-100 hover:bg-amber-500/30"
                >
                  <span>{name}</span>
                  <X className="h-2.5 w-2.5" />
                </button>
              ))}
              {baseItems.length === 0 &&
                QUICK_BASE_SUGGESTIONS.slice(0, 8).map((name) => (
                  <button
                    key={name}
                    onClick={() => addBaseItem(name)}
                    className="rounded-full border border-zinc-800 bg-obsidian-950/75 px-2 py-0.5 text-[10px] text-zinc-400 transition hover:border-amber-500/45 hover:text-amber-200"
                  >
                    + {name.replace(/^Any\s+/i, '')}
                  </button>
                ))}
            </div>
          </div>

          {/* STEP 2: SELECT DESIRED STATS (CONTEXT-AWARE + OPTIONAL MIN >= VALUE) */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-zinc-800/90 bg-obsidian-900/92 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/20 text-[10px] font-black text-emerald-300">
                  2
                </span>
                <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-200">
                  Desired Stats
                </span>
              </div>

              <button
                onClick={() =>
                  updateRegexDraft({
                    manualRegex: null,
                    includeMode: includeMode === 'and' ? 'or' : 'and',
                  })
                }
                className="rounded-md border border-zinc-700 bg-obsidian-950 px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:border-amber-500/40"
                title="AND requires every selected stat; OR matches items having ANY selected stat"
              >
                Match:{' '}
                <strong className="text-amber-300">
                  {includeMode === 'and' ? 'ALL Stats (AND)' : 'ANY Stat (OR)'}
                </strong>
              </button>
            </div>

            {/* Stat Filter / Custom Keyword Bar */}
            <div className="mt-1.5 flex items-center gap-1">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  aria-label="Find stats"
                  type="text"
                  value={statQuery}
                  onChange={(e) => updateRegexDraft({ statQuery: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && statQuery.trim()) {
                      e.preventDefault();
                      addCustomStatKeyword('include');
                    }
                  }}
                  placeholder="Filter stats (e.g. spirit, movement, minion, life) or Enter to add custom..."
                  className="w-full rounded-lg border border-zinc-700/80 bg-obsidian-950 py-1 pr-2 pl-8 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500/60 focus:outline-none"
                />
              </div>
              {statQuery.trim() && (
                <>
                  <button
                    onClick={() => addCustomStatKeyword('include')}
                    className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-200"
                  >
                    + Must Have
                  </button>
                  <button
                    onClick={() => addCustomStatKeyword('exclude')}
                    className="rounded-lg border border-red-500/40 bg-red-500/15 px-2 py-1 text-[10px] font-semibold text-red-200"
                  >
                    ! Exclude
                  </button>
                </>
              )}
            </div>

            {/* Active Selected Stat Rules with inline >= Min Value & Include/Exclude flip! */}
            {(selectedStats.length > 0 || customIncludes.length > 0 || customExcludes.length > 0) && (
              <div className="mt-1.5 flex flex-wrap gap-1.5 rounded-lg border border-zinc-800/80 bg-obsidian-950/75 p-1.5">
                {selectedStats.map((rule: SelectedStatRule) => {
                  const def = STAT_BY_ID.get(rule.statId);
                  if (!def) return null;
                  const isExc = rule.intent === 'exclude';
                  return (
                    <div
                      key={rule.statId}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px]',
                        isExc
                          ? 'border-red-500/50 bg-red-500/15 text-red-100'
                          : 'border-emerald-500/50 bg-emerald-500/15 text-emerald-100',
                      )}
                    >
                      <button
                        onClick={() => toggleStatIntent(rule.statId)}
                        title="Click to flip between Must Have (+) and Exclude (!)"
                        className={cn(
                          'rounded px-1 font-mono text-[10px] font-black',
                          isExc ? 'bg-red-500/35 text-red-200' : 'bg-emerald-500/35 text-emerald-200',
                        )}
                      >
                        {isExc ? '!' : '+'}
                      </button>
                      <span className="font-semibold">{def.label}</span>
                      {def.supportsMin && !isExc && (
                        <span className="inline-flex items-center gap-0.5 text-zinc-300">
                          <span>≥</span>
                          <input
                            type="number"
                            min={1}
                            value={rule.minValue ?? ''}
                            onChange={(e) => updateStatMinValue(rule.statId, e.target.value)}
                            placeholder={def.minPlaceholder ?? 'any'}
                            aria-label={`Minimum ${def.label}`}
                            className="w-11 rounded border border-zinc-700 bg-obsidian-950 px-1 py-0 text-center font-mono text-[10px] text-amber-200 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
                          />
                          {def.minUnit && <span className="text-[9px] text-zinc-400">{def.minUnit}</span>}
                        </span>
                      )}
                      <button
                        aria-label={`Remove stat ${def.label}`}
                        onClick={() => toggleStat(rule.statId, def.defaultIntent)}
                        className="ml-0.5 text-zinc-400 hover:text-white"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}

                {customIncludes.map((t) => (
                  <button
                    key={`ci_${t}`}
                    onClick={() =>
                      updateRegexDraft({
                        manualRegex: null,
                        customIncludes: customIncludes.filter((x) => x !== t),
                      })
                    }
                    className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-200"
                  >
                    + {t} ×
                  </button>
                ))}
                {customExcludes.map((t) => (
                  <button
                    key={`ce_${t}`}
                    onClick={() =>
                      updateRegexDraft({
                        manualRegex: null,
                        customExcludes: customExcludes.filter((x) => x !== t),
                      })
                    }
                    className="rounded-md border border-red-500/40 bg-red-500/15 px-1.5 py-0.5 font-mono text-[10px] text-red-200"
                  >
                    ! {t} ×
                  </button>
                ))}
              </div>
            )}

            {/* Scrollable Context-Aware Stat Choices */}
            <div className="mt-2 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
              {recommendedStats.length > 0 && (
                <div>
                  <h5 className="mb-1 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                    Recommended for {baseItems.slice(0, 2).join(' / ')}
                  </h5>
                  <div className="grid grid-cols-2 gap-1.5">
                    {recommendedStats.map(renderStatButton)}
                  </div>
                </div>
              )}

              <div>
                {recommendedStats.length > 0 && otherStats.length > 0 && (
                  <h5 className="mb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                    All Other Stats &amp; Modifiers
                  </h5>
                )}
                {otherStats.length === 0 && recommendedStats.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-zinc-800 p-4 text-center text-xs text-zinc-400">
                    No preset stat matches “{statQuery}”. Press <kbd className="rounded bg-zinc-800 px-1 text-amber-300">Enter</kbd> to include it as a custom search term!
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-1.5">
                    {otherStats.map(renderStatButton)}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: STEP 3 — SAVE, EDIT & 1-CLICK LAUNCH PRESETS */}
        <div className="col-span-5 flex min-h-0 flex-col gap-2 overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-zinc-800/90 bg-obsidian-900/92 p-2.5">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-sky-500/20 text-[10px] font-black text-sky-300">
                  3
                </span>
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-zinc-200">
                  {editingPresetId ? 'Update Preset' : 'Saved Presets (1-Click)'}
                </h4>
              </div>
              <button
                onClick={() => void loadStarterRegexPresets()}
                title="Load curated Vendor & Waystone starter presets"
                className="inline-flex items-center gap-1 rounded border border-zinc-700/80 bg-obsidian-950 px-1.5 py-0.5 text-[10px] text-amber-300 hover:border-amber-500/50"
              >
                <Sparkles className="h-2.5 w-2.5" />
                Starters
              </button>
            </div>

            <div className="mt-1.5 flex items-center gap-1">
              <input
                aria-label="Preset name"
                value={presetName}
                onChange={(e) => updateRegexDraft({ presetName: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSaveOrUpdatePreset();
                }}
                placeholder={suggestedName}
                className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-obsidian-950 px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500/50 focus:outline-none"
              />
              <select
                value={presetTarget}
                onChange={(e) =>
                  updateRegexDraft({ presetTarget: e.target.value as RegexTargetMode })
                }
                aria-label="Preset target"
                className="rounded-lg border border-zinc-800 bg-obsidian-950 px-1.5 py-1 text-[10px] font-semibold text-zinc-200 focus:border-amber-500/50 focus:outline-none"
              >
                <option value="vendor">Vendor</option>
                <option value="stash">Stash</option>
                <option value="both">Both</option>
              </select>
              <button
                disabled={!activeRegex.trim()}
                onClick={() => void handleSaveOrUpdatePreset()}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold ring-1 disabled:opacity-40',
                  editingPresetId
                    ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-500/45 hover:bg-emerald-500/30'
                    : 'bg-amber-500/20 text-amber-200 ring-amber-500/40 hover:bg-amber-500/30',
                )}
              >
                {editingPresetId ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    Update
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    Save
                  </>
                )}
              </button>
              {editingPresetId && (
                <button
                  onClick={() => updateRegexDraft({ editingPresetId: null, presetName: '' })}
                  title="Cancel editing"
                  className="rounded-lg border border-zinc-700 p-1 text-zinc-400 hover:text-zinc-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="mt-2 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
              {sortedPresets.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-800 p-3 text-center text-[11px] text-zinc-500">
                  Pick a Base Item &amp; Stats on the left and click <strong>Save</strong>, or click <strong>Starters</strong> above.
                </div>
              ) : (
                sortedPresets.map((preset) => {
                  const isEditing = editingPresetId === preset.id;
                  return (
                    <div
                      key={preset.id}
                      className={cn(
                        'flex items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 transition',
                        isEditing
                          ? 'border-emerald-500/55 bg-emerald-950/25'
                          : 'border-zinc-800 bg-obsidian-950/70 hover:border-zinc-700',
                      )}
                    >
                      <button
                        onClick={() => applyPreset(preset, false)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1">
                          <span className="truncate text-xs font-semibold text-zinc-200">
                            {preset.name}
                          </span>
                          <span
                            className={cn(
                              'shrink-0 rounded px-1 text-[9px] font-semibold uppercase',
                              preset.target === 'vendor'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : preset.target === 'stash'
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-zinc-800 text-zinc-400',
                            )}
                          >
                            {preset.target ?? 'both'}
                          </span>
                          {preset.pinned && (
                            <span className="shrink-0 rounded bg-amber-500/20 px-1 text-[9px] text-amber-300">
                              PIN
                            </span>
                          )}
                        </div>
                        <div className="truncate font-mono text-[10px] text-zinc-500">
                          {preset.regex}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          onClick={() => void applyAndSendPreset(preset)}
                          className="rounded p-1 text-emerald-400 hover:bg-emerald-500/20"
                          title="1-click apply & highlight in open PoE 2 Vendor / Stash"
                        >
                          <Zap className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => applyPreset(preset, true)}
                          className={cn(
                            'rounded p-1 hover:bg-zinc-800',
                            isEditing ? 'text-emerald-300' : 'text-zinc-400 hover:text-amber-200',
                          )}
                          title="Edit this preset's base item & stats"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          onClick={async () => {
                            const updated = await window.poetoolkit.togglePinRegexPreset(preset.id);
                            useToolkitStore.setState({ settings: updated });
                          }}
                          className={cn(
                            'rounded p-1 hover:bg-zinc-800',
                            preset.pinned ? 'text-amber-400' : 'text-zinc-500',
                          )}
                          title="Pin preset (surfaces on Town Quick Vendor Bar)"
                        >
                          <Pin className="h-3 w-3" />
                        </button>
                        <button
                          onClick={async () => {
                            const updated = await window.poetoolkit.deleteRegexPreset(preset.id);
                            useToolkitStore.setState({ settings: updated });
                            if (editingPresetId === preset.id) {
                              updateRegexDraft({ editingPresetId: null, presetName: '' });
                            }
                          }}
                          className="rounded p-1 text-zinc-500 hover:bg-red-500/15 hover:text-red-400"
                          title="Delete preset"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Collapsible Live Regex Tester */}
          <div className="rounded-xl border border-zinc-800/90 bg-obsidian-900/92 px-2.5 py-2">
            <button
              onClick={() => setRegexTesterOpen((v) => !v)}
              className="flex w-full items-center justify-between text-left"
            >
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                {regexTesterOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                Live Item Match Test
              </span>
              {testResult.error ? (
                <span className="text-[10px] font-semibold text-amber-400">Invalid regex</span>
              ) : testResult.matched ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" />
                  Matches Sample
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-zinc-500">
                  <XCircle className="h-3 w-3" />
                  No Match
                </span>
              )}
            </button>
            {regexTesterOpen && (
              <textarea
                aria-label="Sample item text"
                value={testSample}
                onChange={(e) => setTestSample(e.target.value)}
                rows={4}
                className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-obsidian-950 p-2 font-mono text-[10px] text-zinc-300 focus:border-amber-500/50 focus:outline-none"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
