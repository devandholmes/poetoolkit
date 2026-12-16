import { describe, expect, it } from 'vitest';
import { createDefaultPluginRegistry } from './builtins.js';
import { findAutoOpenTrigger, type PluginAutoOpenOwner } from './auto-open.js';

const vendorTrigger = {
  gameLogEvent: 'vendor-interaction' as const,
  configToggle: 'openOnVendor',
  panelParams: { preferredRegexTarget: 'vendor' },
};

function owner(overrides: Partial<PluginAutoOpenOwner> & { id?: string } = {}): PluginAutoOpenOwner {
  return {
    manifest: {
      id: overrides.id ?? 'vendor-helper',
      hotkeyAction: 'regexBuilder',
      autoOpenTriggers: [vendorTrigger],
      ...overrides.manifest,
    },
    enabled: overrides.enabled,
    config: overrides.config ?? { openOnVendor: true },
  };
}

describe('findAutoOpenTrigger', () => {
  it('matches an enabled plugin whose toggle is on', () => {
    const plugin = owner();
    expect(findAutoOpenTrigger([plugin], 'vendor-interaction')).toEqual({
      plugin,
      trigger: vendorTrigger,
    });
  });

  it('ignores other event types, disabled plugins, and plugins without a hotkey', () => {
    expect(findAutoOpenTrigger([owner()], 'zone-entered')).toBeUndefined();
    expect(findAutoOpenTrigger([owner({ enabled: false })], 'vendor-interaction')).toBeUndefined();
    const noHotkey = owner({ manifest: { id: 'x', hotkeyAction: undefined } });
    expect(findAutoOpenTrigger([noHotkey], 'vendor-interaction')).toBeUndefined();
    const noTriggers = owner({ manifest: { id: 'y', autoOpenTriggers: undefined } });
    expect(findAutoOpenTrigger([noTriggers], 'vendor-interaction')).toBeUndefined();
  });

  it('respects the config toggle, and fires without one', () => {
    expect(
      findAutoOpenTrigger([owner({ config: { openOnVendor: false } })], 'vendor-interaction'),
    ).toBeUndefined();
    expect(findAutoOpenTrigger([{ ...owner(), config: undefined }], 'vendor-interaction'))
      .toBeUndefined();
    const untoggled = owner({
      manifest: {
        id: 'always',
        hotkeyAction: 'itemLookup',
        autoOpenTriggers: [{ gameLogEvent: 'whisper' }],
      },
    });
    expect(findAutoOpenTrigger([untoggled], 'whisper')?.plugin).toBe(untoggled);
  });

  it('returns the first matching plugin in order', () => {
    const first = owner({ id: 'first' });
    const second = owner({ id: 'second' });
    expect(findAutoOpenTrigger([first, second], 'vendor-interaction')?.plugin).toBe(first);
  });

  it('opens the regex builder on vendor dialogue until its toggle is turned off', async () => {
    const registry = createDefaultPluginRegistry();
    await registry.initializeAll();
    const match = findAutoOpenTrigger(registry.listSnapshots(), 'vendor-interaction');
    expect(match?.plugin.manifest.id).toBe('regex-builder');
    expect(match?.trigger.panelParams).toEqual({ preferredRegexTarget: 'vendor' });

    await registry.updatePluginConfig('regex-builder', { autoOpenOnVendorDialogue: false });
    expect(findAutoOpenTrigger(registry.listSnapshots(), 'vendor-interaction')).toBeUndefined();
  });
});
