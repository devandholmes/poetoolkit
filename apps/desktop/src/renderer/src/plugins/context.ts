/**
 * React context exposing the currently enabled renderer plugin descriptors to host components
 * that render cross-plugin extension slots (for example item insights), without those components
 * importing `RENDERER_PLUGINS` (which would create an import cycle through the plugins themselves).
 *
 * @module
 */
import { createContext, useContext } from 'react';
import type { AnyRendererPluginDescriptor } from './types.js';

/** Enabled renderer plugin descriptors, provided by `App.tsx`. */
export const EnabledRendererPluginsContext = createContext<ReadonlyArray<AnyRendererPluginDescriptor>>([]);

/** Returns the enabled renderer plugin descriptors provided by the host shell. */
export function useEnabledRendererPlugins(): ReadonlyArray<AnyRendererPluginDescriptor> {
  return useContext(EnabledRendererPluginsContext);
}
