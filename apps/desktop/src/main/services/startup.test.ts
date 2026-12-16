import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext, type TestContextOptions } from '../testing/fake-context.js';
import { detectPoeAccountSilent } from './account.js';
import { ensureStaticRegistriesLoaded } from './economy.js';
import { syncAndAutoDetectLeague } from './leagues.js';
import { syncStashWithSqliteCache } from './stash.js';
import { runZeroFrictionStartupAutomation } from './startup.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));
vi.mock('./leagues.js', () => ({ syncAndAutoDetectLeague: vi.fn(async () => ({})) }));
vi.mock('./account.js', () => ({ detectPoeAccountSilent: vi.fn(async () => ({})) }));
vi.mock('./stash.js', () => ({ syncStashWithSqliteCache: vi.fn(async () => ({})) }));
vi.mock('./economy.js', () => ({ ensureStaticRegistriesLoaded: vi.fn(async () => {}) }));

const fresh = { itemsFresh: true, statsFresh: true };

let t: TestContext;
const created: TestContext[] = [];
async function newContext(options: TestContextOptions = {}): Promise<TestContext> {
  t = await createTestContext(options);
  created.push(t);
  return t;
}
async function run(
  options: TestContextOptions & { account?: string } = {},
  hydration = fresh,
): Promise<void> {
  vi.clearAllMocks();
  await newContext(options);
  if (options.account) {
    t.ctx.settings.update({ stashSearch: { ...t.ctx.settings.get().stashSearch, accountName: options.account } });
  }
  runZeroFrictionStartupAutomation(t.ctx, hydration);
  await vi.waitFor(() => expect(syncAndAutoDetectLeague).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 0));
}
afterEach(() => {
  for (const ctx of created.splice(0)) ctx.cleanup();
});

describe('runZeroFrictionStartupAutomation', () => {
  it('detects the account when none is saved', async () => {
    await run();
    expect(detectPoeAccountSilent).toHaveBeenCalledWith(t.ctx);
    expect(syncStashWithSqliteCache).not.toHaveBeenCalled();
  });

  it('background-syncs the stash when the regex plugin config allows it', async () => {
    await run({ account: 'Exile#1234' });
    expect(syncStashWithSqliteCache).toHaveBeenCalledWith(t.ctx, 'Exile#1234', false);

    await run({
      account: 'Exile#1234',
      plugins: { 'regex-builder': { config: { autoSyncPublicStashOnStartup: false } } },
    });
    expect(syncStashWithSqliteCache).not.toHaveBeenCalled();
  });

  it('ignores the deprecated stashSearch.autoSyncOnStartup field', async () => {
    vi.clearAllMocks();
    await newContext();
    t.ctx.settings.update({
      stashSearch: { ...t.ctx.settings.get().stashSearch, accountName: 'A#1', autoSyncOnStartup: false },
    });
    runZeroFrictionStartupAutomation(t.ctx, fresh);
    await vi.waitFor(() => expect(syncStashWithSqliteCache).toHaveBeenCalled());
  });

  it('loads stale Trade2 registries', async () => {
    await run({}, { itemsFresh: true, statsFresh: false });
    expect(ensureStaticRegistriesLoaded).toHaveBeenCalledWith(t.ctx, false);
    await run();
    expect(ensureStaticRegistriesLoaded).not.toHaveBeenCalled();
  });

  it('runs the update check at most once per throttle window', async () => {
    await run();
    await vi.waitFor(() => expect(t.ctx.localDb.getCachedApi('updater:lastCheck')).not.toBeNull());
    expect(t.services.updater.checkForUpdates).toHaveBeenCalledTimes(1);

    t.services.updater.checkForUpdates.mockClear();
    runZeroFrictionStartupAutomation(t.ctx, fresh);
    expect(t.services.updater.checkForUpdates).not.toHaveBeenCalled();
  });
});
