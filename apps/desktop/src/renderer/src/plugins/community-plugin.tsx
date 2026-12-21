import { useEffect, useState } from 'react';
import { SessionTools } from './SessionTools.js';
import { Puzzle } from 'lucide-react';
import { COMMUNITY_PLUGIN, matchingCards, type AddonCommand, type AddonView } from '@poetoolkit/core';
import { useToolkitStore } from '../store/useToolkitStore.js';
import { PluginErrorBoundary } from '../components/PluginErrorBoundary.js';
import { defineRendererPlugin } from './types.js';

const button = 'rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-200 hover:border-amber-400 disabled:opacity-40';
const confirmations = {
  remove: 'Delete this route, its backup and all progress?',
  rollback: 'Restore saved progress and discard edits since updating?',
  reset: 'Clear completed objectives?',
  layout: 'Reset positions and show hidden items?',
};
type Confirmation = { action: keyof typeof confirmations; id: string; revision: number };
const notices: Record<string, string> = {
  INVALID_PACKAGE: 'Choose a valid route JSON file up to 256 KiB.',
  INVALID_STORAGE: 'Saved routes could not be read. The inventory has been left untouched.',
  INVALID_PREVIEW: 'Preview expired. Select the file again.',
  VERSION_CONFLICT: 'The replacement must have a higher version.',
  ALREADY_INSTALLED: 'This exact file is already installed.',
  WRITE_FAILED: 'Could not save. Check free disk space and the 4 MiB inventory limit.',
  SESSION_ONLY: 'Disabled for this session only. Retry before restarting the app.',
  STORAGE_LIMIT: 'The inventory is full. Remove a route first.',
  STALE_REVISION: 'Inventory changed. Review the latest state and try again.',
};

function Manager() {
  const [tracking, setTracking] = useState(false);
  return <section className="flex h-full min-h-0 flex-col">
    <nav aria-label="Addon tools" className="flex shrink-0 flex-wrap gap-2 px-3 pt-2">
      {['Campaign Navigator', 'Session trackers'].map((label, i) =>
        <button key={label} aria-pressed={tracking === !!i} className={button + ' aria-pressed:bg-amber-900/50'}
          onClick={() => setTracking(!!i)}>{label}</button>)}
    </nav>
    {tracking ? <div className="overflow-y-auto p-4"><SessionTools /></div> : <Routes />}
  </section>;
}

function Routes() {
  const hudVisible = useToolkitStore(s => s.settings.hudVisible);
  const zone = useToolkitStore(s => s.currentZone);
  const [view, setView] = useState<AddonView>();
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState<Confirmation>();
  useEffect(() => {
    let mounted = true;
    window.poetoolkit.addons({ action: 'list' }).then(result => {
      if (mounted) setView(result);
    }).catch(() => { if (mounted) setNotice(notices.INVALID_STORAGE); });
    return () => { mounted = false; };
  }, []);

  async function run(command: AddonCommand) {
    setBusy(true);
    setConfirm(undefined);
    setNotice('');
    try {
      setView(await window.poetoolkit.addons(command));
    } catch (error) {
      const code = Object.keys(notices).find(key => String(error).includes(key));
      setNotice(code ? notices[code] : 'Could not complete the change. Reopen Community Addons.');
      setView(await window.poetoolkit.addons({ action: 'list' }).catch(() => undefined));
    } finally {
      setBusy(false);
    }
  }

  const preview = view?.preview;
  const previous = view?.entries.find(e => e.route.id === preview?.route.id);
  const revision = view?.revision ?? 0;
  return <section aria-busy={busy} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-sm text-zinc-200">
    <div className="flex items-center justify-between gap-3">
      <div><h2 className="font-semibold text-amber-200">Campaign routes</h2>
        <p className="text-xs text-zinc-400">{zone ?? 'Waiting for a zone'} · {view?.entries.length ?? 0} installed</p>
      </div>
      <button className={button} disabled={!view || busy || !!preview} onClick={() => run({ action: 'preview' })}>Import JSON</button>
    </div>
    {view && !preview && <details className="rounded border border-zinc-700 p-3" open={!view.entries.length}>
      <summary className="cursor-pointer text-amber-200">Bundled routes</summary>
      <div className="mt-2 flex flex-wrap gap-2">
        {(['navigator', 'essentials', 'fast'] as const).map(sample =>
          <button key={sample} className={button} disabled={busy} onClick={() => run({ action: 'sample', sample })}>
            {{ navigator: 'Clearfell and camp', essentials: 'Clearfell essentials', fast: 'Quick route' }[sample]}
          </button>)}
      </div>
    </details>}
    {!view && !notice && <p role="status">Loading campaign routes…</p>}
    {notice && <p role="alert" className="text-amber-300">{notice}{' '}
      {!view && <button className={button} disabled={busy} onClick={() => run({ action: 'list' })}>Try again</button>}
    </p>}
    {!hudVisible && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">
      The HUD is off. Turn it on in Settings to see route cards in the game.
    </p>}
    {!!view?.quarantined && <p role="alert">{view.quarantined} invalid records set aside. Back up the database before recovery.</p>}
    {view && !preview && !view.entries.length && <p className="text-zinc-400">Choose a bundled route or import a local campaign checklist. Review its objectives and enable zone matching to show it in the HUD.</p>}
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      {preview ? <div className="space-y-3 rounded-lg border border-amber-700/50 p-3">
        <p className="text-amber-300">{preview.bundled ? 'Bundled route' : 'Unverified local file'} · {preview.route.id}</p>
        <h3>{preview.route.name} · {previous && previous.route.version + ' → '}{preview.route.version}</h3>
        <p>After installation, enable the route to show matching cards in the HUD. Zone matching runs locally without scripts or network access.</p>
        {previous && <p>Stable IDs keep their progress. Rollback restores the previous version and its progress.</p>}
        {[previous?.route, preview.route].map((route, i) => route && <details key={i} open={i === 1}>
          <summary>{i ? 'Incoming' : 'Installed'} · {route.cards.length} cards</summary>
          {route.cards.map(card => <div key={card.id} className="mt-2 break-words">
            <strong>{card.zone} · {card.title}</strong>
            {card.items.map(item => <p key={item.id} className="pl-3 text-xs">
              {previous?.progress.done.includes(card.id + ':' + item.id) ? '✓ ' : '· '}{item.text}
            </p>)}
          </div>)}
        </details>)}
        <div className="flex gap-2">
          <button className={button} onClick={() => run({ action: 'commit', token: preview.token, revision })}>{previous ? 'Replace route' : 'Install route'}</button>
          <button className={button} onClick={() => run({ action: 'cancel' })}>Cancel</button>
        </div>
      </div> : view?.entries.map(({ route, progress, enabled, grant, previous: backup }) => {
        const id = route.id;
        const matches = matchingCards(route, zone);
        return <article key={id} className="space-y-2 rounded-lg border border-zinc-700 bg-black/20 p-3">
          <h3 className="break-words font-medium">{route.name} · {route.version}</h3>
          <p className="text-xs text-zinc-400">{id} · {enabled ? 'Enabled' : 'Disabled'} · {!zone ? 'Waiting for a zone' : matches.length ? 'In this zone' : 'No zone match'}</p>
          <div className="flex flex-wrap gap-2">
            <button className={button} aria-pressed={enabled} onClick={() => run({ action: enabled ? 'disable' : 'grant', id, revision })}>
              {enabled ? 'Disable' : grant ? 'Enable' : 'Allow local zone matching and enable'}
            </button>
            {enabled && view.entries[0].route.id !== id &&
              <button className={button} onClick={() => run({ action: 'first', id, revision })}>Show first</button>}
            {grant && <button className={button} onClick={() => run({ action: 'revoke', id, revision })}>Revoke</button>}
            {(['reset', 'layout', 'rollback', 'remove'] as const).map(action =>
              (action !== 'rollback' || backup) && <button key={action} className={button}
                onClick={() => setConfirm({ action, id, revision })}>
                {{ reset: 'Reset progress', layout: 'Reset layout', rollback: 'Roll back to ' + backup?.route.version, remove: 'Remove' }[action]}
              </button>)}
          </div>
          {confirm?.id === id && <div className="space-x-2 text-amber-300">
            <p>{confirmations[confirm.action]}</p>
            <button className={button} onClick={() => run(confirm)}>Confirm</button>
            <button className={button} onClick={() => setConfirm(undefined)}>Cancel</button>
          </div>}
          {route.cards.map(card => {
            const key = id + ':' + card.id;
            const open = expanded[key] ?? matches[0] === card;
            return <details key={card.id} open={open}
              onToggle={e => {
                const value = e.currentTarget.open;
                if (value !== open) setExpanded(old => ({ ...old, [key]: value }));
              }} className="border-t border-zinc-800 pt-2">
            <summary className="cursor-pointer break-words">{card.zone} · {card.title}</summary>
            {open && card.items.map(item => {
              const key = card.id + ':' + item.id;
              const target = { id, revision, card: card.id, item: item.id };
              const hidden = progress.hidden.includes(key);
              return <div key={key} className="flex items-center justify-between gap-2 py-1">
                <label className="min-w-0 break-words"><input type="checkbox" className="mr-2 accent-amber-400"
                  checked={progress.done.includes(key)} onChange={e => run({ ...target, action: 'done', value: e.target.checked })} />{item.text}</label>
                <button className={button} aria-label={`${hidden ? 'Show' : 'Hide'} ${item.text} on HUD`} onClick={() => run({ ...target, action: 'hidden', value: !hidden })}>{hidden ? 'Show' : 'Hide'}</button>
              </div>;
            })}
            {open && <label className="text-xs">HUD position
              <select className="ml-2 rounded bg-zinc-800 p-1" value={progress.positions[card.id]?.join(',') ?? ''}
                onChange={e => {
                  const [x, y] = e.target.value.split(',').map(Number);
                  void run({ action: 'move', id, revision, card: card.id, x, y });
                }}>
                <option disabled value="">Automatic</option>
                {['Top left', 'Top right', 'Bottom left', 'Bottom right'].map((name, i) =>
                  <option key={name} value={[i % 2, Math.floor(i / 2)].join(',')}>{name}</option>)}
              </select>
            </label>}
          </details>;
          })}
        </article>;
      })}
    </fieldset>
  </section>;
}

type Cards = Awaited<ReturnType<typeof window.poetoolkit.addonCards>>;
function RouteHud() {
  const zone = useToolkitStore(s => s.currentZone);
  const visible = useToolkitStore(s => s.settings.hudVisible);
  const [view, setView] = useState<{ zone: string; cards: Cards }>();
  useEffect(() => {
    let live = true;
    if (visible && zone) window.poetoolkit.addonCards().then(cards => {
      if (live) setView({ zone, cards: cards.slice(0, 3) });
    }).catch(() => { if (live) setView(undefined); });
    return () => { live = false; };
  }, [zone, visible]);
  if (!visible || !view || view.zone !== zone) return null;
  const occupied = new Set<number>();
  const corners = ['top-14 left-4', 'top-14 right-4', 'bottom-6 left-4', 'bottom-6 right-4'];
  return <div className="pointer-events-none fixed inset-0">
    {view.cards.map(card => {
      const [x, y] = card.position ?? [1, 0];
      let index = Math.round(x) + 2 * Math.round(y);
      while (occupied.has(index) && occupied.size < 4) index = (index + 1) % 4;
      occupied.add(index);
      return <PluginErrorBoundary key={card.key} pluginId={COMMUNITY_PLUGIN.manifest.id} pluginName={card.name} silentHud>
        <div className={'absolute max-h-[36vh] w-72 max-w-[43vw] overflow-hidden rounded-lg border border-amber-700/50 bg-black/85 p-3 text-xs text-zinc-100 ' + corners[index]}>
          <p className="truncate text-amber-400">{card.name}</p>
          <h3 className="mb-1 truncate font-semibold">{card.title}</h3>
          {card.items.slice(0, 5).map((item, i) => <p key={i} className={item.done ? 'truncate text-zinc-400 line-through' : 'truncate'}>
            {item.done ? '✓ ' : '○ '}{item.text}
          </p>)}
          {card.items.length > 5 && <p>+{card.items.length - 5} in Addons</p>}
        </div>
      </PluginErrorBoundary>;
    })}
  </div>;
}

/** Manager and HUD share one trusted descriptor, irrespective of package count. */
export const communityRendererPlugin = defineRendererPlugin({
  id: 'community-addons',
  panelId: 'community-addons',
  tabLabel: 'Addons',
  overlayTitle: 'Community Addons',
  icon: Puzzle,
  PanelComponent: Manager,
  SettingsTabComponent: Manager,
  HudWidgetComponent: RouteHud,
});
