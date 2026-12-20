/** Local events exposed only to trusted tools. No raw log lines or player names. */
export type SessionEvent =
  | { type: 'session.started'; zone: string | null }
  | { type: 'zone.entered'; zone: string }
  | { type: 'player.levelled'; level: number }
  | { type: 'player.died' | 'death.undo' | 'map.started' | 'map.completed' | 'map.abandoned' | 'session.stopped' };

/** Map timing includes time spent outside the starting zone. */
export interface MapRun {
  /** Starting location. */
  zone: string;
  /** Host clock in milliseconds. */
  start: number;
}

/** In-memory session. History is limited to the last 25 entries of each kind. */
export interface Session {
  /** Start time on the host clock. */
  start: number;
  /** Frozen end time after stop. */
  end?: number;
  /** Latest local zone. */
  zone: string | null;
  /** Last verified level during tracking. */
  level?: number;
  /** Death count including older records. */
  deaths: number;
  /** Most recent deaths first. */
  history: { zone: string | null; at: number }[];
  /** Running map, if any. */
  map?: MapRun;
  /** Number of confirmed finishes. */
  completed: number;
  /** Count of discarded runs. */
  abandoned: number;
  /** Sum of completed map times. */
  totalMs: number;
  /** Recent confirmed finishes. */
  runs: (MapRun & { duration: number })[];
}

/** Apply one host event, preserving the previous snapshot for replay and testing. */
export function applySession(s: Session | null, event: SessionEvent, now: number): Session | null {
  if (event.type === 'session.started') {
    if (s && s.end === undefined) return s;
    return { start: now, zone: event.zone, deaths: 0, history: [], completed: 0, abandoned: 0, totalMs: 0, runs: [] };
  }
  if (!s || s.end !== undefined) return s;
  const at = Math.max(now, s.start, s.map?.start ?? 0);
  switch (event.type) {
    case 'zone.entered': return event.zone === s.zone ? s : { ...s, zone: event.zone };
    case 'player.levelled': return { ...s, level: event.level };
    case 'player.died':
      return { ...s, deaths: s.deaths + 1, history: [{ zone: s.zone, at }, ...s.history].slice(0, 25) };
    case 'death.undo':
      return s.history.length ? { ...s, deaths: s.deaths - 1, history: s.history.slice(1) } : s;
    case 'map.started':
      return s.map || !s.zone ? s : { ...s, map: { zone: s.zone, start: at } };
    case 'map.completed': {
      if (!s.map) return s;
      const duration = at - s.map.start;
      return { ...s, map: undefined, completed: s.completed + 1, totalMs: s.totalMs + duration,
        runs: [{ ...s.map, duration }, ...s.runs].slice(0, 25) };
    }
    case 'map.abandoned':
      return s.map ? { ...s, map: undefined, abandoned: s.abandoned + 1 } : s;
    case 'session.stopped': return s.map ? s : { ...s, end: at };
  }
}

/** Manual controls accepted from the trusted manager. */
export const sessionActions = ['read', 'session.started', 'player.died', 'death.undo', 'map.started',
  'map.completed', 'map.abandoned', 'session.stopped'] as const;

/** Zone and level events can only originate from the host. */
export type SessionAction = typeof sessionActions[number];
