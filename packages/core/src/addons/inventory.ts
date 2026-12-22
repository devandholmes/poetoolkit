import { matchingCards, reconcile } from './routes.js';
import type { AddonCommand, Installation } from './commands.js';

/** Project granted routes into at most three HUD cards. */
export function routeCards(entries: Installation[], zone: string | null) {
  const cards = [];
  for (const { route, enabled, grant, digest, progress } of entries) {
    if (!enabled || grant !== digest) continue;
    const hidden = new Set(progress.hidden);
    const done = new Set(progress.done);
    for (const card of matchingCards(route, zone)) {
      const items = card.items.filter(item => !hidden.has(card.id + ':' + item.id))
        .map(item => ({ text: item.text, done: done.has(card.id + ':' + item.id) }));
      if (!items.length) continue;
      cards.push({
        key: route.id + ':' + card.id,
        name: route.name,
        title: card.title,
        position: progress.positions[card.id],
        items,
      });
      if (cards.length === 3) return cards;
    }
  }
  return cards;
}

/** Apply a validated mutation after host-side consent and revision checks. */
export function changeRoutes(entries: Installation[], cmd: AddonCommand,
  staged?: Pick<Installation, 'route' | 'digest'>) {
  const next = entries.slice();
  if (cmd.action === 'commit') {
    if (!staged) throw Error('INVALID_PREVIEW');
    const { route, digest } = staged;
    const index = entries.findIndex(e => e.route.id === route.id);
    const old = entries[index];
    next[index < 0 ? entries.length : index] = {
      route, digest, progress: reconcile(route, old?.progress), enabled: false, grant: null,
      previous: old && { route: old.route, digest: old.digest, progress: old.progress },
    };
  } else if ('id' in cmd) {
    const index = entries.findIndex(e => e.route.id === cmd.id);
    if (index < 0) throw Error('UNKNOWN_ROUTE');
    const row = next[index] = structuredClone(entries[index]);
    const progress = row.progress;
    if ('card' in cmd) {
      const card = row.route.cards.find(c => c.id === cmd.card);
      if (!card) throw Error('UNKNOWN_CARD');
      if (cmd.action === 'move') progress.positions[cmd.card] = [cmd.x, cmd.y];
      else {
        if (!card.items.some(i => i.id === cmd.item)) throw Error('UNKNOWN_ITEM');
        const values = new Set(progress[cmd.action]);
        const item = cmd.card + ':' + cmd.item;
        if (cmd.value) values.add(item);
        else values.delete(item);
        progress[cmd.action] = [...values];
      }
    } else switch (cmd.action) {
      case 'first': next.splice(index, 1); next.unshift(row); break;
      case 'remove': next.splice(index, 1); break;
      case 'grant': row.grant = row.digest; row.enabled = true; break;
      case 'disable': row.enabled = false; break;
      case 'revoke': row.enabled = false; row.grant = null; break;
      case 'reset': progress.done = []; break;
      case 'layout': progress.positions = {}; progress.hidden = []; break;
      case 'rollback':
        if (!row.previous) throw Error('NO_BACKUP');
        next[index] = { ...row.previous, grant: null, enabled: false };
        break;
    }
  }
  return next;
}
