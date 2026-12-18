/**
 * Incremental `Client.txt` tailer that turns PoE 2 log lines into {@link GameLogEvent}s (zone
 * changes, vendor dialogue, whispers), surviving log rotation and truncation.
 *
 * @module
 */
import fs from 'node:fs';
import { detectPoE2VendorNpcFromLogLine } from '@poetoolkit/core';
import type { GameLogEvent, IGameLogWatcher } from './interfaces.js';

const ZONE_ENTERED_RE =
  /^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2})\s+\d+\s+[0-9a-f]+\s+\[INFO Client \d+\]\s*:\s*You have entered (.+?)\.$/i;

const SCENE_SOURCE_RE =
  /^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2})\s+\d+\s+[0-9a-f]+\s+\[INFO Client \d+\]\s+\[SCENE\]\s+Set Source \[([^\]]+)\]/i;

const TIMESTAMP_PREFIX_RE = /^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2})\s+/;

const WHISPER_RE =
  /^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2})\s+\d+\s+[0-9a-f]+\s+\[INFO Client \d+\]\s*@(From|To)\s+(?:<[^>]+>\s+)?([^:]+):\s*(.+)$/i;

const LEVEL_UP_RE =
  /^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2})\s+\d+\s+[0-9a-f]+\s+\[INFO Client \d+\]\s*:\s*(.+?)\s+\(([^)]+)\)\s+is now level\s+(\d+)\.?$/i;

/**
 * Pure parser for a single Path of Exile 2 `Client.txt` log line.
 */
export function parseClientLogLine(line: string): GameLogEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const zoneMatch = trimmed.match(ZONE_ENTERED_RE);
  if (zoneMatch) {
    return {
      type: 'zone-entered',
      timestamp: zoneMatch[1],
      zoneName: zoneMatch[2].trim(),
    };
  }

  const sceneMatch = trimmed.match(SCENE_SOURCE_RE);
  if (sceneMatch) {
    const zoneName = sceneMatch[2].trim();
    const lower = zoneName.toLowerCase();
    if (zoneName && lower !== 'login' && lower !== '(null)' && lower !== '(unknown)') {
      return {
        type: 'zone-entered',
        timestamp: sceneMatch[1],
        zoneName,
      };
    }
  }

  const whisperMatch = trimmed.match(WHISPER_RE);
  if (whisperMatch) {
    return {
      type: 'whisper',
      timestamp: whisperMatch[1],
      direction: whisperMatch[2].toLowerCase() === 'from' ? 'from' : 'to',
      player: whisperMatch[3].trim(),
      message: whisperMatch[4].trim(),
    };
  }

  const levelMatch = trimmed.match(LEVEL_UP_RE);
  if (levelMatch) {
    const level = Number(levelMatch[4]);
    if (Number.isInteger(level) && level >= 1 && level <= 100) {
      return {
        type: 'level-up',
        timestamp: levelMatch[1],
        characterName: levelMatch[2].trim(),
        className: levelMatch[3].trim(),
        level,
      };
    }
  }

  const vendorNpc = detectPoE2VendorNpcFromLogLine(trimmed);
  if (vendorNpc) {
    const tsMatch = trimmed.match(TIMESTAMP_PREFIX_RE);
    return {
      type: 'vendor-interaction',
      npcName: vendorNpc,
      timestamp: tsMatch?.[1] ?? '',
    };
  }

  return null;
}

/**
 * OS-independent incremental byte-offset tailer for Path of Exile 2's `Client.txt`.
 * Reads only newly appended bytes so multi-hundred-MB log files use near-zero CPU/RAM.
 */
export class IncrementalClientLogWatcher implements IGameLogWatcher {
  private watchedPath: string | null = null;
  private lastOffset = 0;
  private remainder = '';
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(event: GameLogEvent) => void>();
  private reading = false;

  async start(filePath: string): Promise<void> {
    this.stop();
    if (!filePath || !fs.existsSync(filePath)) {
      this.emit({
        type: 'log-error',
        message: filePath
          ? `Client.txt not found at: ${filePath}`
          : 'Client.txt path is not configured.',
      });
      return;
    }

    this.watchedPath = filePath;
    try {
      const stat = await fs.promises.stat(filePath);
      // Scan the trailing 128 KB once on startup to detect the current zone immediately
      // (skip emitting historical vendor-interaction dialogue lines during bootstrap).
      const bootstrapBytes = Math.min(stat.size, 128 * 1024);
      const bootstrapStart = stat.size - bootstrapBytes;
      await this.readRange(filePath, bootstrapStart, bootstrapBytes, true);
      this.lastOffset = stat.size;
      this.emit({ type: 'log-attached', path: filePath });
    } catch (err) {
      this.emit({
        type: 'log-error',
        message: err instanceof Error ? err.message : 'Unable to read Client.txt',
      });
      return;
    }

    // Lightweight 750ms incremental size poll (reliable across Windows/NTFS file locking where fs.watch misses appends)
    this.pollTimer = setInterval(() => {
      void this.pollNewBytes();
    }, 750);
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.watchedPath = null;
    this.lastOffset = 0;
    this.remainder = '';
  }

  getWatchedPath(): string | null {
    return this.watchedPath;
  }

  onEvent(listener: (event: GameLogEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: GameLogEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private async pollNewBytes(): Promise<void> {
    if (this.reading || !this.watchedPath) return;
    this.reading = true;
    try {
      const stat = await fs.promises.stat(this.watchedPath);
      if (stat.size < this.lastOffset) {
        // Log rotated or truncated
        this.lastOffset = 0;
        this.remainder = '';
      }
      const delta = stat.size - this.lastOffset;
      if (delta > 0) {
        await this.readRange(this.watchedPath, this.lastOffset, delta);
        this.lastOffset = stat.size;
      }
    } catch {
      // Transient lock during game write — retry on next tick
    } finally {
      this.reading = false;
    }
  }

  private async readRange(
    filePath: string,
    offset: number,
    length: number,
    isBootstrap = false,
  ): Promise<void> {
    if (length <= 0) return;
    const handle = await fs.promises.open(filePath, 'r');
    try {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      const rawChunk = buffer.subarray(0, bytesRead).toString('utf8');
      const chunk = isBootstrap ? rawChunk : this.remainder + rawChunk;
      const lines = chunk.split(/\r?\n/);
      if (!isBootstrap) {
        // Retain any unterminated trailing fragment for the next incremental poll tick.
        this.remainder = lines.pop() ?? '';
        // Cap remainder against pathologically long non-newline bursts.
        if (this.remainder.length > 64 * 1024) {
          this.remainder = '';
        }
      }
      let latestBootstrapZone: GameLogEvent | null = null;
      // Preserve the latest level-up per character name so a party member's line in the
      // trailing 128 KB cannot overwrite the player's own level-up before party filtering.
      const latestBootstrapLevelUpByChar = new Map<string, GameLogEvent>();
      for (const line of lines) {
        const parsed = parseClientLogLine(line);
        if (!parsed) continue;
        if (isBootstrap) {
          if (parsed.type === 'zone-entered') {
            latestBootstrapZone = parsed;
          } else if (parsed.type === 'level-up') {
            const key = parsed.characterName.toLowerCase();
            latestBootstrapLevelUpByChar.delete(key);
            latestBootstrapLevelUpByChar.set(key, parsed);
          }
          continue;
        }
        this.emit(parsed);
      }
      if (latestBootstrapZone) {
        this.emit(latestBootstrapZone);
      }
      for (const levelUp of latestBootstrapLevelUpByChar.values()) {
        this.emit(levelUp);
      }
    } finally {
      await handle.close();
    }
  }
}
