/**
 * Windows file locations for PoE 2.
 *
 * @module
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IPlatformPaths } from '../interfaces.js';

/**
 * Pure parser for Steam's `libraryfolders.vdf` file to discover Steam library paths
 * across arbitrary drive letters (e.g. `D:\SteamLibrary`, `E:\Games\Steam`).
 */
export function parseSteamLibraryFolders(vdfContent: string): string[] {
  const paths: string[] = [];
  const pathRe = /"path"\s+"([^"]+)"/gi;
  let match: RegExpExecArray | null;
  while ((match = pathRe.exec(vdfContent)) !== null) {
    const raw = match[1].replace(/\\\\/g, '\\').trim();
    if (raw && !paths.includes(raw)) {
      paths.push(raw);
    }
  }
  return paths;
}

/** Windows locations of PoE 2's `Client.txt` (Steam and standalone installs), item filters, and config. */
export class WindowsPlatformPaths implements IPlatformPaths {
  readonly platform = 'win32' as const;

  getCandidateClientLogPaths(): string[] {
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const programFiles = process.env['ProgramFiles'] || 'C:\\Program Files';

    const candidates = new Set<string>([
      path.win32.join(programFilesX86, 'Steam', 'steamapps', 'common', 'Path of Exile 2', 'logs', 'Client.txt'),
      path.win32.join(programFiles, 'Steam', 'steamapps', 'common', 'Path of Exile 2', 'logs', 'Client.txt'),
      path.win32.join(programFilesX86, 'Grinding Gear Games', 'Path of Exile 2', 'logs', 'Client.txt'),
      path.win32.join(programFiles, 'Grinding Gear Games', 'Path of Exile 2', 'logs', 'Client.txt'),
    ]);

    // Parse Steam libraryfolders.vdf to discover custom library drives (e.g. D:\SteamLibrary)
    const vdfLocations = [
      path.win32.join(programFilesX86, 'Steam', 'steamapps', 'libraryfolders.vdf'),
      path.win32.join(programFiles, 'Steam', 'steamapps', 'libraryfolders.vdf'),
    ];
    for (const vdfPath of vdfLocations) {
      try {
        if (fs.existsSync(vdfPath)) {
          const content = fs.readFileSync(vdfPath, 'utf8');
          for (const libRoot of parseSteamLibraryFolders(content)) {
            candidates.add(
              path.win32.join(libRoot, 'steamapps', 'common', 'Path of Exile 2', 'logs', 'Client.txt'),
            );
          }
        }
      } catch {
        // Ignore unreadable VDF files
      }
    }

    // Fallback scan of common library folder conventions across drives D:..H:
    for (const drive of ['D:', 'E:', 'F:', 'G:', 'H:']) {
      candidates.add(path.win32.join(drive, 'SteamLibrary', 'steamapps', 'common', 'Path of Exile 2', 'logs', 'Client.txt'));
      candidates.add(path.win32.join(drive, 'Steam', 'steamapps', 'common', 'Path of Exile 2', 'logs', 'Client.txt'));
      candidates.add(path.win32.join(drive, 'Games', 'Path of Exile 2', 'logs', 'Client.txt'));
    }

    return Array.from(candidates);
  }

  findDefaultClientLogPath(): string | null {
    for (const candidate of this.getCandidateClientLogPaths()) {
      try {
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      } catch {
        // Ignore inaccessible drives
      }
    }
    return null;
  }

  getLootFilterDirectory(): string {
    return path.join(os.homedir(), 'Documents', 'My Games', 'Path of Exile 2');
  }

  getGameConfigPath(): string {
    return path.join(os.homedir(), 'Documents', 'My Games', 'Path of Exile 2', 'poe2_production_Config.ini');
  }

  getBuildPlannerDirectory(): string {
    const profileDir = process.env.USERPROFILE || os.homedir();
    return path.join(profileDir, 'Documents', 'My Games', 'Path of Exile 2', 'BuildPlanner');
  }
}
