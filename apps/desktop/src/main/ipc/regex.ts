/**
 * IPC: base-item search, saved search presets, and sending a search expression to the game
 * (`regex:*`).
 *
 * @module
 */
import { clipboard } from 'electron';
import {
  DEFAULT_STARTER_REGEX_PRESETS,
  searchPoE2BaseItems,
  type SavedRegexPreset,
} from '@poetoolkit/core';
import type { MainContext } from '../context.js';
import { createHandleIpc } from './handle-ipc.js';

/**
 * Registers `regex:searchBaseItems`, `regex:savePreset`, `regex:updatePreset`,
 * `regex:loadStarterPresets`, `regex:deletePreset`, `regex:togglePinPreset`, and
 * `regex:sendToGame`.
 *
 * `regex:sendToGame` focuses the game, waits up to 220 ms for it to take foreground focus, and
 * performs exactly one paste through `sendSingleActionText`, which enforces the GGG ToS
 * single-action rule.
 *
 * @param ctx - Host context.
 */
export function registerRegexHandlers(ctx: MainContext): void {
  const handleIpc = createHandleIpc(ctx);
  const { settings, nativeBridge } = ctx;

  handleIpc(
    'regex:searchBaseItems',
    async (_ev, query: string) => {
      const extraOfficial = ctx.services.trade.getKnownBaseTypes();
      return searchPoE2BaseItems(query, extraOfficial, 16);
    },
    (query) => ({ query }),
  );

  handleIpc(
    'regex:savePreset',
    async (_ev, preset: Omit<SavedRegexPreset, 'id' | 'createdAtMs'>) => {
      const current = settings.get();
      const nextPreset: SavedRegexPreset = {
        ...preset,
        target: preset.target ?? 'both',
        baseItems: preset.baseItems ?? [],
        selectedStats: preset.selectedStats ?? [],
        id: `preset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        createdAtMs: Date.now(),
      };
      return settings.update({
        savedRegexPresets: [nextPreset, ...current.savedRegexPresets],
      });
    },
    (preset) => ({ name: preset.name, target: preset.target, regex: preset.regex }),
  );

  handleIpc(
    'regex:updatePreset',
    async (_ev, preset: SavedRegexPreset) => {
      const current = settings.get();
      return settings.update({
        savedRegexPresets: current.savedRegexPresets.map((p) =>
          p.id === preset.id
            ? {
                ...preset,
                target: preset.target ?? 'both',
                baseItems: preset.baseItems ?? [],
                selectedStats: preset.selectedStats ?? [],
              }
            : p,
        ),
      });
    },
    (preset) => ({ id: preset.id, name: preset.name, target: preset.target, regex: preset.regex }),
  );

  handleIpc('regex:loadStarterPresets', async () => {
    const current = settings.get();
    const existingNames = new Set(
      current.savedRegexPresets.map((p) => p.name.trim().toLowerCase()),
    );
    const additions: SavedRegexPreset[] = DEFAULT_STARTER_REGEX_PRESETS.filter(
      (s) => !existingNames.has(s.name.trim().toLowerCase()),
    ).map((s, idx) => ({
      ...s,
      id: `starter_${Date.now()}_${idx}`,
      createdAtMs: Date.now() - idx * 10,
    }));
    if (additions.length === 0) return current;
    return settings.update({
      savedRegexPresets: [...current.savedRegexPresets, ...additions],
    });
  });

  handleIpc(
    'regex:deletePreset',
    async (_ev, id: string) => {
      const current = settings.get();
      return settings.update({
        savedRegexPresets: current.savedRegexPresets.filter((p) => p.id !== id),
      });
    },
    (id) => ({ id }),
  );

  handleIpc(
    'regex:togglePinPreset',
    async (_ev, id: string) => {
      const current = settings.get();
      return settings.update({
        savedRegexPresets: current.savedRegexPresets.map((p) =>
          p.id === id ? { ...p, pinned: !p.pinned } : p,
        ),
      });
    },
    (id) => ({ id }),
  );

  handleIpc(
    'regex:sendToGame',
    async (_ev, regex: string) => {
      if (typeof regex !== 'string' || /[\r\n\0]/.test(regex) || regex.length > 256) {
        return { ok: false, error: 'Search text must be a single line of at most 256 characters.' };
      }
      const status = nativeBridge.overlay.getStatus();
      const focusWaitStart = Date.now();
      if (status.gameAttached) {
        nativeBridge.overlay.focusGameTarget();
        // Wait for PoE 2 to settle into Win32 foreground focus (electron-overlay-window polls at 83ms)
        const deadline = Date.now() + 220;
        await new Promise((resolve) => setTimeout(resolve, 60));
        while (!nativeBridge.overlay.getStatus().gameFocused && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 15));
        }
      }
      const afterFocus = nativeBridge.overlay.getStatus();
      ctx.log('info', 'INPUT', 'regex:sendToGame:dispatch', {
        regex,
        gameAttached: status.gameAttached,
        gameFocusedAfterWait: afterFocus.gameFocused,
        focusWaitMs: Date.now() - focusWaitStart,
      });
      // Only dispatch synthetic Ctrl+F/Ctrl+V when PoE 2 actually regained focus; otherwise
      // copy to clipboard without sending keystrokes into an unrelated foreground window.
      return nativeBridge.input.sendSingleActionText(clipboard, regex, 'search-paste', {
        forceDispatch: afterFocus.gameFocused,
      });
    },
    (regex) => ({ regex }),
  );
}
