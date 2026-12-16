#!/usr/bin/env node
/**
 * Cross-platform standalone executable build script for PoEToolkit.
 *
 * Usage:
 *   node scripts/build-release.mjs                     # Build for current OS (Windows/Linux/macOS)
 *   node scripts/build-release.mjs --target=win        # Build Windows NSIS Setup + Portable .exe
 *   node scripts/build-release.mjs --target=linux      # Build Linux AppImage + tar.gz
 *   node scripts/build-release.mjs --target=mac        # Build macOS DMG + ZIP
 *   node scripts/build-release.mjs --skip-ci           # Skip typecheck/tests/build (use existing out/)
 *   node scripts/build-release.mjs --dry-run           # Print resolved plan without invoking electron-builder
 *
 * Outputs standalone binaries + `SHA256SUMS.txt` into `<repo>/release/`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RELEASE_DIR = path.join(ROOT_DIR, 'release');

const ARTIFACT_EXTENSIONS = ['.exe', '.appimage', '.dmg', '.zip', '.tar.gz'];

function parseArgs(argv) {
  const args = {
    target: 'current',
    skipCi: false,
    dryRun: false,
    portableOnly: false,
  };
  for (const token of argv) {
    if (token.startsWith('--target=')) {
      args.target = token.slice('--target='.length).toLowerCase();
    } else if (token === '--skip-ci') {
      args.skipCi = true;
    } else if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--portable-only') {
      args.portableOnly = true;
    }
  }
  return args;
}

function resolvePlatformTarget(rawTarget) {
  if (rawTarget === 'current') {
    if (process.platform === 'win32') return 'win';
    if (process.platform === 'darwin') return 'mac';
    if (process.platform === 'linux') return 'linux';
    throw new Error(`Unsupported host platform: ${process.platform}`);
  }
  if (!['win', 'linux', 'mac'].includes(rawTarget)) {
    throw new Error(`Invalid --target="${rawTarget}". Expected win, linux, mac, or current.`);
  }
  return rawTarget;
}

function runStep(label, command, args, cwd = ROOT_DIR) {
  console.log(`\n==> ${label}`);
  console.log(`    $ ${command} ${args.join(' ')}`);
  const isWin = process.platform === 'win32';
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: isWin,
  });
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? 1}`);
  }
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
}

function generateChecksums() {
  if (!fs.existsSync(RELEASE_DIR)) return [];
  const entries = fs.readdirSync(RELEASE_DIR);
  const artifacts = entries.filter((name) => {
    const lower = name.toLowerCase();
    return ARTIFACT_EXTENSIONS.some((ext) => lower.endsWith(ext));
  });

  if (artifacts.length === 0) return [];

  const summary = [];
  const lines = [];
  for (const name of artifacts.sort()) {
    const fullPath = path.join(RELEASE_DIR, name);
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) continue;
    const digest = sha256File(fullPath);
    lines.push(`${digest}  ${name}`);
    summary.push({
      name,
      sizeMb: (stat.size / (1024 * 1024)).toFixed(2),
      sha256: digest,
    });
  }

  fs.writeFileSync(path.join(RELEASE_DIR, 'SHA256SUMS.txt'), `${lines.join('\n')}\n`, 'utf8');
  return summary;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const target = resolvePlatformTarget(opts.target);

  const builderArgs = ['--yes', 'electron-builder'];
  if (target === 'win') {
    builderArgs.push('--win', ...(opts.portableOnly ? ['portable'] : ['nsis', 'portable']));
  } else if (target === 'linux') {
    builderArgs.push('--linux', 'AppImage', 'tar.gz');
  } else if (target === 'mac') {
    builderArgs.push('--mac', 'dmg', 'zip');
  }
  builderArgs.push('--config', 'electron-builder.yml');

  console.log(`PoEToolkit Release Builder`);
  console.log(`  Target OS : ${target}`);
  console.log(`  Output Dir: ${RELEASE_DIR}`);
  console.log(`  Skip CI   : ${opts.skipCi}`);

  const requiredIcons = [
    path.join(ROOT_DIR, 'build', 'icon.ico'),
    path.join(ROOT_DIR, 'build', 'icon.icns'),
    path.join(ROOT_DIR, 'build', 'icon.png'),
  ];
  const iconsMissing = requiredIcons.some((p) => !fs.existsSync(p));

  if (opts.dryRun) {
    console.log('\n[dry-run] Planned steps:');
    if (iconsMissing) console.log('  0. npm run icons (generate .ico/.icns/.png from assets/icon.svg)');
    if (!opts.skipCi) console.log('  1. npm run ci');
    console.log('  1b. node scripts/sync-pob-fallback.mjs (bundled PoB runtime from resources/pob-fallback.lock.json)');
    console.log(`  2. npx ${builderArgs.join(' ')}`);
    console.log('  3. Generate release/SHA256SUMS.txt');
    return;
  }

  if (iconsMissing) {
    runStep('Generating multi-platform icons from assets/icon.svg', 'npm', ['run', 'icons']);
  }

  if (!opts.skipCi) {
    runStep('Running full CI verification & production bundle', 'npm', ['run', 'ci']);
  }

  // The bundled PoB runtime is a generated artifact pinned by resources/pob-fallback.lock.json
  // (not committed); build it and verify it against the lock before packaging.
  runStep('Generating bundled PoB runtime snapshot', 'node', ['scripts/sync-pob-fallback.mjs']);

  runStep(`Packaging standalone ${target} executable(s)`, 'npx', builderArgs);

  const checksums = generateChecksums();
  console.log('\n==> Built Artifacts & SHA-256 Checksums');
  if (checksums.length === 0) {
    console.log('    (No packaged binaries found in release/)');
  } else {
    for (const row of checksums) {
      console.log(`    - ${row.name} (${row.sizeMb} MB)  sha256:${row.sha256.slice(0, 16)}...`);
    }
    console.log(`    Wrote ${path.join(RELEASE_DIR, 'SHA256SUMS.txt')}`);
  }
}

try {
  main();
} catch (err) {
  console.error(`\n[build-release] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
