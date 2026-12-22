import { desktopOnly } from '../desktopOnly.js';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  ChevronRight,
  Cpu,
  Database,
  ExternalLink,
  FolderOpen,
  Keyboard,
  Layout,
  Loader2,
  Puzzle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  getBuiltinPluginManifest,
  OVERLAY_ANCHOR_OPTIONS,
  type HotkeyConfig,
  type OverlayAnchorPreset,
  type OverlayPanelId,
} from '@poetoolkit/core';
import { useToolkitStore } from '../store/useToolkitStore.js';
import { getRendererPlugin, RENDERER_PLUGINS } from '../plugins/index.js';
import { PluginErrorBoundary } from './PluginErrorBoundary.js';
import { cn } from '../lib/utils.js';
import appLogoSvg from '../assets/icon.svg';

/**
 * Settings → Hotkeys rows: one per renderer plugin whose core manifest owns a `hotkeyAction`
 * (labelled by the descriptor), followed by the host-owned hotkeys.
 */
const HOTKEY_ROWS: Array<{ key: keyof HotkeyConfig; label: string; pluginId?: string }> = [
  ...RENDERER_PLUGINS.flatMap((desc) => {
    const manifest = getBuiltinPluginManifest(desc.id);
    const rows: Array<{ key: keyof HotkeyConfig; label: string; pluginId?: string }> = [];
    if (manifest?.hotkeyAction) {
      rows.push({
        key: manifest.hotkeyAction,
        label: desc.hotkeyLabel ?? desc.overlayTitle,
        pluginId: desc.id,
      });
    }
    for (const sec of manifest?.secondaryHotkeys ?? []) {
      rows.push({
        key: sec.action,
        label: sec.label,
        pluginId: desc.id,
      });
    }
    return rows;
  }),
  { key: 'toggleOverlayMode', label: 'Toggle HUD / Interactive' },
  { key: 'openSettings', label: 'Open Settings Menu' },
];

/** Settings → Panel Layouts rows: one per renderer plugin, followed by the host Settings panel. */
const PANEL_LAYOUT_ROWS: Array<{ id: OverlayPanelId; label: string; pluginId?: string }> = [
  ...RENDERER_PLUGINS.map((desc) => ({
    id: desc.panelId,
    label: desc.layoutLabel ?? desc.overlayTitle,
    pluginId: desc.id,
  })),
  { id: 'settings', label: 'Settings Menu' },
];

function keyEventToAccelerator(ev: KeyboardEvent): string | null {
  const ignoredModifiers = new Set(['Control', 'Shift', 'Alt', 'Meta']);
  if (ignoredModifiers.has(ev.key)) return null;

  const parts: string[] = [];
  if (ev.ctrlKey) parts.push('Ctrl');
  if (ev.altKey) parts.push('Alt');
  if (ev.shiftKey) parts.push('Shift');
  if (ev.metaKey) parts.push('Meta');

  let keyName = ev.key;
  if (keyName === ' ') keyName = 'Space';
  else if (keyName.length === 1) keyName = keyName.toUpperCase();
  else if (keyName === 'ArrowUp') keyName = 'ArrowUp';
  else if (keyName === 'ArrowDown') keyName = 'ArrowDown';
  else if (keyName === 'ArrowLeft') keyName = 'ArrowLeft';
  else if (keyName === 'ArrowRight') keyName = 'ArrowRight';

  // Require either a modifier or a Function key (F1..F24) to avoid breaking normal PoE 2 typing
  const isFunctionKey = /^F([1-9]|1\d|2[0-4])$/i.test(keyName);
  if (parts.length === 0 && !isFunctionKey) {
    return null;
  }

  parts.push(isFunctionKey ? keyName.toUpperCase() : keyName);
  return parts.join('+');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SettingsPanel() {
  const {
    appVersion,
    settings,
    plugins,
    overlayStatus,
    currentZone,
    updateState,
    dbStats,
    debugLoggingEnabled,
    debugLogPath,
    setPluginEnabled,
    updatePluginConfig,
    resetPluginConfig,
    updateSettings,
    updatePanelLayout,
    resetPanelLayouts,
    resetHotkeys,
    checkForUpdates,
    downloadUpdate,
    installUpdateAndRestart,
    clearApiCache,
    showToast,
  } = useToolkitStore();

  const [activeSettingsTab, setActiveSettingsTab] = useState<string>('general');
  const [recordingKey, setRecordingKey] = useState<keyof HotkeyConfig | null>(null);
  const [togglingPluginId, setTogglingPluginId] = useState<string | null>(null);
  const [repoDraft, setRepoDraft] = useState(settings.updates.githubRepo);

  useEffect(() => {
    setRepoDraft(settings.updates.githubRepo);
  }, [settings.updates.githubRepo]);

  // Active plugin tabs appear/disappear dynamically as plugins are enabled or disabled
  const enabledPluginTabs = useMemo(() => {
    return plugins
      .filter((snap) => snap.enabled)
      .map((snap) => ({
        snapshot: snap,
        descriptor: getRendererPlugin(snap.manifest.id),
      }))
      .filter(
        (entry): entry is {
          snapshot: (typeof plugins)[number];
          descriptor: NonNullable<ReturnType<typeof getRendererPlugin>>;
        } => Boolean(entry.descriptor),
      );
  }, [plugins]);

  // If the currently viewed plugin tab gets disabled, smoothly bounce back to General
  useEffect(() => {
    if (
      activeSettingsTab !== 'general' &&
      !enabledPluginTabs.some((t) => t.snapshot.manifest.id === activeSettingsTab)
    ) {
      setActiveSettingsTab('general');
    }
  }, [activeSettingsTab, enabledPluginTabs]);

  useEffect(() => {
    const tab = document.getElementById('settings-tab-' + activeSettingsTab);
    tab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    document.getElementById('settings-content')?.scrollTo?.(0, 0);
  }, [activeSettingsTab]);

  // Interactive global key listener while recording a new hotkey binding
  useEffect(() => {
    if (!recordingKey) return;

    const onKeyDown = (ev: KeyboardEvent) => {
      ev.preventDefault();
      ev.stopPropagation();

      if (ev.key === 'Escape') {
        setRecordingKey(null);
        return;
      }

      const accel = keyEventToAccelerator(ev);
      if (!accel) {
        showToast('Use a modifier combo (e.g. Ctrl+D, Alt+Q) or a Function key (F1–F12).', 'warn');
        return;
      }

      const duplicateEntry = Object.entries(settings.hotkeys).find(
        ([k, v]) => k !== recordingKey && v.toLowerCase() === accel.toLowerCase(),
      );
      if (duplicateEntry) {
        showToast(`"${accel}" is already bound to ${duplicateEntry[0]}. Pick another key.`, 'warn');
        return;
      }

      const targetKey = recordingKey;
      setRecordingKey(null);
      void updateSettings({
        hotkeys: {
          ...settings.hotkeys,
          [targetKey]: accel,
        },
      }).then(() => {
        showToast(`Bound ${targetKey} -> ${accel}`, 'success');
      });
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recordingKey, settings.hotkeys, showToast, updateSettings]);

  const handleTogglePlugin = async (pluginId: string, nextEnabled: boolean) => {
    setTogglingPluginId(pluginId);
    try {
      await setPluginEnabled(pluginId, nextEnabled);
    } finally {
      setTogglingPluginId(null);
    }
  };

  const handlePickLog = async () => {
    const picked = await window.poetoolkit.pickClientLogFile();
    if (picked) {
      await updateSettings({ clientLogPath: picked });
      showToast(`Watching Client.txt at ${picked}`, 'success');
    }
  };

  const handleSaveGithubRepo = async () => {
    const trimmed = repoDraft.trim();
    if (trimmed === settings.updates.githubRepo) return;
    await updateSettings({
      updates: {
        ...settings.updates,
        githubRepo: trimmed,
      },
    });
    showToast(trimmed ? `Update repository set to ${trimmed}` : 'Cleared GitHub repository', 'info');
  };

  const activePluginEntry = enabledPluginTabs.find(
    (entry) => entry.snapshot.manifest.id === activeSettingsTab,
  );
  const enabledCount = plugins.filter((p) => p.enabled).length;

  return (
    <div className="flex h-full flex-col gap-3 overflow-hidden">
      {/* TABBED SETTINGS NAVIGATION BAR: General / Core + Dedicated Tab per Active Plugin */}
      <div className="flex shrink-0 items-center justify-between gap-2 rounded-2xl border border-zinc-800/90 bg-obsidian-900/95 px-2.5 py-2">
        <div role="tablist" aria-label="Settings sections" className="tool-navigation min-w-0 flex-1"
          onKeyDown={(event) => {
            const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
            const index = tabs.indexOf(event.target as HTMLButtonElement);
            if (index < 0) return;
            const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 };
            if (!Object.hasOwn(next, event.key)) return;
            event.preventDefault();
            const tab = tabs[(next[event.key as keyof typeof next] + tabs.length) % tabs.length];
            tab.focus();
            tab.click();
          }}>
          <button
            role="tab"
            tabIndex={activeSettingsTab === 'general' ? 0 : -1}
            id="settings-tab-general"
            aria-controls="settings-content"
            aria-selected={activeSettingsTab === 'general'}
            onClick={() => setActiveSettingsTab('general')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition',
              activeSettingsTab === 'general'
                ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/45'
                : 'text-zinc-400 hover:bg-obsidian-850 hover:text-zinc-100',
            )}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            General
          </button>

          {enabledPluginTabs.length > 0 && (
            <div className="mx-1 h-4 w-px bg-zinc-800" aria-hidden="true" />
          )}

          {enabledPluginTabs.map(({ snapshot, descriptor }) => {
            const Icon = descriptor.icon;
            const isActive = activeSettingsTab === snapshot.manifest.id;
            return (
              <button
                key={snapshot.manifest.id}
                role="tab"
                aria-label={descriptor.tabLabel}
                title={descriptor.tabLabel}
                tabIndex={isActive ? 0 : -1}
                id={`settings-tab-${snapshot.manifest.id}`}
                aria-controls="settings-content"
                aria-selected={isActive}
                onClick={() => setActiveSettingsTab(snapshot.manifest.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition',
                  isActive
                    ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/45'
                    : 'text-zinc-400 hover:bg-obsidian-850 hover:text-zinc-100',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{descriptor.tabLabel}</span>
              </button>
            );
          })}
        </div>

        <div className="tool-count flex items-center gap-2 pr-1 text-[10px] text-zinc-400">
          <span className="inline-flex items-center gap-1 rounded-full border border-zinc-800 bg-obsidian-950 px-2 py-0.5 font-mono">
            <Puzzle className="h-3 w-3 text-amber-400" />
            {enabledCount}/{plugins.length || RENDERER_PLUGINS.length} active
          </span>
        </div>
      </div>

      {/* TAB CONTENT AREA */}
      <div role="tabpanel" id="settings-content" aria-labelledby={`settings-tab-${activeSettingsTab}`} tabIndex={0} className="min-h-0 flex-1 overflow-y-auto pr-1">
        {activePluginEntry ? (
          <PluginErrorBoundary
            key={activePluginEntry.snapshot.manifest.id}
            pluginId={activePluginEntry.snapshot.manifest.id}
            pluginName={activePluginEntry.snapshot.manifest.name}
            onDisablePlugin={(id) => void handleTogglePlugin(id, false)}
          >
            <activePluginEntry.descriptor.SettingsTabComponent
              snapshot={activePluginEntry.snapshot}
              onUpdateConfig={(patch) =>
                updatePluginConfig(activePluginEntry.snapshot.manifest.id, patch)
              }
              onResetConfig={() => resetPluginConfig(activePluginEntry.snapshot.manifest.id)}
            />
          </PluginErrorBoundary>
        ) : (
          <div className="space-y-3">
            {/* MASTER INSTALLED PLUGINS MANAGER */}
            <div className="rounded-2xl border border-amber-500/25 bg-obsidian-900/92 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Puzzle className="h-4 w-4 text-amber-400" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                    Installed Plugins
                  </h3>
                </div>
                <span className="text-[11px] text-zinc-400">
                  Toggle plugins live — navigation tabs, hotkeys, HUD widgets, and config tabs update immediately.
                </span>
              </div>

              <div className="mt-2.5 grid grid-cols-1 gap-2 @min-[50rem]/tool:grid-cols-3">
                {plugins.map((snap) => {
                  const desc = getRendererPlugin(snap.manifest.id);
                  const Icon = desc?.icon ?? Puzzle;
                  const isBusy = togglingPluginId === snap.manifest.id;
                  const boundHotkey = snap.manifest.hotkeyAction
                    ? settings.hotkeys[snap.manifest.hotkeyAction]
                    : snap.manifest.defaultHotkey;

                  return (
                    <div
                      key={snap.manifest.id}
                      className={cn(
                        'flex flex-col justify-between rounded-xl border p-3 transition',
                        snap.enabled
                          ? 'border-zinc-700/90 bg-obsidian-950/80'
                          : 'border-zinc-800/70 bg-obsidian-950/40 opacity-75',
                      )}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div
                              className={cn(
                                'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border',
                                snap.enabled
                                  ? 'border-amber-500/35 bg-amber-500/12 text-amber-300'
                                  : 'border-zinc-800 bg-obsidian-900 text-zinc-500',
                              )}
                            >
                              <Icon className="h-3.5 w-3.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="truncate text-xs font-bold text-zinc-100">
                                {snap.manifest.name}
                              </div>
                              <div className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                                <span className="font-mono">v{snap.manifest.version}</span>
                                <span>·</span>
                                <span className="uppercase">{snap.manifest.category}</span>
                                {boundHotkey && (
                                  <>
                                    <span>·</span>
                                    <span className="font-mono text-amber-300/90">{boundHotkey}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Accessible Runtime Enable / Disable Switch */}
                          <button
                            type="button"
                            role="switch"
                            aria-checked={snap.enabled}
                            aria-label={`Toggle ${snap.manifest.name}`}
                            disabled={isBusy}
                            onClick={() => void handleTogglePlugin(snap.manifest.id, !snap.enabled)}
                            className={cn(
                              'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition focus:outline-none disabled:opacity-50',
                              snap.enabled
                                ? 'border-emerald-400/60 bg-emerald-500/30'
                                : 'border-zinc-700 bg-zinc-800',
                            )}
                          >
                            <span
                              className={cn(
                                'inline-block h-3.5 w-3.5 transform rounded-full transition',
                                snap.enabled
                                  ? 'translate-x-4 bg-emerald-300'
                                  : 'translate-x-0.5 bg-zinc-400',
                              )}
                            />
                          </button>
                        </div>

                        <p className="mt-2 text-[11px] leading-snug text-zinc-400">
                          {snap.manifest.description}
                        </p>

                        {snap.lastError && (
                          <div className="mt-1.5 rounded border border-red-500/35 bg-red-500/10 px-2 py-1 text-[10px] text-red-200">
                            {snap.lastError}
                          </div>
                        )}
                      </div>

                      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-zinc-800/80 pt-2">
                        <div className="flex flex-wrap gap-1">
                          {(snap.manifest.permissions ?? []).slice(0, 3).map((perm) => (
                            <span
                              key={perm}
                              className="rounded bg-obsidian-900 px-1.5 py-0.5 font-mono text-[9px] text-zinc-400 ring-1 ring-zinc-800"
                            >
                              {perm}
                            </span>
                          ))}
                        </div>
                        {snap.enabled && desc ? (
                          <button
                            onClick={() => {
                              setActiveSettingsTab(snap.manifest.id);
                              document.getElementById('settings-tab-' + snap.manifest.id)?.focus();
                            }}
                            className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/20"
                          >
                            Configure
                            <ChevronRight className="h-3 w-3" />
                          </button>
                        ) : (
                          <span className="text-[10px] font-medium text-zinc-500">Disabled</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* CORE SYSTEM SETTINGS: 2-COLUMN GRID */}
            <div className="grid grid-cols-12 gap-3">
              {/* LEFT COLUMN: Overlay Layouts, Appearance & Client.txt */}
              <div className="col-span-12 space-y-3 @min-[50rem]/tool:col-span-7">
                {/* Overlay Placement Presets & Size Memory */}
                <div className="rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Layout className="h-4 w-4 text-emerald-400" />
                      <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                        Overlay Position Presets &amp; Memorized Sizes
                      </h3>
                    </div>
                    <button
                      onClick={() => void resetPanelLayouts()}
                      className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-amber-300"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset Layouts
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {PANEL_LAYOUT_ROWS.map((row) => {
                      const cfg = settings.panelLayouts[row.id];
                      const pluginDisabled =
                        row.pluginId !== undefined &&
                        plugins.some((p) => p.manifest.id === row.pluginId && !p.enabled);
                      return (
                        <div
                          key={row.id}
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/65 px-3 py-1.5 text-xs',
                            pluginDisabled && 'opacity-55',
                          )}
                        >
                          <div>
                            <div className="flex items-center gap-1.5 font-medium text-zinc-200">
                              <span>{row.label}</span>
                              {pluginDisabled && (
                                <span className="rounded bg-zinc-800 px-1 py-0.5 text-[9px] text-zinc-400">
                                  plugin off
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[10px] text-zinc-500">
                              {cfg.width}×{cfg.height}px
                              {cfg.anchor === 'custom' && cfg.x !== undefined && cfg.y !== undefined
                                ? ` · (${cfg.x}, ${cfg.y})`
                                : ''}
                            </div>
                          </div>
                          <select
                            aria-label={`Position for ${row.label}`}
                            value={cfg.anchor}
                            onChange={(e) =>
                              void updatePanelLayout(row.id, {
                                anchor: e.target.value as OverlayAnchorPreset,
                              })
                            }
                            className="rounded-lg border border-zinc-700 bg-obsidian-900 px-2 py-1 text-[11px] text-zinc-200 focus:border-amber-500/50 focus:outline-none"
                          >
                            {OVERLAY_ANCHOR_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>

                  {/* Opacity & Top HUD Pill */}
                  <div className="grid grid-cols-2 gap-3 border-t border-zinc-800/80 pt-2.5">
                    <div>
                      <div className="flex justify-between text-[11px] text-zinc-300">
                        <span>Overlay Opacity</span>
                        <span className="font-mono text-amber-300">
                          {Math.round(settings.overlayOpacity * 100)}%
                        </span>
                      </div>
                      <input
                        aria-label="Overlay opacity"
                        type="range"
                        min={0.55}
                        max={1}
                        step={0.02}
                        value={settings.overlayOpacity}
                        onChange={(e) =>
                          void updateSettings({ overlayOpacity: Number(e.target.value) })
                        }
                        className="mt-1.5 w-full accent-amber-500"
                      />
                    </div>

                    <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-1.5 text-xs text-zinc-200">
                      <span>Show HUD and route cards</span>
                      <input
                        type="checkbox"
                        checked={settings.hudVisible}
                        onChange={(e) => void updateSettings({ hudVisible: e.target.checked })}
                        className="h-4 w-4 accent-amber-500"
                      />
                    </label>
                  </div>
                </div>

                {/* Client.txt Path */}
                <div className="rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                    PoE 2 Client.txt Log
                  </label>
                  <div className="mt-2 flex gap-1.5">
                    <input
                      aria-label="Client.txt path"
                      value={settings.clientLogPath}
                      onChange={(e) => void updateSettings({ clientLogPath: e.target.value })}
                      placeholder="Auto-detected from Steam or Standalone install..."
                      className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-obsidian-950 px-2.5 py-1.5 font-mono text-[10px] text-zinc-200 focus:border-amber-500/50 focus:outline-none"
                    />
                    <button
                      aria-label="Browse for Client.txt"
                      onClick={() => void handlePickLog()}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-obsidian-850 px-2.5 py-1.5 text-[11px] text-zinc-200 hover:border-zinc-500" {...desktopOnly}
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-1.5 text-[10px] text-zinc-400">
                    Zone:{' '}
                    <strong className="text-emerald-300">
                      {currentZone ?? 'Waiting for transition'}
                    </strong>
                  </div>
                </div>

                {/* About PoEToolkit v1.0.0 & Runtime / ToS Status */}
                <div className="rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <img
                        src={appLogoSvg}
                        alt="PoEToolkit icon"
                        className="h-9 w-9 rounded-xl shadow-md ring-1 ring-amber-500/40"
                      />
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-zinc-100">PoEToolkit</span>
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/35">
                            v{appVersion}
                          </span>
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] font-semibold text-zinc-300">
                            MIT License
                          </span>
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          Free, open-source Path of Exile 2 overlay &amp; companion toolkit
                        </div>
                      </div>
                    </div>
                    <Cpu className="h-4 w-4 shrink-0 text-sky-400" />
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2 text-[11px]">
                    <div className="rounded-lg border border-zinc-800/80 bg-obsidian-950/70 px-2.5 py-1.5">
                      <div className="text-[9px] uppercase text-zinc-500">Overlay Driver</div>
                      <div className="truncate font-mono text-[10px] text-sky-300">
                        {overlayStatus.driverName}
                      </div>
                    </div>
                    <div className="rounded-lg border border-zinc-800/80 bg-obsidian-950/70 px-2.5 py-1.5">
                      <div className="text-[9px] uppercase text-zinc-500">PoE 2 State</div>
                      <div
                        className={
                          overlayStatus.gameAttached
                            ? 'text-[10px] font-semibold text-emerald-400'
                            : 'text-[10px] text-zinc-300'
                        }
                      >
                        {overlayStatus.gameAttached ? 'Attached' : 'Companion'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-zinc-800/80 bg-obsidian-950/70 px-2.5 py-1.5">
                      <div className="text-[9px] uppercase text-zinc-500">Debug Logs</div>
                      <div
                        className={
                          debugLoggingEnabled
                            ? 'font-mono text-[10px] text-amber-300'
                            : 'font-mono text-[10px] text-zinc-400'
                        }
                        title={
                          debugLogPath ??
                          'Disabled in installed/portable builds (pass --debug or POETOOLKIT_DEBUG=1 to enable)'
                        }
                      >
                        {debugLoggingEnabled ? 'Active (dev)' : 'Off (release)'}
                      </div>
                    </div>
                  </div>

                  <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/8 px-2.5 py-1.5 text-[10px] text-emerald-200">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    Zero memory reading · 1-action-per-input GGG ToS guardrails &amp; dynamic rate limits active.
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: Hotkeys, GitHub Auto-Updater & Local SQLite Cache */}
              <div className="col-span-12 space-y-3 @min-[50rem]/tool:col-span-5">
                <div className="rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Keyboard className="h-4 w-4 text-amber-400" />
                      <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                        Hotkeys (Click to Rebind)
                      </h3>
                    </div>
                    <button
                      onClick={() => void resetHotkeys()}
                      className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-amber-300"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Defaults
                    </button>
                  </div>

                  <div className="mt-2.5 space-y-1.5 text-xs">
                    {HOTKEY_ROWS.map((row) => {
                      const isRecording = recordingKey === row.key;
                      const pluginDisabled =
                        row.pluginId !== undefined &&
                        plugins.some((p) => p.manifest.id === row.pluginId && !p.enabled);
                      return (
                        <div
                          key={row.key}
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-obsidian-950/70 px-2.5 py-1.5',
                            pluginDisabled && 'opacity-55',
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-zinc-300">{row.label}</span>
                            {pluginDisabled && (
                              <span className="shrink-0 rounded bg-zinc-800 px-1 py-0.5 text-[9px] text-zinc-400">
                                off
                              </span>
                            )}
                          </div>
                          <button
                            onClick={() => setRecordingKey(isRecording ? null : row.key)}
                            className={cn(
                              'shrink-0 rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold ring-1 transition',
                              isRecording
                                ? 'animate-pulse bg-amber-500/25 text-amber-200 ring-amber-400'
                                : 'bg-obsidian-800 text-amber-300 ring-zinc-700 hover:ring-amber-500/60',
                            )}
                            title="Click and press your preferred key combination (Esc to cancel)"
                          >
                            {isRecording ? 'Press keys...' : settings.hotkeys[row.key]}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* GitHub Auto-Updater */}
                <div className="rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <ArrowDownToLine className="h-3.5 w-3.5 text-emerald-400" />
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                        GitHub Auto-Updater
                      </h3>
                    </div>
                    <span className="rounded bg-obsidian-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 ring-1 ring-zinc-800">
                      v{updateState.currentVersion}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      aria-label="Update repository"
                      value={repoDraft}
                      onChange={(e) => setRepoDraft(e.target.value)}
                      onBlur={() => void handleSaveGithubRepo()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleSaveGithubRepo();
                      }}
                      placeholder="owner/repo (e.g. edwardyliu/poetoolkit)"
                      className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-obsidian-950 px-2.5 py-1 font-mono text-[10px] text-zinc-200 focus:border-amber-500/50 focus:outline-none"
                    />
                    <button
                      disabled={
                        updateState.status === 'checking' || updateState.status === 'downloading'
                      }
                      onClick={() => void checkForUpdates()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50" {...desktopOnly}
                    >
                      {updateState.status === 'checking' ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      Check
                    </button>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between text-[11px] text-zinc-300">
                    <span>Auto-check GitHub Releases on startup</span>
                    <input
                      type="checkbox"
                      checked={settings.updates.autoCheckOnStartup}
                      onChange={(e) =>
                        void updateSettings({
                          updates: {
                            ...settings.updates,
                            autoCheckOnStartup: e.target.checked,
                          },
                        })
                      }
                      className="h-3.5 w-3.5 accent-emerald-500"
                    />
                  </label>

                  {updateState.status === 'update-available' && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-950/30 px-2.5 py-1.5 text-[11px]">
                      <span className="font-semibold text-emerald-200">
                        v{updateState.latestVersion} available
                      </span>
                      <div className="flex items-center gap-1">
                        {updateState.releaseUrl && (
                          <button
                            aria-label="Open release page"
                            onClick={() =>
                              void window.poetoolkit.openExternalUrl(updateState.releaseUrl!)
                            }
                            className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:text-white"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          onClick={() => void downloadUpdate()}
                          className="rounded-md bg-emerald-500 px-2 py-0.5 text-[10px] font-bold text-obsidian-950 hover:bg-emerald-400"
                        >
                          Download
                        </button>
                      </div>
                    </div>
                  )}

                  {updateState.status === 'downloading' && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] text-amber-200">
                        <span>Downloading v{updateState.latestVersion}...</span>
                        <span className="font-mono">{updateState.downloadPercent ?? 0}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                        <div
                          style={{ width: `${updateState.downloadPercent ?? 0}%` }}
                          className="h-full bg-emerald-400 transition-all duration-150"
                        />
                      </div>
                    </div>
                  )}

                  {updateState.status === 'ready-to-install' && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-400/50 bg-emerald-500/15 px-2.5 py-1.5 text-[11px]">
                      <span className="font-semibold text-emerald-100">
                        v{updateState.latestVersion} verified &amp; ready
                      </span>
                      <button
                        onClick={() => void installUpdateAndRestart()}
                        className="rounded-md bg-emerald-400 px-2.5 py-0.5 text-[10px] font-bold text-obsidian-950 hover:bg-emerald-300"
                      >
                        Install &amp; Restart
                      </button>
                    </div>
                  )}

                  {updateState.status === 'up-to-date' && (
                    <div className="text-[10px] text-emerald-300">
                      Up to date (latest: v{updateState.latestVersion ?? updateState.currentVersion}).
                    </div>
                  )}

                  {updateState.status === 'error' && updateState.error && (
                    <div className="text-[10px] text-amber-300">{updateState.error}</div>
                  )}
                </div>

                {/* Local SQLite Cache */}
                <div className="rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Database className="h-3.5 w-3.5 text-amber-400" />
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-zinc-300">
                        Local SQLite Cache
                      </h3>
                    </div>
                    <button
                      onClick={() => void clearApiCache()}
                      className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-obsidian-950 px-2 py-0.5 text-[10px] text-zinc-300 hover:border-red-500/45 hover:text-red-300"
                      title="Clear cached poe.ninja / Trade2 / Wiki API responses (keeps settings & presets)" {...desktopOnly}
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                      Clear API Cache
                    </button>
                  </div>

                  {dbStats && (
                    <div className="grid grid-cols-4 gap-1.5 text-center font-mono text-[10px]">
                      <div className="rounded-lg border border-zinc-800/80 bg-obsidian-950/70 p-1.5">
                        <div className="text-xs font-bold text-amber-300">
                          {dbStats.stashItemCount}
                        </div>
                        <div className="text-[9px] text-zinc-500">Stash Items</div>
                      </div>
                      <div className="rounded-lg border border-zinc-800/80 bg-obsidian-950/70 p-1.5">
                        <div className="text-xs font-bold text-purple-300">
                          {dbStats.pobBuildCount}
                        </div>
                        <div className="text-[9px] text-zinc-500">PoB Builds</div>
                      </div>
                      <div className="rounded-lg border border-zinc-800/80 bg-obsidian-950/70 p-1.5">
                        <div className="text-xs font-bold text-sky-300">
                          {dbStats.apiCacheCount}
                        </div>
                        <div className="text-[9px] text-zinc-500">API Caches</div>
                      </div>
                      <div className="rounded-lg border border-zinc-800/80 bg-obsidian-950/70 p-1.5">
                        <div className="text-xs font-bold text-emerald-300">
                          {formatBytes(dbStats.fileSizeBytes)}
                        </div>
                        <div className="text-[9px] text-zinc-500">SQLite Size</div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
