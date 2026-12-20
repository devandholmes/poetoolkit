import { z } from 'zod';
import { PLUGIN_ID_PATTERN } from '../plugins/registry.js';
import { BUILTIN_PLUGINS } from '../plugins/builtins.js';

/** Byte ceiling shared by the picker, CLI and decoder. */
export const ROUTE_LIMIT = 256 * 1024;
const id = z.string().regex(PLUGIN_ID_PATTERN);
const label = (max: number) => z.string().min(1).max(2 * max)
  .regex(/^\S(?:.*\S)?$/u).refine(s => !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s))
  .refine(s => Array.from(s).length <= max);
const unique = (rows: {id: string}[]) => new Set(rows.map(row => row.id)).size === rows.length;

/** Structural contract for data-only campaign checklists. */
export const RouteSchema = z.strictObject({
  /** Wire format. */
  schemaVersion: z.literal(1),
  /** Local namespace, never proof of publisher identity. */
  id: id.refine(value => !BUILTIN_PLUGINS.some(p => p.manifest.id === value)),
  /** Three bounded decimal components without leading zeroes. */
  version: z.string().regex(/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/)
    .refine(s => s.split('.').every(n => Number(n) <= 65535)),
  /** Name shown in the import preview. */
  name: label(80),
  /** Required host capabilities revision. */
  requiresHostApi: z.literal(1),
  /** Only local zone matching is available. */
  permissions: z.array(z.literal('zone.read')).length(1),
  /** Ordered zone cards. */
  cards: z.array(z.strictObject({
    /** Stable within the route. */
    id,
    /** Exact localised zone name. */
    zone: label(80),
    /** Plain text card heading. */
    title: label(80),
    /** Player-controlled objectives. */
    items: z.array(z.strictObject({
      /** Stable within this card. */
      id,
      /** Plain text instruction. */
      text: label(160),
    })).min(1).max(20).refine(unique),
  })).min(1).max(100).refine(unique),
});

/** Validated route package. */
export type Route = z.infer<typeof RouteSchema>;

/** Decode a bounded UTF-8 file, rejecting duplicate keys before JSON.parse merges them.
 * @throws Error with INVALID_PACKAGE for malformed or unsupported content.
 */
export function decodeRoute(bytes: Uint8Array): Route {
  try {
    if (bytes.length > ROUTE_LIMIT) throw Error();
    const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    // Only track containers and quoted keys. JSON.parse checks the full grammar.
    const stack: Set<string>[] = [];
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (ch === '{' || ch === '[') {
        if (stack.length >= 8) throw Error();
        stack.push(new Set());
      } else if (ch === '}' || ch === ']') {
        stack.pop();
      } else if (ch === '"') {
        const start = i;
        while (++i < source.length && source[i] !== '"') {
          if (source[i] === '\\') i++;
        }
        let j = i + 1;
        while (j < source.length && /\s/.test(source[j])) j++;
        if (source[j] === ':') {
          const key: string = JSON.parse(source.slice(start, i + 1));
          const keys = stack.at(-1);
          if (!keys || keys.has(key)) throw Error();
          keys.add(key);
        }
      }
    }
    return RouteSchema.parse(JSON.parse(source));
  } catch {
    throw Error('INVALID_PACKAGE');
  }
}

/** Compare two validated versions numerically. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

/** Player overrides keyed by card and objective, scoped to one package. */
export const ProgressSchema = z.strictObject({
  /** Stable card:item keys for completed objectives. */
  done: z.array(z.string()).max(2000),
  /** Hidden objectives remain editable in the manager. */
  hidden: z.array(z.string()).max(2000),
  /** Fractional viewport coordinates keyed by card. */
  positions: z.record(id, z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)])),
});

/** Persisted player choices for one route. */
export type Progress = z.infer<typeof ProgressSchema>;

/** Keep choices for stable IDs only. Missing progress starts empty. */
export function reconcile(route: Route, old?: Progress): Progress {
  const cards = new Set(route.cards.map(c => c.id));
  const keys = new Set(route.cards.flatMap(c => c.items.map(i => c.id + ':' + i.id)));
  return {
    done: old?.done.filter(k => keys.has(k)) ?? [],
    hidden: old?.hidden.filter(k => keys.has(k)) ?? [],
    positions: Object.fromEntries(Object.entries(old?.positions ?? {}).filter(([k]) => cards.has(k))),
  };
}

/** Pure visibility projection. Duplicate zone events never mutate player state. */
export function matchingCards(route: Route, zone: string | null) {
  return route.cards.filter(c => c.zone.normalize() === zone?.trim().normalize());
}
