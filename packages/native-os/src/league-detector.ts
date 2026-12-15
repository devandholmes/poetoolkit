/**
 * Detects the player's active league and account name from local game files (no network).
 *
 * @module
 */
import fs from 'node:fs';

/**
 * Outcome of league auto-detection: the league found (or `null`) and which source supplied it
 * (game config, `Client.txt`, or the current challenge-league default).
 */
export interface LeagueDetectionResult {
  league: string | null;
  source: 'config-ini' | 'client-log' | 'active-challenge-default' | 'none';
  detail?: string;
}

const PERMANENT_LEAGUE_NAMES = new Set(['standard', 'hardcore', 'solo self-found', 'hardcore ssf']);

function matchKnownLeague(candidate: string, knownLeagues: string[]): string | null {
  const clean = candidate.trim().toLowerCase();
  if (!clean) return null;
  return knownLeagues.find((l) => l.toLowerCase() === clean) ?? null;
}

/**
 * Pure parser for `poe2_production_Config.ini` checking `league_selected=...`.
 * Matches strictly on a single line (never consuming trailing newlines into the next INI key)
 * and validates against `knownLeagues` when provided.
 */
export function parseLeagueFromConfigIni(iniContent: string, knownLeagues: string[]): string | null {
  const match = iniContent.match(/^[ \t]*league_selected[ \t]*=[ \t]*([^\r\n]*)/im);
  if (!match) return null;
  const raw = match[1].trim();
  if (!raw || raw.includes('=')) return null;
  if (knownLeagues.length > 0) {
    return matchKnownLeague(raw, knownLeagues);
  }
  return raw;
}

/**
 * Pure parser scanning recent `Client.txt` lines for explicit league mentions (e.g. trade whispers
 * "... in Conquerors of Wraeclast" or active challenge league engine tags like `ConquerorsBattleWindow`).
 */
export function parseLeagueFromClientLogChunk(
  logChunk: string,
  knownLeagues: string[],
): string | null {
  if (!logChunk || knownLeagues.length === 0) return null;

  const lines = logChunk.split(/\r?\n/).reverse();

  // 1. Exact league match in recent whispers / messages (highest precision)
  for (const line of lines) {
    const lower = line.toLowerCase();
    for (const league of knownLeagues) {
      if (lower.includes(`in ${league.toLowerCase()}`)) {
        return league;
      }
    }
  }

  // 2. Match distinctive challenge-league first keyword (e.g., "Conquerors" -> "Conquerors of Wraeclast")
  const challengeLeagues = knownLeagues.filter(
    (l) => !PERMANENT_LEAGUE_NAMES.has(l.toLowerCase()) && !l.toLowerCase().startsWith('hc '),
  );
  for (const league of challengeLeagues) {
    const primaryWord = league.split(/\s+/)[0];
    if (primaryWord && primaryWord.length >= 5) {
      const tokenRe = new RegExp(primaryWord, 'i');
      if (lines.some((line) => tokenRe.test(line))) {
        return league;
      }
    }
  }

  return null;
}

/**
 * Auto-detects the player's active Path of Exile 2 league using sanctioned local files only
 * (zero memory reading):
 * 1. `poe2_production_Config.ini` (`league_selected`)
 * 2. Recent tail of `Client.txt` (64 KB incremental read)
 * 3. Active primary challenge league returned by GGG's `/api/trade2/data/leagues`
 */
export function detectActivePoE2League(options: {
  configIniPath?: string | null;
  clientLogPath?: string | null;
  knownLeagues: string[];
}): LeagueDetectionResult {
  const { configIniPath, clientLogPath, knownLeagues } = options;

  if (configIniPath) {
    try {
      if (fs.existsSync(configIniPath)) {
        const iniText = fs.readFileSync(configIniPath, 'utf8');
        const fromIni = parseLeagueFromConfigIni(iniText, knownLeagues);
        if (fromIni) {
          return {
            league: fromIni,
            source: 'config-ini',
            detail: 'Detected from poe2_production_Config.ini',
          };
        }
      }
    } catch {
      // Ignore unreadable config file
    }
  }

  if (clientLogPath) {
    try {
      if (fs.existsSync(clientLogPath)) {
        const stat = fs.statSync(clientLogPath);
        const readBytes = Math.min(stat.size, 64 * 1024);
        const fd = fs.openSync(clientLogPath, 'r');
        try {
          const buf = Buffer.alloc(readBytes);
          fs.readSync(fd, buf, 0, readBytes, stat.size - readBytes);
          const fromLog = parseLeagueFromClientLogChunk(buf.toString('utf8'), knownLeagues);
          if (fromLog) {
            return {
              league: fromLog,
              source: 'client-log',
              detail: 'Detected from recent Client.txt activity',
            };
          }
        } finally {
          fs.closeSync(fd);
        }
      }
    } catch {
      // Ignore unreadable Client.txt
    }
  }

  const activeChallenge = knownLeagues.find(
    (l) => !PERMANENT_LEAGUE_NAMES.has(l.toLowerCase()) && !l.toLowerCase().startsWith('hc '),
  );
  if (activeChallenge) {
    return {
      league: activeChallenge,
      source: 'active-challenge-default',
      detail: 'Defaulted to current PoE 2 challenge league',
    };
  }

  return {
    league: knownLeagues[0] ?? null,
    source: knownLeagues.length > 0 ? 'active-challenge-default' : 'none',
  };
}

/**
 * Pure parser for `poe2_production_Config.ini` checking `[LOGIN] account_name=...`.
 * Returns `null` for Steam clients (where `account_name=` is empty) or email login strings,
 * since GGG Trade2's seller account filter expects an account handle (`Name#1234`).
 */
export function parseAccountNameFromConfigIni(iniContent: string): string | null {
  const match = iniContent.match(/^[ \t]*account_name[ \t]*=[ \t]*([^\r\n]*)/im);
  if (!match) return null;
  const raw = match[1].trim();
  if (!raw || raw.includes('=') || raw.includes('@')) return null;
  return raw;
}

/**
 * Checks local `poe2_production_Config.ini` for a saved PoE 2 account name (Standalone client).
 */
export function detectLocalPoE2AccountName(configIniPath?: string | null): string | null {
  if (!configIniPath) return null;
  try {
    if (fs.existsSync(configIniPath)) {
      const iniText = fs.readFileSync(configIniPath, 'utf8');
      return parseAccountNameFromConfigIni(iniText);
    }
  } catch {
    // Ignore unreadable config file
  }
  return null;
}
