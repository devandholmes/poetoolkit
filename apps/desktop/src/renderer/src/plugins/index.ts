import { communityRendererPlugin } from './community-plugin.js';
import { pobRendererPlugin } from './pob-plugin.js';
import { priceCheckRendererPlugin } from './price-check-plugin.js';
import { regexSearchRendererPlugin } from './regex-search-plugin.js';
import { wikiLookupRendererPlugin } from './wiki-lookup-plugin.js';
import type { AnyRendererPluginDescriptor } from './types.js';

export {
  defineRendererPlugin,
  type AnyRendererPluginDescriptor,
  type RendererPluginDescriptor,
  type RendererPluginPanelProps,
  type RendererPluginSettingsProps,
} from './types.js';

/**
 * Central UI registry of renderer-side plugin descriptors.
 *
 * Each entry binds a core `PluginDefinition` (registered in `@poetoolkit/core`)
 * to its React feature panel, isolated Settings tab, and optional in-game HUD widgets.
 * Order here is the navigation order; keep it aligned with `BUILTIN_PLUGINS`.
 */
export const RENDERER_PLUGINS: ReadonlyArray<AnyRendererPluginDescriptor> = [
  priceCheckRendererPlugin,
  regexSearchRendererPlugin,
  wikiLookupRendererPlugin,
  pobRendererPlugin,
  communityRendererPlugin,
];

/**
 * Looks up a renderer descriptor by plugin ID.
 *
 * @param id - Plugin ID.
 * @returns The descriptor, or `undefined` when no renderer plugin has that ID.
 */
export function getRendererPlugin(id: string): AnyRendererPluginDescriptor | undefined {
  return RENDERER_PLUGINS.find((p) => p.id === id);
}
