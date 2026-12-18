import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POB_INGAME_BUILD_MAX_BYTES } from '@poetoolkit/core';
import {
  deleteInGameBuildFile,
  listInGameBuildFiles,
  readInGameBuildFile,
  resolveBuildPlannerDirectory,
  writeInGameBuildFileAtomic,
} from './build-planner.js';
import { FuturePlatformPaths } from './stubs/future-platforms.js';
import { WindowsPlatformPaths } from './windows/paths.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('BuildPlanner cross-platform paths & atomic .build file I/O', () => {
  it('resolves Windows, Linux/SteamOS, macOS default BuildPlanner directories and respects overrides', () => {
    const winPaths = new WindowsPlatformPaths();
    expect(winPaths.getBuildPlannerDirectory()).toMatch(
      /Documents[\\/]My Games[\\/]Path of Exile 2[\\/]BuildPlanner$/,
    );

    const linuxPaths = new FuturePlatformPaths('linux');
    expect(linuxPaths.getBuildPlannerDirectory()).toMatch(
      /compatdata[\\/]2315204395[\\/]pfx[\\/]drive_c[\\/]users[\\/]steamuser[\\/]Documents[\\/]My Games[\\/]Path of Exile 2[\\/]BuildPlanner$/,
    );

    const macPaths = new FuturePlatformPaths('darwin');
    expect(macPaths.getBuildPlannerDirectory()).toMatch(/Path of Exile 2[\\/]BuildPlanner$/);

    expect(resolveBuildPlannerDirectory(winPaths)).toBe(path.resolve(winPaths.getBuildPlannerDirectory()));
    expect(resolveBuildPlannerDirectory(winPaths, '   ')).toBe(
      path.resolve(winPaths.getBuildPlannerDirectory()),
    );
    const custom = makeTempDir('custom-bp-');
    expect(resolveBuildPlannerDirectory(winPaths, custom)).toBe(path.resolve(custom));
  });

  it('writes .build files atomically with sanitized filenames, leaving no leftover .tmp files', async () => {
    const dir = path.join(makeTempDir('bp-write-'), 'nested', 'BuildPlanner');
    const json = `${JSON.stringify({ name: 'Slam Titan - Act 1', passives: ['strength89'] }, null, 2)}\n`;

    const res = await writeInGameBuildFileAtomic(dir, '..\\..\\Slam Titan: Act 1?.build', json);
    expect(res.filename).toBe('Slam Titan- Act 1.build');
    expect(res.filePath).toBe(path.join(path.resolve(dir), 'Slam Titan- Act 1.build'));
    expect(res.bytesWritten).toBe(Buffer.byteLength(json, 'utf8'));

    // Ensure no temp files remain in the watched directory
    const dirEntries = fs.readdirSync(dir);
    expect(dirEntries).toEqual(['Slam Titan- Act 1.build']);

    // Overwriting an existing .build file atomically succeeds cleanly
    const updatedJson = `${JSON.stringify({ name: 'Slam Titan - Act 1', passives: ['strength89', 'life1'] })}\n`;
    const res2 = await writeInGameBuildFileAtomic(dir, 'Slam Titan- Act 1', updatedJson);
    expect(fs.readFileSync(res2.filePath, 'utf8')).toBe(updatedJson);

    // Listing ignores hidden/non-.build files and sorts newest first
    fs.writeFileSync(path.join(dir, '.hidden.build'), '{}');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignore');
    await writeInGameBuildFileAtomic(dir, 'Second Stage', '{"name":"Second Stage"}\n');
    const listed = await listInGameBuildFiles(dir);
    expect(listed.map((f) => f.filename).sort()).toEqual([
      'Second Stage.build',
      'Slam Titan- Act 1.build',
    ]);

    const readBack = await readInGameBuildFile(res2.filePath);
    expect(readBack.content).toBe(updatedJson);
    expect(readBack.filename).toBe('Slam Titan- Act 1.build');
  });

  it('handles missing directories cleanly and enforces size caps on read and write', async () => {
    const dir = makeTempDir('bp-limits-');
    expect(await listInGameBuildFiles(path.join(dir, 'does-not-exist'))).toEqual([]);

    const oversized = 'x'.repeat(POB_INGAME_BUILD_MAX_BYTES + 32);
    await expect(writeInGameBuildFileAtomic(dir, 'Huge', oversized)).rejects.toThrow(/exceeding/i);

    const bigFile = path.join(dir, 'big.build');
    fs.writeFileSync(bigFile, oversized);
    await expect(readInGameBuildFile(bigFile)).rejects.toThrow(/too large/i);

    // Passing a directory path to readInGameBuildFile rejects cleanly
    await expect(readInGameBuildFile(dir)).rejects.toThrow(/regular file/i);

    // Subdirectories named *.build are ignored when listing
    fs.mkdirSync(path.join(dir, 'subdir.build'));
    expect((await listInGameBuildFiles(dir)).map((f) => f.filename)).toEqual(['big.build']);

    // Non-retryable rename failure cleans up the temporary sibling file
    const conflictName = 'OccupiedDir.build';
    fs.mkdirSync(path.join(dir, conflictName));
    await expect(
      writeInGameBuildFileAtomic(dir, conflictName, '{"name":"Occupied"}\n'),
    ).rejects.toThrow();
    expect(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('deletes existing .build files cleanly, ignores missing files and directories, and sanitizes paths', async () => {
    const dir = makeTempDir('bp-delete-');
    const written = await writeInGameBuildFileAtomic(dir, 'My Endgame Build', '{"name":"My Endgame Build"}\n');
    expect(fs.existsSync(written.filePath)).toBe(true);

    // Deleting by unsanitized / extensionless name removes the exact .build file
    expect(await deleteInGameBuildFile(dir, '..\\..\\My Endgame Build')).toBe(true);
    expect(fs.existsSync(written.filePath)).toBe(false);

    // Deleting an already-absent file or missing folder returns false cleanly
    expect(await deleteInGameBuildFile(dir, 'My Endgame Build')).toBe(false);
    expect(await deleteInGameBuildFile(path.join(dir, 'non-existent'), 'Anything')).toBe(false);

    // Refuses to remove a subdirectory named *.build
    const dirNamedBuild = path.join(dir, 'FolderNotFile.build');
    fs.mkdirSync(dirNamedBuild);
    expect(await deleteInGameBuildFile(dir, 'FolderNotFile.build')).toBe(false);
    expect(fs.existsSync(dirNamedBuild)).toBe(true);

    // Retries transient Windows EBUSY lock on unlink before succeeding
    const locked = await writeInGameBuildFileAtomic(dir, 'Locked Build', '{"name":"Locked"}\n');
    const origUnlink = fs.promises.unlink.bind(fs.promises);
    let attempts = 0;
    const unlinkSpy = vi.spyOn(fs.promises, 'unlink').mockImplementation(async (p) => {
      attempts++;
      if (attempts === 1) {
        const err = new Error('busy') as NodeJS.ErrnoException;
        err.code = 'EBUSY';
        throw err;
      }
      return origUnlink(p);
    });
    try {
      expect(await deleteInGameBuildFile(dir, 'Locked Build')).toBe(true);
      expect(attempts).toBe(2);
      expect(fs.existsSync(locked.filePath)).toBe(false);
    } finally {
      unlinkSpy.mockRestore();
    }
  });
});
