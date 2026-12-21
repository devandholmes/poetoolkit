import { applySession } from './route-sdk.mjs';

const timeline = [
  [0, { type: 'session.started', zone: null }],
  [1000, { type: 'zone.entered', zone: 'Sample map' }],
  [2000, { type: 'map.started' }],
  [10000, { type: 'player.died' }],
  [14000, { type: 'player.levelled', level: 72 }],
  [62000, { type: 'map.completed' }],
  [63000, { type: 'session.stopped' }],
];
let session = null;
for (const [at, event] of timeline) session = applySession(session, event, at);
console.log(JSON.stringify(session, null, 2));
