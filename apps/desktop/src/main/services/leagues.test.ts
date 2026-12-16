import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectActivePoE2League } from '@poetoolkit/native-os';
import type { LeagueSyncPayload } from '../ipc-contract.js';
import { createTestContext, type TestContext } from '../testing/fake-context.js';
import { fetchPoe2Leagues, syncAndAutoDetectLeague } from './leagues.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));
vi.mock('@poetoolkit/native-os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@poetoolkit/native-os')>()),
  detectActivePoE2League: vi.fn(),
}));

const detect = vi.mocked(detectActivePoE2League);

let t: TestContext;
beforeEach(async () => {
  t = await createTestContext();
  detect.mockReturnValue({ league: 'Hardcore', source: 'client-log', detail: 'test' } as never);
});
afterEach(() => t.cleanup());

describe('fetchPoe2Leagues', () => {
  it('serves cached leagues unless forced, and caches live ones', async () => {
    t.services.trade.fetchLeagues.mockResolvedValue([{ id: 'Standard' }, { id: 'Hardcore' }]);
    expect(await fetchPoe2Leagues(t.ctx)).toEqual(['Standard', 'Hardcore']);
    expect(t.ctx.localDb.getCachedApi('trade2:leagues')).toEqual(['Standard', 'Hardcore']);

    t.services.trade.fetchLeagues.mockResolvedValue([{ id: 'Other' }]);
    expect(await fetchPoe2Leagues(t.ctx)).toEqual(['Standard', 'Hardcore']);
    expect(await fetchPoe2Leagues(t.ctx, true)).toEqual(['Other']);
  });

  it('keeps the known leagues when the live list is empty', async () => {
    const before = [...t.ctx.state.availableLeagues];
    expect(await fetchPoe2Leagues(t.ctx, true)).toEqual(before);
  });
});

describe('syncAndAutoDetectLeague', () => {
  it('applies the detected league, refreshes its economy, and pushes event:leagueSync', async () => {
    const payload = await syncAndAutoDetectLeague(t.ctx);
    expect(payload.settings.league).toBe('Hardcore');
    expect(t.ctx.settings.get().league).toBe('Hardcore');
    expect(t.ctx.state.leagueDetection.league).toBe('Hardcore');
    expect(t.services.economy.refresh).toHaveBeenCalledWith('Hardcore');
    expect(t.sent()).toEqual([['event:leagueSync', payload]]);
  });

  it('keeps the league when auto-detect is off, and uses a cached economy', async () => {
    t.ctx.settings.update({ autoDetectLeague: false });
    t.services.economy.hydrateCache.mockReturnValueOnce(true);
    t.ctx.localDb.setCachedApi('economy:conquerors of wraeclast', 'economy', { snapshot: {} }, 60_000);

    const payload = await syncAndAutoDetectLeague(t.ctx);
    expect(payload.settings.league).toBe('Conquerors of Wraeclast');
    expect(t.services.economy.refresh).not.toHaveBeenCalled();
    expect((t.sent()[0][1] as LeagueSyncPayload).economy?.league).toBe('current');
  });

  it('applies the detected league when forced even if auto-detect is off', async () => {
    t.ctx.settings.update({ autoDetectLeague: false });
    const payload = await syncAndAutoDetectLeague(t.ctx, true);
    expect(payload.settings.league).toBe('Hardcore');
  });
});
