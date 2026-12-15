import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, PowerOff, RotateCcw } from 'lucide-react';
import { logUiAction } from '../lib/debug-log.js';

interface PluginErrorBoundaryProps {
  pluginId: string;
  pluginName: string;
  /** Compact mode for lightweight click-through HUD widgets (fails silently to avoid obstructing gameplay). */
  silentHud?: boolean;
  onDisablePlugin?: (pluginId: string) => void;
  children: ReactNode;
}

interface PluginErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * Fault-isolation boundary for every mounted plugin UI surface (panel, HUD widget,
 * and plugin Settings tab). Guarantees that a misconfigured or crashing plugin
 * degrades gracefully without bringing down the host overlay or other plugins.
 */
export class PluginErrorBoundary extends Component<
  PluginErrorBoundaryProps,
  PluginErrorBoundaryState
> {
  state: PluginErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): PluginErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected plugin rendering error.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logUiAction(
      'plugin:renderError',
      {
        pluginId: this.props.pluginId,
        error: error.message,
        componentStack: info.componentStack?.slice(0, 400),
      },
      'error',
    );
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.silentHud) {
      return null;
    }

    return (
      <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-red-500/35 bg-obsidian-950/90 p-6 text-center">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-red-500/40 bg-red-500/15 text-red-300">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h3 className="mt-3 text-sm font-bold text-zinc-100">
          Plugin “{this.props.pluginName}” encountered an error
        </h3>
        <p className="mt-1 max-w-md text-xs text-zinc-400">
          The host application and all other plugins remain isolated and unaffected.
        </p>
        <div className="mt-2 max-w-md rounded-lg border border-zinc-800 bg-obsidian-900 px-3 py-1.5 font-mono text-[11px] text-red-300">
          {this.state.errorMessage}
        </div>
        <div className="mt-4 flex items-center gap-2">
          <button
            onClick={this.handleReset}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reload Plugin View
          </button>
          {this.props.onDisablePlugin && (
            <button
              onClick={() => this.props.onDisablePlugin!(this.props.pluginId)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/15 px-3 py-1.5 text-xs font-semibold text-red-200 hover:bg-red-500/25"
            >
              <PowerOff className="h-3.5 w-3.5" />
              Disable Plugin
            </button>
          )}
        </div>
      </div>
    );
  }
}
