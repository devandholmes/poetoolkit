import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { OverlayPanelId, PluginRuntimeSnapshot, ToolModuleId } from '@poetoolkit/core';

export interface RendererPluginPanelProps {
  /** True when rendered inside an in-game floating overlay card directly over Path of Exile 2. */
  compactOverlay?: boolean;
}

export interface RendererPluginSettingsProps<TConfig = Record<string, unknown>> {
  snapshot: PluginRuntimeSnapshot<TConfig>;
  onUpdateConfig: (patch: Partial<TConfig>) => Promise<void>;
  onResetConfig: () => Promise<void>;
}

/**
 * UI-layer descriptor that binds a core plugin (`@poetoolkit/core` PluginDefinition)
 * to its React panel, isolated Settings tab, and optional in-game HUD widget.
 *
 * Adding a new built-in or forked plugin requires registering one descriptor in
 * `apps/desktop/src/renderer/src/plugins/index.ts` — no core host rewrites required.
 */
export interface RendererPluginDescriptor<TConfig = Record<string, unknown>> {
  /** Must match the core `PluginManifest.id` registered in `PluginRegistry`. */
  id: Exclude<ToolModuleId, 'settings'>;
  /** Panel layout key for memorized overlay position/size. */
  panelId: Exclude<OverlayPanelId, 'settings'>;
  /** Short navigation label shown in Companion Mode & Settings tabs. */
  tabLabel: string;
  /** Floating card title shown over PoE 2 in interactive overlay mode. */
  overlayTitle: string;
  /** Icon shown in the navigation bar, Settings tabs, and Installed Plugins list. */
  icon: LucideIcon;
  /** Primary feature UI component. */
  PanelComponent: ComponentType<RendererPluginPanelProps>;
  /** Dedicated isolated Settings tab rendered only while this plugin is enabled. */
  SettingsTabComponent: ComponentType<RendererPluginSettingsProps<TConfig>>;
  /** Optional click-through HUD widget rendered over PoE 2 while this plugin is enabled. */
  HudWidgetComponent?: ComponentType;
  /** Optional secondary overlay widget rendered in both HUD and interactive modes (e.g., Stash Rail). */
  OverlayBackdropWidgetComponent?: ComponentType;
}
