/**
 * Renderer-side plugin contract: how a core plugin (`PluginDefinition` in `@poetoolkit/core`)
 * gets its React panel, isolated Settings tab, and optional in-game HUD widgets.
 *
 * The host shell (`App.tsx`) and `SettingsPanel.tsx` iterate over `RENDERER_PLUGINS`, filtered by
 * the live plugin snapshots, so a plugin never edits either file. Every surface declared here is
 * mounted inside its own `PluginErrorBoundary`.
 *
 * @module
 */
import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { BuiltinPluginId, PluginRuntimeSnapshot } from '@poetoolkit/core';

/** Props passed to {@link RendererPluginDescriptor.PanelComponent}. */
export interface RendererPluginPanelProps {
  /**
   * `true` when mounted inside a compact `FloatingOverlayCard` directly over Path of Exile 2;
   * `false`/absent when mounted in the full Companion window. Use it to tighten spacing.
   */
  compactOverlay?: boolean;
}

/**
 * Props passed to {@link RendererPluginDescriptor.SettingsTabComponent}.
 *
 * @typeParam TConfig - The plugin's configuration type (`z.infer` of its `configSchema`).
 */
export interface RendererPluginSettingsProps<TConfig = Record<string, unknown>> {
  /** Live snapshot of the plugin: `manifest`, `enabled`, validated `config`, `lastError`. */
  snapshot: PluginRuntimeSnapshot<TConfig>;
  /**
   * Validates `patch` against the plugin's Zod schema in Main, persists it atomically to
   * SQLite, and broadcasts the new snapshot. Invalid patches show a warning toast and leave the
   * config unchanged.
   *
   * @param patch - Top-level config keys to change.
   */
  onUpdateConfig: (patch: Partial<TConfig>) => Promise<void>;
  /** Resets the plugin's config to its `defaultConfig`. */
  onResetConfig: () => Promise<void>;
}

/**
 * UI-layer descriptor that binds a core plugin to its React surfaces.
 *
 * Register one per plugin in `RENDERER_PLUGINS` (`plugins/index.ts`), created with
 * {@link defineRendererPlugin}. The host then provides, with no other edits: a navigation tab
 * and floating overlay card, a dynamic Settings tab shown only while the plugin is enabled, its
 * hotkey and panel-layout rows in Settings, HUD widget mounting, and error isolation.
 *
 * @typeParam TConfig - The plugin's configuration type.
 */
export interface RendererPluginDescriptor<TConfig = Record<string, unknown>> {
  /** Must equal the core `PluginManifest.id` registered in `PluginRegistry`. */
  id: BuiltinPluginId;
  /** Key of the plugin's memorized overlay position/size in `AppSettings.panelLayouts`; normally equal to `id`. */
  panelId: BuiltinPluginId;
  /** Short navigation label shown in Companion Mode and Settings tabs. */
  tabLabel: string;
  /** Header title of the draggable floating card shown over PoE 2. */
  overlayTitle: string;
  /**
   * Label of this plugin's row in Settings → Hotkeys (only used when the core manifest declares a
   * `hotkeyAction`). Defaults to {@link RendererPluginDescriptor.overlayTitle}.
   */
  hotkeyLabel?: string;
  /** Label of this plugin's row in Settings → Panel Layouts. Defaults to {@link RendererPluginDescriptor.overlayTitle}. */
  layoutLabel?: string;
  /** Lucide icon shown in navigation tabs, Settings tabs, and the Installed Plugins list. */
  icon: LucideIcon;
  /** Primary feature UI, rendered in the Companion window and in the in-game floating card. */
  PanelComponent: ComponentType<RendererPluginPanelProps>;
  /** Dedicated Settings tab, rendered only while the plugin is enabled. */
  SettingsTabComponent: ComponentType<RendererPluginSettingsProps<TConfig>>;
  /**
   * Optional widget rendered over the game **only** in click-through `hud-passthrough` mode
   * while the plugin is enabled (example: `TownVendorPresetBar`).
   *
   * Keep its root `pointer-events-none`, or follow the hover-capture contract (global
   * `mousemove` bounds tracking + `setOverlayMousePassthrough`) described in the plugin guide.
   */
  HudWidgetComponent?: ComponentType;
  /**
   * Optional widget rendered across HUD, interactive, and Companion modes while the plugin is
   * enabled (example: the Stash Rail arrows).
   */
  OverlayBackdropWidgetComponent?: ComponentType;
  /**
   * Optional full-window calibration surface (example: the Stash Rail calibrator), mounted while
   * the store's `stashCalibrating` flag ({@link ToolkitState}) is `true` and the plugin is
   * enabled. In interactive mode it replaces the floating cards; in Companion mode it is drawn
   * over the window.
   *
   * At most one enabled plugin should declare it. While no enabled plugin does, the host resets
   * `stashCalibrating` to `false`, so disabling the plugin ends calibration.
   */
  CalibrationOverlayComponent?: ComponentType;
  /**
   * Optional full-viewport interactive overlay surface (example: the translucent PoB Passive Tree
   * Overlay), mounted while the store's `fullViewportOverlayPluginId` ({@link ToolkitState}) equals
   * this plugin's `id` and the plugin is enabled. Open it from a manifest secondary hotkey with
   * `opensFullViewportOverlay: true`, or with `setFullViewportOverlay(id)`.
   */
  FullViewportOverlayComponent?: ComponentType;
  /**
   * Optional insight about an item another plugin is showing (example: the PoB upgrade delta strip
   * inside the Price Check panel). Hosts of item views render every enabled plugin's insight, each
   * inside that plugin's own `PluginErrorBoundary`, so the two plugins never import each other.
   */
  ItemInsightComponent?: ComponentType<RendererItemInsightProps>;
}

/** Props passed to {@link RendererPluginDescriptor.ItemInsightComponent}. */
export interface RendererItemInsightProps {
  /** Raw in-game clipboard text of the item being viewed. */
  rawItemText: string;
}

/**
 * A renderer descriptor whose configuration type has been erased, as stored in
 * `RENDERER_PLUGINS`.
 */
// `any` (not `unknown`) because the Settings tab props are contravariant in TConfig.
export type AnyRendererPluginDescriptor = RendererPluginDescriptor<any>;

/**
 * Declares a renderer plugin descriptor with full type inference.
 *
 * Identity function: it returns `descriptor` unchanged, but infers `TConfig` from the Settings
 * tab component so `snapshot.config` and `onUpdateConfig` are typed.
 *
 * @typeParam TConfig - The plugin's configuration type.
 * @param descriptor - The plugin's UI surfaces and labels.
 * @returns The same descriptor.
 *
 * @example
 * ```tsx
 * export const sessionTrackerRendererPlugin = defineRendererPlugin<SessionTrackerConfig>({
 *   id: 'session-tracker',
 *   panelId: 'session-tracker',
 *   tabLabel: 'Session',
 *   overlayTitle: 'Session & Zone Timer',
 *   icon: Timer,
 *   PanelComponent: SessionTrackerPanel,
 *   SettingsTabComponent: SessionTrackerSettingsTab,
 *   HudWidgetComponent: SessionTimerHudWidget,
 * });
 * ```
 */
export function defineRendererPlugin<TConfig>(
  descriptor: RendererPluginDescriptor<TConfig>,
): RendererPluginDescriptor<TConfig> {
  return descriptor;
}
