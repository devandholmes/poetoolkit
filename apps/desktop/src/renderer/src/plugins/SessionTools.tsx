import { useEffect, useState } from 'react';
import type { Session, SessionAction } from '@poetoolkit/core';
import { useToolkitStore } from '../store/useToolkitStore.js';

const button = 'rounded border border-zinc-600 px-3 py-1.5 text-xs hover:border-amber-400 disabled:opacity-40';
const clock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
};

/** Trusted trackers share the host clock and never ingest arbitrary route commands. */
export function SessionTools() {
  const zone = useToolkitStore(s => s.currentZone);
  const level = useToolkitStore(s => s.characterLevel);
  const [session, setSession] = useState<Session | null>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now);
  const active = !!session && session.end === undefined;

  useEffect(() => {
    if (busy) return;
    let live = true;
    window.poetoolkit.addonSession('read').then(value => {
      if (live) {
        setSession(value);
        setFailed(false);
      }
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [zone, level, busy]);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);

  async function send(action: SessionAction) {
    setBusy(true);
    setFailed(false);
    try {
      setSession(await window.poetoolkit.addonSession(action));
      setNow(Date.now());
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const elapsed = session ? (session.end ?? now) - session.start : 0;
  return <fieldset aria-busy={busy} disabled={busy} className="min-w-0 space-y-3 text-sm tabular-nums">
    <p className="text-xs text-zinc-400">Record deaths and map results manually. {import.meta.env.MODE === 'browser-demo' ? 'This demo saves the session locally across reloads.' : 'Disabling Community Addons or quitting clears this session.'}</p>
    {!failed && session === undefined && <p role="status">Loading session…</p>}
    {failed && <p role="alert">Session unavailable. <button className={button} onClick={() => send('read')}>Refresh</button></p>}
    <div className="flex flex-wrap items-center gap-3">
      {session && <strong className="text-amber-200">{active ? 'Playing' : 'Finished'} {clock(elapsed)}
        {session.level && ' / Level ' + session.level}</strong>}
      {active ? <button disabled={!!session?.map} className={button} onClick={() => send('session.stopped')}>End session</button>
        : <button disabled={session === undefined} className={button} onClick={() => send('session.started')}>
          {session ? 'Replace summary and start again' : 'Start session'}</button>}
    </div>
    {session && <>
      <section className="space-y-2 rounded-lg border border-zinc-700 bg-black/20 p-3">
        <h3 className="font-semibold text-amber-200">Death Tracker / {session.deaths}</h3>
        {active && <div className="flex flex-wrap gap-2">
          <button className={button} onClick={() => send('player.died')}>Record death</button>
          <button disabled={!session.history.length} className={button} onClick={() => send('death.undo')}>Undo last death</button>
        </div>}
        <details><summary className="cursor-pointer text-xs">Recent deaths ({session.history.length})</summary>
          {session.history.map((d, i) => <p key={i} className="break-words">{clock(d.at - session.start)} / {d.zone ?? 'Unknown zone'}</p>)}
        </details>
      </section>
      <section className="space-y-2 rounded-lg border border-zinc-700 bg-black/20 p-3">
        <h3 className="font-semibold text-amber-200">Map Session Tracker</h3>
        <p>{session.completed} completed / {session.abandoned} abandoned</p>
        {!!session.completed && <p>Average {clock(session.totalMs / session.completed)} / {elapsed > 0 ? (3600000 * session.completed / elapsed).toFixed(1) : '-'} maps per hour</p>}
        {active && (session.map ? <>
          <p className="break-words">{session.map.zone} / {clock(now - session.map.start)}</p>
          <div className="flex gap-2">
            <button className={button} onClick={() => send('map.completed')}>Finish map</button>
            <button className={button} onClick={() => send('map.abandoned')}>Abandon map</button>
          </div>
        </> : <button disabled={!session.zone} className={button} onClick={() => send('map.started')}>
          {session.zone ? 'Start map in ' + session.zone : 'Waiting for a zone'}</button>)}
        <details><summary className="cursor-pointer text-xs">Recent finishes ({session.runs.length})</summary>
          {session.runs.map((run, i) => <p key={i} className="break-words">{clock(run.duration)} / {run.zone}</p>)}
        </details>
      </section>
    </>}
  </fieldset>;
}
