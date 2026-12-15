/**
 * PoE 2 vendor hubs, vendor NPC detection from `Client.txt`, and starter search presets.
 *
 * @module
 */
import type { SavedRegexPreset } from './compiler.js';

/**
 * Known Path of Exile 2 towns, hubs, and hideout zone substrings where NPC vendors
 * and the player Stash are accessible. Used to auto-display the non-intrusive
 * Quick Vendor Preset Bar strictly inside safe hubs (auto-hides in combat/maps).
 */
export const POE2_VENDOR_HUB_KEYWORDS = [
  'hideout',
  'encampment',
  'ardura caravan',
  'ziggurat refuge',
  'ziggurat encampment',
  'kingsmarch',
  'vastiri outskirts',
  'clearfell encampment',
  'trial of the sekhemas',
  'temple of chaos',
];

/**
 * Known Path of Exile 2 NPC vendors/merchants whose dialogue lines may appear in `Client.txt`.
 */
export const POE2_VENDOR_NPCS = [
  'Renly',
  'Una',
  'Finn',
  'The Hooded One',
  'Zarka',
  'Shambrin',
  'Risu',
  'Servi',
  'Oswald',
  'Alva',
  'Doryani',
  'Ange',
  'Tujen',
  'Rog',
  'Gwennen',
  'Dannig',
];

/**
 * Whether a zone is a town, hub, or hideout where vendors and the stash are reachable. The
 * regex plugin shows its Town Quick Bar only in these zones.
 *
 * @param zoneName - Zone name from `Client.txt` (case-insensitive substring match).
 */
export function isPoE2VendorHubZone(zoneName: string | null | undefined): boolean {
  if (!zoneName) return false;
  const lower = zoneName.trim().toLowerCase();
  if (!lower) return false;
  return POE2_VENDOR_HUB_KEYWORDS.some((kw) => lower.includes(kw));
}

/**
 * Checks whether a `Client.txt` log line is a dialogue line spoken by a known
 * PoE 2 NPC vendor (e.g. `[INFO Client 1234] Renly: Need steel?`).
 */
export function detectPoE2VendorNpcFromLogLine(line: string): string | null {
  const match = line.match(/\[INFO Client \d+\]\s+([^:#%&$@[\]]{2,32}):\s+\S/);
  if (!match) return null;
  const speaker = match[1].trim();
  const found = POE2_VENDOR_NPCS.find((npc) => npc.toLowerCase() === speaker.toLowerCase());
  return found ?? null;
}

/**
 * Curated reusable starter presets covering both NPC Vendor shopping and Stash/Waystone filtering.
 * Users can edit, rename, pin, delete, or add their own presets at any time.
 */
export const DEFAULT_STARTER_REGEX_PRESETS: Array<Omit<SavedRegexPreset, 'id' | 'createdAtMs'>> = [
  {
    name: 'Boots · Movement Speed ≥25%',
    category: 'vendor-stash',
    target: 'vendor',
    regex: '"boots|greaves|shoes|slippers|sandals|leggings|sabatons" "(2[5-9]|[3-9]\\d)%.*mov"',
    baseItems: ['Any Boots'],
    selectedStats: [{ statId: 'stat-move-speed', minValue: 25, intent: 'include' }],
    customIncludes: [],
    customExcludes: [],
    includeMode: 'and',
    pinned: true,
  },
  {
    name: 'Rattling Sceptre · +Minion Skills, Spirit',
    category: 'vendor-stash',
    target: 'vendor',
    regex: '"rattling sceptre" "level of all minion|spirit"',
    baseItems: ['Rattling Sceptre'],
    selectedStats: [
      { statId: 'stat-minion-skills', intent: 'include' },
      { statId: 'stat-spirit', intent: 'include' },
    ],
    customIncludes: [],
    customExcludes: [],
    includeMode: 'or',
    pinned: true,
  },
  {
    name: 'Vendor: Salvage (Quality / Sockets)',
    category: 'vendor-stash',
    target: 'vendor',
    regex: '"quality:|sockets:"',
    baseItems: [],
    selectedStats: [
      { statId: 'stat-salvage-quality', intent: 'include' },
      { statId: 'stat-salvage-sockets', intent: 'include' },
    ],
    customIncludes: [],
    customExcludes: [],
    includeMode: 'or',
    pinned: true,
  },
  {
    name: 'Dualstring Bow · % Phys / +Proj Skills',
    category: 'vendor-stash',
    target: 'vendor',
    regex: '"dualstring bow" "increased physical damage|level of all proj"',
    baseItems: ['Dualstring Bow'],
    selectedStats: [
      { statId: 'stat-inc-phys', intent: 'include' },
      { statId: 'stat-proj-skills', intent: 'include' },
    ],
    customIncludes: [],
    customExcludes: [],
    includeMode: 'or',
    pinned: false,
  },
  {
    name: 'Waystone: Safe T15+',
    category: 'waystones',
    target: 'stash',
    regex: '"!rning g|mporal|a chaos|penetr" waystone "tier: 1[56]"',
    baseItems: ['Waystone'],
    selectedStats: [
      { statId: 'stat-ws-tier', intent: 'include' },
      { statId: 'stat-ws-burning', intent: 'exclude' },
      { statId: 'stat-ws-temp-chains', intent: 'exclude' },
      { statId: 'stat-ws-extra-chaos', intent: 'exclude' },
      { statId: 'stat-ws-ele-pen', intent: 'exclude' },
    ],
    customIncludes: [],
    customExcludes: [],
    includeMode: 'and',
    pinned: true,
  },
];
