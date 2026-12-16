import { useEnabledRendererPlugins } from '../plugins/context.js';
import { useToolkitStore } from '../store/useToolkitStore.js';
import { PluginErrorBoundary } from './PluginErrorBoundary.js';

/** Props for {@link PluginItemInsights}. */
export interface PluginItemInsightsProps {
  /** Raw in-game clipboard text of the item being viewed. */
  rawItemText: string;
  /** Plugin hosting the item view; its own insight (if any) is not repeated. */
  hostPluginId: string;
}

/**
 * Renders every enabled plugin's `ItemInsightComponent` for an item, each inside that plugin's
 * own `PluginErrorBoundary`, so the hosting plugin never imports or depends on the contributors.
 */
export function PluginItemInsights({ rawItemText, hostPluginId }: PluginItemInsightsProps) {
  const plugins = useEnabledRendererPlugins();
  const setPluginEnabled = useToolkitStore((s) => s.setPluginEnabled);
  const contributors = plugins.filter((p) => p.id !== hostPluginId && p.ItemInsightComponent);
  if (contributors.length === 0) return null;
  return (
    <>
      {contributors.map((desc) => {
        const Insight = desc.ItemInsightComponent!;
        return (
          <PluginErrorBoundary
            key={desc.id}
            pluginId={desc.id}
            pluginName={desc.overlayTitle}
            silentHud
            onDisablePlugin={(id) => void setPluginEnabled(id, false)}
          >
            <Insight rawItemText={rawItemText} />
          </PluginErrorBoundary>
        );
      })}
    </>
  );
}
