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

const CHUNK_BYTES = 128 * 1024;
const MAX_FRAGMENT = 64 * 1024;

interface Tail {
  path: string;
  offset: number;
  identity?: string;
  fragment: Buffer;
  reading: boolean;
}

/**
 * OS-independent incremental byte-offset tailer for Path of Exile 2's `Client.txt`.
 * Reads only newly appended bytes so multi-hundred-MB log files use near-zero CPU/RAM.
 */
export class IncrementalClientLogWatcher implements IGameLogWatcher {
  private tail: Tail | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(event: GameLogEvent) => void>();

  async start(filePath: string): Promise<void> {
    this.stop();
    if (!filePath || !fs.existsSync(filePath)) {
      this.emit({
        type: 'log-error',
        message: filePath ? 'Client.txt not found at: ' + filePath : 'Client.txt path is not configured.',
      });
      return;
    }

    // Object identity distinguishes restarts even when the path is unchanged.
    const tail: Tail = { path: filePath, offset: 0, fragment: Buffer.alloc(0), reading: false };
    this.tail = tail;
    try {
      await this.readAvailable(tail, true);
    } catch (err) {
      if (tail !== this.tail) return;
      this.tail = null;
      this.emit({
        type: 'log-error',
        message: err instanceof Error ? err.message : 'Unable to read Client.txt',
      });
      return;
    }
    if (tail !== this.tail) return;
    this.pollTimer = setInterval(() => { void this.pollNewBytes(); }, 750);
    this.emit({ type: 'log-attached', path: filePath });
  }

  stop(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    this.tail = null;
  }

  getWatchedPath(): string | null {
    return this.tail?.path ?? null;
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
    const tail = this.tail;
    if (!tail || tail.reading) return;
    tail.reading = true;
    try {
      await this.readAvailable(tail, false);
    } catch {
      // Transient file lock or rotation. Retry from the last successful read.
    } finally {
      tail.reading = false;
    }
  }

  private async readAvailable(tail: Tail, bootstrap: boolean): Promise<void> {
    const handle = await fs.promises.open(tail.path, 'r');
    try {
      // Stat the opened handle so replacement cannot mix two files in one read.
      const stat = await handle.stat({ bigint: true });
      if (tail !== this.tail) return;
      if (!stat.isFile()) throw new Error('Expected a Client.txt file.');
      const identity = [stat.dev, stat.ino].join(':');
      const size = Number(stat.size);
      if (bootstrap || tail.identity !== identity || size < tail.offset) {
        tail.offset = bootstrap ? Math.max(0, size - CHUNK_BYTES) : 0;
        tail.fragment = Buffer.alloc(0);
        tail.identity = identity;
      }
      if (size === tail.offset) return;
      const buffer = Buffer.alloc(Math.min(CHUNK_BYTES, size - tail.offset));
      while (tail.offset < size && tail === this.tail) {
        const length = Math.min(buffer.length, size - tail.offset);
        let count = 0;
        while (count < length) {
          const { bytesRead } = await handle.read(buffer, count, length - count, tail.offset + count);
          if (tail !== this.tail || !bytesRead) return;
          count += bytesRead;
        }
        tail.offset += count;
        // Split on LF before decoding so partial UTF-8 sequences survive polls.
        const bytes = Buffer.concat([tail.fragment, buffer.subarray(0, count)]);
        const boundary = bytes.lastIndexOf(10) + 1;
        tail.fragment = bytes.length - boundary > MAX_FRAGMENT
          ? Buffer.alloc(0) : Buffer.from(bytes.subarray(boundary));
        if (boundary) this.processLines(tail, bytes.toString('utf8', 0, boundary), bootstrap);
      }
    } finally {
      await handle.close();
    }
  }

  private processLines(tail: Tail, chunk: string, isBootstrap: boolean): void {
    let latestBootstrapZone: GameLogEvent | null = null;
    // Preserve the latest level-up per character name so a party member's line in the
    // trailing 128 KB cannot overwrite the player's own level-up before party filtering.
    const latestBootstrapLevelUpByChar = new Map<string, GameLogEvent>();
    for (const line of chunk.split('\n')) {
      if (tail !== this.tail) return;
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
      if (tail !== this.tail) return;
      this.emit(levelUp);
    }
  }
}
