import { describe, expect, it } from 'vitest';
import {
  isAllowedPobRuntimePath,
  isPobTreeArtPath,
  normalizePobVersion,
  parsePobUpstreamManifest,
} from './runtime-files.js';

describe('PoB runtime file set', () => {
  it('keeps headless Lua runtime files and tree WebP sheets, and drops other art, binaries, and traversal', () => {
    expect(isAllowedPobRuntimePath('src/Launch.lua')).toBe(true);
    expect(isAllowedPobRuntimePath('src/Modules/Calcs.lua')).toBe(true);
    expect(isAllowedPobRuntimePath('src\\Classes\\PassiveTree.lua')).toBe(true);
    expect(isAllowedPobRuntimePath('src/Data/Gems.lua')).toBe(true);
    expect(isAllowedPobRuntimePath('src/TreeData/1_0/tree.lua')).toBe(true);
    expect(isAllowedPobRuntimePath('src/TreeData/1_0/tree.json')).toBe(false);
    expect(isAllowedPobRuntimePath('src/TreeData/1_0/skills.webp')).toBe(true);
    expect(isAllowedPobRuntimePath('src/TreeData/1_0/CharacterPlanned_orbit_normal1.png')).toBe(false);
    expect(isAllowedPobRuntimePath('src/TreeData/0_5/skills-3.dds.zst')).toBe(false);
    expect(isAllowedPobRuntimePath('src/TreeData/1_0/nested/x.webp')).toBe(false);
    expect(isAllowedPobRuntimePath('src/Assets/icon.webp')).toBe(false);
    expect(isPobTreeArtPath('src\\TreeData\\1_0\\frame.webp')).toBe(true);
    expect(isPobTreeArtPath('src/TreeData/1_0/tree.lua')).toBe(false);
    expect(isAllowedPobRuntimePath('runtime/lua/dkjson.lua')).toBe(true);
    expect(isAllowedPobRuntimePath('manifest.xml')).toBe(true);
    expect(isAllowedPobRuntimePath('LICENSE.md')).toBe(true);
    expect(isAllowedPobRuntimePath('runtime/SimpleGraphic.dll')).toBe(false);
    expect(isAllowedPobRuntimePath('src/Export/scripts/x.lua')).toBe(false);
    expect(isAllowedPobRuntimePath('src/../../evil.lua')).toBe(false);
    expect(isAllowedPobRuntimePath('/src/Launch.lua')).toBe(false);
    expect(isAllowedPobRuntimePath('\\src\\Launch.lua')).toBe(false);
    expect(isAllowedPobRuntimePath('C:/evil.lua')).toBe(false);
    expect(isAllowedPobRuntimePath('src/Modules/a.lua:stream')).toBe(false);
    expect(isAllowedPobRuntimePath('')).toBe(false);
    expect(isAllowedPobRuntimePath('README')).toBe(false);
  });

  it('parses upstream manifest.xml versions, part prefixes, and SHA-1s', () => {
    const xml = `<?xml version='1.0' encoding='UTF-8'?>
<PoBVersion>
	<Version number="0.26.0" />
	<Source part="default" url="https://raw.githubusercontent.com/X/Y/{branch}/" />
	<Source part="runtime" platform="win32" url="https://raw.githubusercontent.com/X/Y/{branch}/runtime/" />
	<Source part="program" url="https://raw.githubusercontent.com/X/Y/{branch}/src/" />
	<File name="LICENSE.md" part="default" sha1="E81BD01E60CDF8646F3308EC71FA0E8E638D544E" />
	<File name="Modules/Main.lua" part="program" sha1="0123456789abcdef0123456789abcdef01234567" />
	<File name="TreeData/1_0/tree.lua" part="tree" sha1="89abcdef0123456789abcdef0123456789abcdef" />
	<File name="lua/dkjson.lua" part="runtime" runtime="win32" sha1="fedcba9876543210fedcba9876543210fedcba98" />
	<File name="broken.lua" part="unknown" sha1="fedcba9876543210fedcba9876543210fedcba98" />
	<File name="nohash.lua" part="program" />
</PoBVersion>`;
    const parsed = parsePobUpstreamManifest(xml);
    expect(parsed.version).toBe('0.26.0');
    expect(parsed.files).toEqual([
      { relPath: 'LICENSE.md', sha1: 'e81bd01e60cdf8646f3308ec71fa0e8e638d544e' },
      { relPath: 'src/Modules/Main.lua', sha1: '0123456789abcdef0123456789abcdef01234567' },
      { relPath: 'src/TreeData/1_0/tree.lua', sha1: '89abcdef0123456789abcdef0123456789abcdef' },
      { relPath: 'runtime/lua/dkjson.lua', sha1: 'fedcba9876543210fedcba9876543210fedcba98' },
    ]);
    expect(parsePobUpstreamManifest('<PoBVersion/>')).toEqual({ version: null, files: [] });
  });

  it('normalizes release tags to versions', () => {
    expect(normalizePobVersion(' v0.26.0 ')).toBe('0.26.0');
    expect(normalizePobVersion('V1.0.0-Beta')).toBe('1.0.0-beta');
  });
});
