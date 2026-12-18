/**
 * Built-in **Path of Building (PoE 2)** plugin (`pob`): isolated Zod configuration schema,
 * defaults, and {@link definePlugin} definition.
 *
 * @module
 */
import { z } from 'zod';
import { POETOOLKIT_VERSION } from '../version.js';
import { definePlugin } from './define.js';

/** Default GitHub repository slug hosting upstream PoB for Path of Exile 2. */
export const POB_UPSTREAM_GITHUB_REPO = 'PathOfBuildingCommunity/PathOfBuilding-PoE2';

/** Configuration schema of the `pob` plugin (Path of Building PoE 2 Companion). */
export const PobPluginConfigSchema = z.object({
  /** Automatically compare copied in-game items (Ctrl+C / Ctrl+Alt+C) against the active PoB build */
  autoCompareClipboardItems: z.boolean().default(true),
  /** Seconds before the HUD Item Upgrade Delta Card auto-dismisses when not hovered (0 = manual close) */
  deltaCardAutoHideSeconds: z.number().int().min(0).max(60).default(10),
  /** Show a compact PoB DPS/EHP upgrade delta pill inside the Price Check panel when both plugins are enabled */
  showDeltaInPriceCheck: z.boolean().default(true),
  /** Show the compact corner "Next Passive Nodes" HUD widget in click-through HUD mode */
  showNextPassivesHud: z.boolean().default(true),
  /** Maximum number of upcoming passive nodes shown in the Next Passive Nodes HUD widget */
  nextPassivesCount: z.number().int().min(1).max(8).default(4),
  /** Screen corner where the Next Passive Nodes HUD widget anchors */
  nextPassivesCorner: z.enum(['bottom-left', 'top-left', 'bottom-right', 'top-right']).default('bottom-left'),
  /** Also auto-paste copied passive node names into PoE 2's Ctrl+F search bar (0 server actions) */
  autoPasteNodeSearchToGame: z.boolean().default(false),
  /** Translucent backdrop opacity for the full-viewport Passive Tree Overlay (0.20–0.92) */
  treeOverlayOpacity: z.number().min(0.2).max(0.92).default(0.68),
  /** Automatically check PathOfBuildingCommunity/PathOfBuilding-PoE2 for newer releases on startup and every few hours */
  autoCheckRuntimeUpdates: z.boolean().default(true),
  /** Automatically download, smoke-verify, and activate newer PoB-PoE2 releases in the background */
  autoInstallRuntimeUpdates: z.boolean().default(false),
  /**
   * Runtime version to stay on (e.g. after a rollback); while set, nothing switches versions
   * automatically. Empty string = follow the latest verified release.
   */
  pinnedRuntimeVersion: z.string().max(32).default(''),
  /**
   * Name of your character, used to ignore level-ups of party members in `Client.txt`. Empty string
   * = learn it from the first level-up whose class matches the active build.
   */
  trackedCharacterName: z.string().max(64).default(''),
  /** Upstream GitHub repository slug (`owner/repo`) for Lua calculation engine and TreeData updates */
  upstreamRepo: z.string().min(3).default(POB_UPSTREAM_GITHUB_REPO),
  /**
   * Optional custom directory override for PoE 2's native in-game `BuildPlanner` folder.
   * Empty string = use the platform's default Path of Exile 2 `BuildPlanner` directory.
   */
  buildPlannerDirOverride: z.string().max(260).default(''),
  /** Automatically sync saved builds and passive tree edits to PoE 2's in-game `BuildPlanner` folder as `.build` files */
  autoSyncBuildPlanner: z.boolean().default(false),
});

/** Validated configuration of the `pob` plugin. */
export type PobPluginConfig = z.infer<typeof PobPluginConfigSchema>;

/** Default `pob` configuration, parsed from {@link PobPluginConfigSchema}. */
export const DEFAULT_POB_PLUGIN_CONFIG: PobPluginConfig = PobPluginConfigSchema.parse({});

/**
 * Path of Building (PoE 2) plugin (`pob`, `Ctrl+B` panel / `Ctrl+Shift+T` passive tree overlay):
 * executes upstream `PathOfBuilding-PoE2` Lua math & `TreeData` headlessly in WASM, supports
 * full build import/export (share codes, XML, `pobb.in`), clipboard item upgrade deltas,
 * translucent passive tree overlay, and level-up "Next Passive Nodes" HUD guidance.
 */
export const POB_PLUGIN = definePlugin<PobPluginConfig>({
  manifest: {
    id: 'pob',
    name: 'Path of Building (PoE 2)',
    shortLabel: 'PoB',
    version: POETOOLKIT_VERSION,
    description:
      'Headless upstream PathOfBuilding-PoE2 calculator, build import/export (codes, XML, pobb.in), clipboard upgrade deltas, translucent passive tree overlay, and level-up node HUD.',
    author: 'PoEToolkit',
    category: 'utility',
    defaultEnabled: true,
    hotkeyAction: 'pobPanel',
    defaultHotkey: 'Ctrl+B',
    trayLabel: 'Path of Building (PoE 2)',
    secondaryHotkeys: [
      {
        action: 'pobTreeOverlay',
        defaultHotkey: 'Ctrl+Shift+T',
        label: 'Toggle Passive Tree Overlay',
        trayLabel: 'PoB Passive Tree Overlay',
        opensFullViewportOverlay: true,
      },
    ],
    permissions: ['clipboard', 'game-log', 'overlay-hud', 'pob-runtime'],
  },
  configSchema: PobPluginConfigSchema,
  defaultConfig: DEFAULT_POB_PLUGIN_CONFIG,
});
