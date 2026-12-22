import { desktopOnly } from '../desktopOnly.js';
import { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  CheckCircle2,
  Cpu,
  FolderOpen,
  FolderSync,
  GitBranch,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { PobPluginConfig } from '@poetoolkit/core';
import { useToolkitStore } from '../store/useToolkitStore.js';
import { PobPanel } from '../components/pob/PobPanel.js';
import { PassiveTreeOverlay } from '../components/pob/PassiveTreeOverlay.js';
import { NextPassiveNodesHud } from '../components/pob/NextPassiveNodesHud.js';
import { ItemUpgradeDeltaCard } from '../components/pob/ItemUpgradeDeltaCard.js';
import { PobItemInsight } from '../components/pob/PobItemInsight.js';
import { defineRendererPlugin, type RendererPluginSettingsProps } from './types.js';
import { cn } from '../lib/utils.js';

function PobHudWidgets() {
  return (
    <>
      <NextPassiveNodesHud />
      <ItemUpgradeDeltaCard />
    </>
  );
}

function PobSettingsTab({
  snapshot,
  onUpdateConfig,
  onResetConfig,
}: RendererPluginSettingsProps<PobPluginConfig>) {
  const { config } = snapshot;
  const {
    pobRuntimeStatus,
    pobCheckRuntimeUpdate,
    pobInstallRuntimeUpdate,
    pobRollbackRuntime,
    showToast,
  } = useToolkitStore();

  const [repoDraft, setRepoDraft] = useState(config.upstreamRepo);
  const [characterDraft, setCharacterDraft] = useState(config.trackedCharacterName);
  const [plannerDirDraft, setPlannerDirDraft] = useState(config.buildPlannerDirOverride);
  const [defaultPlannerDir, setDefaultPlannerDir] = useState('');
  const [rollingBackVersion, setRollingBackVersion] = useState<string | null>(null);
  const art = pobRuntimeStatus.artReport;

  useEffect(() => {
    setRepoDraft(config.upstreamRepo);
  }, [config.upstreamRepo]);

  useEffect(() => {
    setCharacterDraft(config.trackedCharacterName);
  }, [config.trackedCharacterName]);

  useEffect(() => {
    setPlannerDirDraft(config.buildPlannerDirOverride);
  }, [config.buildPlannerDirOverride]);

  useEffect(() => {
    void window.poetoolkit
      .pobGetBuildPlannerDir()
      .then((info) => setDefaultPlannerDir(info.defaultDir))
      .catch(() => undefined);
  }, []);

  // The full report (issue codes, samples, fix hints) is meant to be pasted to a maintainer or an
  // AI agent together with docs/guide/pob-upkeep.md.
  const copyArtReport = async () => {
    const report = await window.poetoolkit.pobGetArtReport().catch(() => null);
    if (!report) {
      showToast('No artwork report yet: open the passive tree once to generate it.', 'info');
      return;
    }
    await window.poetoolkit.copyText(
      `PoEToolkit passive tree artwork report (runbook: docs/guide/pob-upkeep.md)\n\n${JSON.stringify(report, null, 2)}`,
    );
    showToast('Copied the artwork report to the clipboard', 'success');
  };
  const isBusy =
    pobRuntimeStatus.updateStatus === 'checking' ||
    pobRuntimeStatus.updateStatus === 'downloading' ||
    pobRuntimeStatus.updateStatus === 'verifying-smoke';

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between rounded-2xl border border-amber-500/25 bg-obsidian-900/92 p-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/15 text-amber-300">
            <GitBranch className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
              Path of Building (PoE 2) Settings
            </h3>
            <p className="text-[11px] text-zinc-400">
              Configure the headless upstream Lua calculation runtime, clipboard upgrade deltas, and
              passive guidance overlays.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void onResetConfig()}
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-obsidian-950 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-amber-500/50 hover:text-amber-200"
        >
          <RotateCcw className="h-3 w-3" />
          Reset Defaults
        </button>
      </div>

      {/* Upstream PathOfBuilding-PoE2 Lua Runtime & Auto-Updater */}
      <div className="space-y-2.5 rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Cpu className="h-4 w-4 text-emerald-400" />
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
              Upstream PathOfBuilding-PoE2 Runtime (WASM Lua 5.2)
            </h4>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="rounded bg-obsidian-950 px-2 py-0.5 font-mono text-[10px] text-amber-200 ring-1 ring-zinc-800">
              Active:{' '}
              {pobRuntimeStatus.activeVersion
                ? `v${pobRuntimeStatus.activeVersion}${pobRuntimeStatus.activeIsBundled ? ' (offline fallback)' : ''}`
                : 'Not initialized'}
            </span>
            {pobRuntimeStatus.activeTreeVersion && (
              <span className="rounded bg-obsidian-950 px-2 py-0.5 font-mono text-[10px] text-sky-300 ring-1 ring-zinc-800">
                Tree {pobRuntimeStatus.activeTreeVersion}
              </span>
            )}
            {config.pinnedRuntimeVersion && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] text-amber-200 ring-1 ring-amber-500/40">
                Pinned v{config.pinnedRuntimeVersion}
                <button
                  type="button"
                  title="Resume automatic updates"
                  onClick={() => void onUpdateConfig({ pinnedRuntimeVersion: '' })}
                  className="font-sans font-semibold text-amber-100 underline-offset-2 hover:underline"
                >
                  Unpin
                </button>
              </span>
            )}
          </div>
        </div>

        {pobRuntimeStatus.rejectedRelease && (
          <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200">
            v{pobRuntimeStatus.rejectedRelease.version} was rejected and automatic updates skip it:{' '}
            {pobRuntimeStatus.rejectedRelease.reason}
            {pobRuntimeStatus.latestVersion === pobRuntimeStatus.rejectedRelease.version &&
              ' Installing it manually retries it.'}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Path of Building repository"
            value={repoDraft}
            onChange={(e) => setRepoDraft(e.target.value)}
            onBlur={() => {
              const trimmed = repoDraft.trim();
              if (trimmed && trimmed !== config.upstreamRepo) {
                void onUpdateConfig({ upstreamRepo: trimmed });
              }
            }}
            placeholder="PathOfBuildingCommunity/PathOfBuilding-PoE2"
            className="min-w-0 flex-[1_1_20rem] rounded-lg border border-zinc-800 bg-obsidian-950 px-2.5 py-1.5 font-mono text-[11px] text-zinc-200 focus:border-amber-500/50 focus:outline-none"
          />
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void pobCheckRuntimeUpdate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50" {...desktopOnly}
          >
            {pobRuntimeStatus.updateStatus === 'checking' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Check Updates
          </button>
          {/* Offer Install for any newer release (including a previously rejected one so manual
              retry matches the banner message) or while an install is in progress. */}
          {pobRuntimeStatus.latestVersion &&
            pobRuntimeStatus.latestVersion !== pobRuntimeStatus.activeVersion &&
            (pobRuntimeStatus.updateStatus === 'update-available' ||
              pobRuntimeStatus.rejectedRelease?.version === pobRuntimeStatus.latestVersion ||
              isBusy) &&
            pobRuntimeStatus.updateStatus !== 'checking' && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void pobInstallRuntimeUpdate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-obsidian-950 hover:bg-emerald-400 disabled:opacity-50" {...desktopOnly}
            >
              {pobRuntimeStatus.updateStatus === 'downloading' ||
              pobRuntimeStatus.updateStatus === 'verifying-smoke' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ArrowDownToLine className="h-3.5 w-3.5" />
              )}
              {pobRuntimeStatus.updateStatus === 'verifying-smoke'
                ? 'Running Smoke Check...'
                : pobRuntimeStatus.rejectedRelease?.version === pobRuntimeStatus.latestVersion
                  ? `Retry Install v${pobRuntimeStatus.latestVersion}`
                  : `Install v${pobRuntimeStatus.latestVersion}`}
            </button>
          )}
        </div>

        {(pobRuntimeStatus.detail || pobRuntimeStatus.error) && (
          <div
            className={cn(
              'rounded-lg border px-2.5 py-1.5 text-[11px]',
              pobRuntimeStatus.error
                ? 'border-red-500/35 bg-red-500/10 text-red-200'
                : 'border-emerald-500/25 bg-emerald-500/8 text-emerald-200',
            )}
          >
            {pobRuntimeStatus.error ?? pobRuntimeStatus.detail}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-obsidian-950/60 px-2.5 py-1.5 text-[11px]">
          <span className="text-zinc-300">
            Tree artwork:{' '}
            <span
              className={cn(
                'font-semibold',
                !art
                  ? 'text-zinc-500'
                  : art.status === 'ok'
                    ? 'text-emerald-300'
                    : art.status === 'degraded'
                      ? 'text-amber-300'
                      : 'text-red-300',
              )}
            >
              {art ? `${art.status} (tree ${art.treeVersion})` : 'not checked yet'}
            </span>
            {art && art.issues.length > 0 && (
              <span className="ml-1.5 font-mono text-[10px] text-zinc-500">
                {art.issues.map((i) => `${i.code}×${i.count}`).join(' · ')}
              </span>
            )}
          </span>
          <button
            type="button"
            onClick={() => void copyArtReport()}
            className="rounded border border-zinc-700 bg-obsidian-900 px-2 py-0.5 text-[10px] text-zinc-300 hover:border-amber-500/50 hover:text-amber-200"
          >
            Copy artwork report
          </button>
        </div>
        {pobRuntimeStatus.checkedAtMs && (
          <div className="text-[10px] text-zinc-500">
            Last checked {new Date(pobRuntimeStatus.checkedAtMs).toLocaleString()}
            {pobRuntimeStatus.nextCheckAfterMs && pobRuntimeStatus.nextCheckAfterMs > Date.now()
              ? ` · next check after ${new Date(pobRuntimeStatus.nextCheckAfterMs).toLocaleTimeString()}`
              : ''}
          </div>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
            <span>Auto-check GitHub releases on startup</span>
            <input
              type="checkbox"
              checked={config.autoCheckRuntimeUpdates}
              onChange={(e) => void onUpdateConfig({ autoCheckRuntimeUpdates: e.target.checked })}
              className="h-4 w-4 accent-emerald-500"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
            <span>Auto-install verified updates in background</span>
            <input
              type="checkbox"
              checked={config.autoInstallRuntimeUpdates}
              onChange={(e) => void onUpdateConfig({ autoInstallRuntimeUpdates: e.target.checked })}
              className="h-4 w-4 accent-emerald-500"
            />
          </label>
        </div>

        {/* Installed Versions & Rollback List */}
        {pobRuntimeStatus.installedVersions.length > 0 && (
          <div className="space-y-1 border-t border-zinc-800 pt-2">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              <History className="h-3 w-3" />
              Installed Versions &amp; Rollback
            </div>
            {pobRuntimeStatus.installedVersions.map((ver) => (
              <div
                key={ver.version}
                className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-obsidian-950/70 px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-zinc-100">v{ver.version}</span>
                  <span className="font-mono text-[10px] text-sky-300">tree {ver.treeVersion}</span>
                  {ver.isBundled && (
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] text-zinc-300">
                      Bundled Fallback
                    </span>
                  )}
                  {ver.smokePassed && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" /> Verified
                    </span>
                  )}
                </div>
                {ver.isActive ? (
                  <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                    Active
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy || rollingBackVersion !== null}
                    onClick={() => {
                      setRollingBackVersion(ver.version);
                      void pobRollbackRuntime(ver.version).finally(() => setRollingBackVersion(null));
                    }}
                    className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50" {...desktopOnly}
                  >
                    {rollingBackVersion === ver.version && <Loader2 className="h-3 w-3 animate-spin" />}
                    {rollingBackVersion === ver.version ? 'Switching...' : 'Activate / Rollback'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Clipboard Upgrade Deltas & Dual Passive Guidance */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="space-y-2.5 rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5 text-xs">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 text-amber-400" />
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
              Clipboard Item Upgrade Deltas
            </h4>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
            <span>Auto-compare Ctrl+C / Ctrl+Alt+C items against active build</span>
            <input
              type="checkbox"
              checked={config.autoCompareClipboardItems}
              onChange={(e) =>
                void onUpdateConfig({ autoCompareClipboardItems: e.target.checked })
              }
              className="h-4 w-4 accent-amber-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
            <span>Show compact PoB delta strip inside Price Check</span>
            <input
              type="checkbox"
              checked={config.showDeltaInPriceCheck}
              onChange={(e) => void onUpdateConfig({ showDeltaInPriceCheck: e.target.checked })}
              className="h-4 w-4 accent-amber-500"
            />
          </label>

          <div className="rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
            <div className="flex justify-between text-[11px] text-zinc-300">
              <span>Upgrade Delta Card auto-hide (0 = manual close)</span>
              <span className="font-mono text-amber-300">{config.deltaCardAutoHideSeconds}s</span>
            </div>
            <input
              aria-label="Seconds before hiding the comparison"
              type="range"
              min={0}
              max={30}
              step={1}
              value={config.deltaCardAutoHideSeconds}
              onChange={(e) =>
                void onUpdateConfig({ deltaCardAutoHideSeconds: Number(e.target.value) })
              }
              className="mt-1.5 w-full accent-amber-500"
            />
          </div>
        </div>

        <div className="space-y-2.5 rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5 text-xs">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-sky-400" />
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
              Dual Passive Tree Guidance (100% ToS Safe)
            </h4>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
            <span>Show corner &ldquo;Next Passive Nodes&rdquo; HUD widget</span>
            <input
              type="checkbox"
              checked={config.showNextPassivesHud}
              onChange={(e) => void onUpdateConfig({ showNextPassivesHud: e.target.checked })}
              className="h-4 w-4 accent-sky-500"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
              <div className="text-[10px] text-zinc-400">HUD Anchor Corner</div>
              <select
                value={config.nextPassivesCorner}
                onChange={(e) =>
                  void onUpdateConfig({
                    nextPassivesCorner: e.target.value as PobPluginConfig['nextPassivesCorner'],
                  })
                }
                className="mt-1 w-full rounded border border-zinc-700 bg-obsidian-900 px-2 py-1 text-[11px] text-zinc-100"
              >
                <option value="bottom-left">Bottom Left</option>
                <option value="top-left">Top Left</option>
                <option value="bottom-right">Bottom Right</option>
                <option value="top-right">Top Right</option>
              </select>
            </label>

            <label className="rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
              <div className="flex justify-between text-[10px] text-zinc-400">
                <span>Queued Nodes</span>
                <span className="font-mono text-sky-300">{config.nextPassivesCount}</span>
              </div>
              <input
                type="range"
                min={1}
                max={8}
                step={1}
                value={config.nextPassivesCount}
                onChange={(e) => void onUpdateConfig({ nextPassivesCount: Number(e.target.value) })}
                className="mt-2 w-full accent-sky-500"
              />
            </label>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
            <span>Auto-paste node name into PoE 2 Ctrl+F search (0 server actions)</span>
            <input
              type="checkbox"
              checked={config.autoPasteNodeSearchToGame}
              onChange={(e) =>
                void onUpdateConfig({ autoPasteNodeSearchToGame: e.target.checked })
              }
              className="h-4 w-4 accent-sky-500"
            />
          </label>

          <div className="rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-zinc-300">
                Your character name (party members&apos; level-ups are ignored)
              </span>
              <button
                type="button"
                onClick={() => {
                  setCharacterDraft('');
                  void onUpdateConfig({ trackedCharacterName: '' });
                  void window.poetoolkit.pobResetTrackedCharacter().then(() => {
                    showToast('Reset learned character name for level-up tracking', 'info');
                  });
                }}
                className="text-[10px] font-semibold text-amber-300 hover:underline"
              >
                Reset learned
              </button>
            </div>
            <input
              aria-label="Tracked character name"
              value={characterDraft}
              onChange={(e) => setCharacterDraft(e.target.value)}
              onBlur={() => {
                const trimmed = characterDraft.trim();
                if (trimmed !== config.trackedCharacterName) {
                  void onUpdateConfig({ trackedCharacterName: trimmed });
                  if (!trimmed) {
                    void window.poetoolkit.pobResetTrackedCharacter();
                  }
                }
              }}
              maxLength={64}
              placeholder="Learned from your first level-up that matches the active build"
              className="mt-1 w-full rounded-lg border border-zinc-800 bg-obsidian-950 px-2.5 py-1 text-[11px] text-zinc-200 focus:border-amber-500/50 focus:outline-none"
            />
          </div>

          <div className="rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
            <div className="flex justify-between text-[11px] text-zinc-300">
              <span>Translucent Passive Tree Overlay Opacity</span>
              <span className="font-mono text-amber-300">
                {Math.round(config.treeOverlayOpacity * 100)}%
              </span>
            </div>
            <input
              aria-label="Passive tree overlay opacity"
              type="range"
              min={0.2}
              max={0.92}
              step={0.04}
              value={config.treeOverlayOpacity}
              onChange={(e) =>
                void onUpdateConfig({ treeOverlayOpacity: Number(e.target.value) })
              }
              className="mt-1.5 w-full accent-amber-500"
            />
          </div>
        </div>
      </div>
      {/* Native PoE 2 In-Game Build Planner (.build) Sync */}
      <div className="space-y-2.5 rounded-2xl border border-sky-500/25 bg-obsidian-900/92 p-3.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <FolderSync className="h-4 w-4 text-sky-400" />
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
              PoE 2 In-Game Build Planner (.build) Sync
            </h4>
          </div>
          <button
            type="button"
            onClick={() =>
              void window.poetoolkit.pobOpenBuildPlannerDir().then((res) => {
                if (!res.ok) {
                  showToast(res.error ?? 'Could not open BuildPlanner folder.', 'warn');
                }
              })
            }
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-obsidian-950 px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:border-sky-500/50 hover:text-sky-200" {...desktopOnly}
          >
            <FolderOpen className="h-3 w-3" />
            Open Folder
          </button>
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
          <span>
            Auto-sync saved builds &amp; passive tree edits to PoE 2&apos;s{' '}
            <code className="font-mono text-sky-300">BuildPlanner</code> folder (all stages)
          </span>
          <input
            type="checkbox"
            checked={config.autoSyncBuildPlanner}
            onChange={(e) => void onUpdateConfig({ autoSyncBuildPlanner: e.target.checked })}
            className="h-4 w-4 accent-sky-500"
          />
        </label>

        <div className="space-y-1.5 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
          <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-300">
            <span>Custom BuildPlanner folder override (optional)</span>
            {config.buildPlannerDirOverride && (
              <button
                type="button"
                onClick={() => {
                  setPlannerDirDraft('');
                  void onUpdateConfig({ buildPlannerDirOverride: '' });
                }}
                className="text-[10px] font-semibold text-amber-300 hover:underline"
              >
                Use Default
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              aria-label="Build planner directory"
              value={plannerDirDraft}
              onChange={(e) => setPlannerDirDraft(e.target.value)}
              onBlur={() => {
                const trimmed = plannerDirDraft.trim();
                if (trimmed !== config.buildPlannerDirOverride) {
                  void onUpdateConfig({ buildPlannerDirOverride: trimmed });
                }
              }}
              maxLength={260}
              placeholder={defaultPlannerDir || 'Platform default Path of Exile 2 BuildPlanner folder'}
              className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-obsidian-950 px-2.5 py-1 font-mono text-[10px] text-zinc-200 focus:border-sky-500/50 focus:outline-none"
            />
            <button
              type="button"
              onClick={() =>
                void window.poetoolkit.pobPickBuildPlannerDir().then((picked) => {
                  if (picked) {
                    setPlannerDirDraft(picked);
                    void onUpdateConfig({ buildPlannerDirOverride: picked });
                  }
                })
              }
              className="rounded-lg border border-sky-500/40 bg-sky-500/12 px-2.5 py-1 text-[10px] font-semibold text-sky-200 hover:bg-sky-500/22" {...desktopOnly}
            >
              Browse...
            </button>
          </div>
          {defaultPlannerDir && (
            <div className="truncate font-mono text-[10px] text-zinc-500" title={defaultPlannerDir}>
              Default: {defaultPlannerDir}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Renderer plugin descriptor binding core `POB_PLUGIN` to its React surfaces. */
export const pobRendererPlugin = defineRendererPlugin<PobPluginConfig>({
  id: 'pob',
  panelId: 'pob',
  tabLabel: 'PoB',
  overlayTitle: 'Path of Building (PoE 2)',
  hotkeyLabel: 'Path of Building Panel',
  layoutLabel: 'Path of Building Panel',
  icon: GitBranch,
  PanelComponent: PobPanel,
  SettingsTabComponent: PobSettingsTab,
  HudWidgetComponent: PobHudWidgets,
  FullViewportOverlayComponent: PassiveTreeOverlay,
  ItemInsightComponent: PobItemInsight,
});
