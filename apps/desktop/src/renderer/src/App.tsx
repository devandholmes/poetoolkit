import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDownToLine,
  Compass,
  Minus,
  Puzzle,
  Settings,
  X,
} from 'lucide-react';
import { useToolkitStore } from './store/useToolkitStore.js';
import { FloatingOverlayCard } from './components/FloatingOverlayCard.js';
import { SettingsPanel } from './components/SettingsPanel.js';
import { PluginErrorBoundary } from './components/PluginErrorBoundary.js';
import { RENDERER_PLUGINS } from './plugins/index.js';
import { EnabledRendererPluginsContext } from './plugins/context.js';
import { cn } from './lib/utils.js';
import appLogoSvg from './assets/icon.svg';

export function App() {
  const plugins = useToolkitStore((s) => s.plugins);
  const enabledPlugins = useMemo(() => selectEnabledRendererPlugins(plugins), [plugins]);
  return (
    <EnabledRendererPluginsContext.Provider value={enabledPlugins}>
      <AppShell enabledPlugins={enabledPlugins} />
    </EnabledRendererPluginsContext.Provider>
  );
}

function selectEnabledRendererPlugins(
  plugins: ReadonlyArray<{ manifest: { id: string }; enabled: boolean }>,
): typeof RENDERER_PLUGINS {
  if (plugins.length === 0) return RENDERER_PLUGINS;
  return RENDERER_PLUGINS.filter((desc) => {
    const snap = plugins.find((p) => p.manifest.id === desc.id);
    return snap ? snap.enabled : true;
  });
}

function AppShell({ enabledPlugins }: { enabledPlugins: typeof RENDERER_PLUGINS }) {
  const {
    initialized,
    appVersion,
    activeTab,
    settings,
    plugins,
    overlayStatus,
    economy,
    availableLeagues,
    currentZone,
    stashCalibrating,
    fullViewportOverlayPluginId,
    updateState,
    toast,
    initialize,
    setActiveTab,
    setPluginEnabled,
    setStashCalibrating,
    setFullViewportOverlay,
    updateSettings,
    dismissOverlayToGame,
  } = useToolkitStore();

  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void initialize().catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [initialize, attempt]);

  // Escape immediately dismisses overlay back to PoE 2
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (!ev.defaultPrevented && !ev.isComposing && ev.key === 'Escape') {
        if (fullViewportOverlayPluginId) {
          setFullViewportOverlay(null);
          if (overlayStatus.gameAttached && overlayStatus.mode === 'interactive') {
            void dismissOverlayToGame();
          }
          return;
        }
        if (stashCalibrating) {
          setStashCalibrating(false);
          return;
        }
        if (overlayStatus.gameAttached && overlayStatus.mode === 'interactive') {
          void dismissOverlayToGame();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    fullViewportOverlayPluginId,
    stashCalibrating,
    overlayStatus.gameAttached,
    overlayStatus.mode,
    setFullViewportOverlay,
    setStashCalibrating,
    dismissOverlayToGame,
  ]);

  // Calibration is owned by the enabled plugin that declares a calibration overlay (the regex
  // plugin's Stash Rail calibrator); when none is enabled, calibration ends.
  const calibrationPlugin = enabledPlugins.find((desc) => desc.CalibrationOverlayComponent) ?? null;
  const CalibrationOverlay = calibrationPlugin?.CalibrationOverlayComponent ?? null;
  useEffect(() => {
    if (stashCalibrating && !CalibrationOverlay) setStashCalibrating(false);
  }, [stashCalibrating, CalibrationOverlay, setStashCalibrating]);

  // Full-viewport overlay owned by the plugin named in the store (e.g. the PoB passive tree);
  // it closes automatically when that plugin is disabled or has no such surface.
  const fullOverlayPlugin =
    (fullViewportOverlayPluginId &&
      enabledPlugins.find(
        (desc) => desc.id === fullViewportOverlayPluginId && desc.FullViewportOverlayComponent,
      )) ||
    null;
  const FullViewportOverlay = fullOverlayPlugin?.FullViewportOverlayComponent ?? null;
  const fullOverlayOpen = Boolean(fullOverlayPlugin && FullViewportOverlay);
  useEffect(() => {
    if (fullViewportOverlayPluginId && !fullOverlayOpen) setFullViewportOverlay(null);
  }, [fullViewportOverlayPluginId, fullOverlayOpen, setFullViewportOverlay]);

  const activePlugin = enabledPlugins.find((p) => p.id === activeTab) ?? null;

  const hasPendingUpdate =
    updateState.status === 'update-available' || updateState.status === 'ready-to-install';

  // ---- MODE 1: IN-GAME CLICK-THROUGH HUD (minimal, zero clutter) ----
  if (overlayStatus.gameAttached && overlayStatus.mode === 'hud-passthrough') {
    return (
      <div className="pointer-events-none relative flex h-full w-full flex-col items-center p-2">
        {settings.hudVisible && (
          <div className="hud-summary inline-flex max-w-full flex-wrap items-center justify-center gap-2 rounded-xl border border-amber-500/25 bg-obsidian-950/95 px-3 py-1 text-[11px] shadow-md backdrop-blur-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span className="font-semibold tracking-wide text-amber-300">PoEToolkit</span>
            <span className="border-l border-zinc-700/80 pl-2 text-[10px] font-medium text-amber-200/90">
              {settings.league}
            </span>
            {currentZone && (
              <span className="border-l border-zinc-700/80 pl-2 text-zinc-200">{currentZone}</span>
            )}
            <span className="border-l border-zinc-700/80 pl-2 text-[10px] text-zinc-400">
              {settings.hotkeys.openSettings} Settings
            </span>
            {hasPendingUpdate && updateState.latestVersion && (
              <span className="border-l border-emerald-500/40 pl-2 text-[10px] font-semibold text-emerald-300">
                v{updateState.latestVersion} available
              </span>
            )}
          </div>
        )}

        {enabledPlugins.map((desc) => {
          const HudWidget = desc.HudWidgetComponent;
          const BackdropWidget = desc.OverlayBackdropWidgetComponent;
          return (
            <div key={desc.id} className="contents">
              {HudWidget && (
                <PluginErrorBoundary pluginId={desc.id} pluginName={desc.tabLabel} silentHud>
                  <HudWidget />
                </PluginErrorBoundary>
              )}
              {BackdropWidget && (
                <PluginErrorBoundary pluginId={desc.id} pluginName={desc.tabLabel} silentHud>
                  <BackdropWidget />
                </PluginErrorBoundary>
              )}
            </div>
          );
        })}

        <AnimatePresence>
          {toast && (
            <motion.div
              key={toast.id}
              role={toast.tone === 'warn' ? 'alert' : 'status'}
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="mt-2 rounded-lg border border-amber-500/40 bg-obsidian-950/90 px-3 py-1.5 text-xs text-amber-200 shadow-lg"
            >
              {toast.message}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  // ---- MODE 2: IN-GAME DRAGGABLE, RESIZABLE FLOATING POPOVERS (transparent backdrop!) ----
  if (overlayStatus.gameAttached && overlayStatus.mode === 'interactive') {
    return (
      <div
        onClick={() => {
          if (!stashCalibrating && !fullOverlayOpen) void dismissOverlayToGame();
        }}
        className="relative h-full w-full bg-transparent"
      >
        {fullOverlayOpen && fullOverlayPlugin && FullViewportOverlay ? (
          <PluginErrorBoundary
            pluginId={fullOverlayPlugin.id}
            pluginName={fullOverlayPlugin.overlayTitle}
            onDisablePlugin={(id) => void setPluginEnabled(id, false)}
          >
            <FullViewportOverlay />
          </PluginErrorBoundary>
        ) : stashCalibrating && calibrationPlugin && CalibrationOverlay ? (
          <PluginErrorBoundary
            pluginId={calibrationPlugin.id}
            pluginName={calibrationPlugin.overlayTitle}
            onDisablePlugin={(id) => void setPluginEnabled(id, false)}
          >
            <CalibrationOverlay />
          </PluginErrorBoundary>
        ) : (
          <>
            {enabledPlugins.map((desc) => {
              const BackdropWidget = desc.OverlayBackdropWidgetComponent;
              if (!BackdropWidget) return null;
              return (
                <PluginErrorBoundary
                  key={desc.id}
                  pluginId={desc.id}
                  pluginName={desc.tabLabel}
                  silentHud
                >
                  <BackdropWidget />
                </PluginErrorBoundary>
              );
            })}

            {activePlugin ? (
              <FloatingOverlayCard
                panelId={activePlugin.panelId}
                title={activePlugin.overlayTitle}
              >
                <PluginErrorBoundary
                  key={activePlugin.id}
                  pluginId={activePlugin.id}
                  pluginName={activePlugin.overlayTitle}
                  onDisablePlugin={(id) => void setPluginEnabled(id, false)}
                >
                  <activePlugin.PanelComponent compactOverlay />
                </PluginErrorBoundary>
              </FloatingOverlayCard>
            ) : (
              <FloatingOverlayCard panelId="settings" title="PoEToolkit Settings & Plugins">
                <SettingsPanel />
              </FloatingOverlayCard>
            )}
          </>
        )}

        <AnimatePresence>
          {toast && (
            <motion.div
              key={toast.id}
              role={toast.tone === 'warn' ? 'alert' : 'status'}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              className="pointer-events-none fixed right-6 bottom-6 z-50 rounded-xl border border-amber-500/40 bg-obsidian-950/95 px-3.5 py-2 text-xs text-amber-200 shadow-2xl"
            >
              {toast.message}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  // ---- MODE 3: STREAMLINED COMPANION WINDOW (when PoE 2 is closed) ----
  const navItems = [
    ...enabledPlugins.map((desc) => ({
      id: desc.id,
      label: desc.tabLabel,
      icon: desc.icon,
    })),
    { id: 'settings' as const, label: 'Settings', icon: Settings },
  ];

  return (
    <div className="flex h-full w-full p-1">
      <div
        data-companion=""
        className="relative flex h-full w-full flex-col overflow-hidden rounded-2xl border border-amber-500/25 bg-obsidian-950/96 shadow-2xl backdrop-blur-xl"
      >
        <header className="app-drag-region flex shrink-0 gap-2 items-center justify-between border-b border-zinc-800/90 bg-obsidian-900/95 px-3.5 py-2">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <img
                src={appLogoSvg}
                alt="PoEToolkit logo"
                className="h-6 w-6 shrink-0 rounded-md shadow-sm ring-1 ring-amber-500/35"
              />
              <div className="hidden items-baseline gap-1.5 min-[480px]:flex">
                <span className="text-xs font-bold tracking-tight text-zinc-100">PoEToolkit</span>
                <span className="font-mono text-[9px] text-zinc-500">v{appVersion}</span>
              </div>
              {/* Quick 1-click League Selector right in the header */}
              <select
                aria-label="Active Path of Exile 2 league"
                value={settings.league}
                onChange={(e) =>
                  void updateSettings({ league: e.target.value, autoDetectLeague: false })
                }
                className="app-no-drag min-w-0 max-w-48 truncate rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-200 focus:outline-none"
              >
                {availableLeagues.map((lg) => (
                  <option key={lg} value={lg} className="bg-obsidian-950 text-zinc-100">
                    {lg}
                  </option>
                ))}
                {!availableLeagues.includes(settings.league) && (
                  <option value={settings.league} className="bg-obsidian-950 text-zinc-100">
                    {settings.league}
                  </option>
                )}
              </select>
            </div>
          </div>

          <div className="app-no-drag flex items-center gap-1.5">
            {currentZone && (
              <span className="hidden max-w-[26vw] items-center gap-1 text-[11px] text-zinc-400 lg:inline-flex">
                <Compass className="h-3 w-3 text-amber-400" />
                <span className="truncate" title={currentZone}>{currentZone}</span>
              </span>
            )}
            {economy.divineToExalted && (
              <span className="hidden rounded bg-obsidian-950 px-2 py-0.5 font-mono text-[10px] text-amber-200 ring-1 ring-zinc-800 sm:inline">
                1 Div ≈ {economy.divineToExalted} Ex
              </span>
            )}
            {hasPendingUpdate && updateState.latestVersion && (
              <button
                onClick={() => setActiveTab('settings')}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                title="Open Settings to download and install the latest GitHub release"
              >
                <ArrowDownToLine className="h-3 w-3" />
                {updateState.status === 'ready-to-install'
                  ? `Install v${updateState.latestVersion}`
                  : `v${updateState.latestVersion}`}
              </button>
            )}
            <div className="ml-1 flex items-center gap-0.5 border-l border-zinc-800 pl-1.5">
              <button
                onClick={() => void window.poetoolkit.minimizeWindow()}
                className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                disabled={import.meta.env.MODE === 'browser-demo'}
                title={import.meta.env.MODE === 'browser-demo' ? 'Minimize requires Electron' : 'Minimize'}
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => void window.poetoolkit.closeApp()}
                className="rounded-md p-1 text-zinc-400 hover:bg-red-500/20 hover:text-red-300"
                disabled={import.meta.env.MODE === 'browser-demo'}
                title={import.meta.env.MODE === 'browser-demo' ? 'Quit requires Electron' : 'Quit'}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </header>
        <nav aria-label="Toolkit" className="tool-navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                title={item.label}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                  active
                    ? 'bg-amber-500/18 text-amber-200 ring-1 ring-amber-500/40'
                    : 'text-zinc-400 hover:bg-obsidian-850 hover:text-zinc-100',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <main className="tool-panel min-h-0 flex-1 overflow-auto p-2 sm:p-3">
          {!initialized && failed ? (
            <div role="alert" className="grid h-full place-content-center gap-3 text-center text-sm text-zinc-200">
              <p>Couldn’t load PoEToolkit. Check that the app is running and try again.</p>
              <button className="justify-self-center rounded-lg bg-amber-300 px-4 py-2 font-semibold text-black"
                onClick={() => { setFailed(false); retry((n) => n + 1); }}>
                Try again
              </button>
            </div>
          ) : !initialized ? (
            <div className="flex h-full items-center justify-center text-xs text-zinc-400">
              Initializing PoEToolkit v{appVersion}...
            </div>
          ) : activeTab === 'settings' ? (
            <SettingsPanel />
          ) : activePlugin ? (
            <PluginErrorBoundary
              key={activePlugin.id}
              pluginId={activePlugin.id}
              pluginName={activePlugin.overlayTitle}
              onDisablePlugin={(id) => void setPluginEnabled(id, false)}
            >
              <activePlugin.PanelComponent />
            </PluginErrorBoundary>
          ) : (
            <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-obsidian-900/40 p-8 text-center">
              <Puzzle className="h-8 w-8 text-amber-400/75" />
              <h3 className="mt-2.5 text-sm font-bold text-zinc-100">No active plugins</h3>
              <p className="mt-1 max-w-sm text-xs text-zinc-400">
                Enable a plugin in Settings to restore its tab and hotkeys.
              </p>
              <button
                onClick={() => setActiveTab('settings')}
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
              >
                <Settings className="h-3.5 w-3.5" />
                Manage plugins
              </button>
            </div>
          )}
        </main>

        {enabledPlugins.map((desc) => {
          const BackdropWidget = desc.OverlayBackdropWidgetComponent;
          if (!BackdropWidget) return null;
          return (
            <PluginErrorBoundary
              key={desc.id}
              pluginId={desc.id}
              pluginName={desc.tabLabel}
              silentHud
            >
              <BackdropWidget />
            </PluginErrorBoundary>
          );
        })}

        <AnimatePresence>
          {toast && (
            <motion.div
              key={toast.id}
              role={toast.tone === 'warn' ? 'alert' : 'status'}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              className={cn(
                'pointer-events-none absolute right-4 bottom-4 z-40 rounded-xl border px-3 py-1.5 text-xs font-medium shadow-xl backdrop-blur-md',
                toast.tone === 'success'
                  ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-200'
                  : toast.tone === 'warn'
                    ? 'border-amber-500/45 bg-amber-950/90 text-amber-200'
                    : 'border-zinc-700 bg-obsidian-900/95 text-zinc-200',
              )}
            >
              {toast.message}
            </motion.div>
          )}
        </AnimatePresence>

        {stashCalibrating && calibrationPlugin && CalibrationOverlay && (
          <PluginErrorBoundary
            pluginId={calibrationPlugin.id}
            pluginName={calibrationPlugin.overlayTitle}
            onDisablePlugin={(id) => void setPluginEnabled(id, false)}
          >
            <CalibrationOverlay />
          </PluginErrorBoundary>
        )}

        {fullOverlayOpen && fullOverlayPlugin && FullViewportOverlay && (
          <PluginErrorBoundary
            pluginId={fullOverlayPlugin.id}
            pluginName={fullOverlayPlugin.overlayTitle}
            onDisablePlugin={(id) => void setPluginEnabled(id, false)}
          >
            <FullViewportOverlay />
          </PluginErrorBoundary>
        )}
      </div>
    </div>
  );
}
